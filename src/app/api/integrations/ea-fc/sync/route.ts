/**
 * Scheduled server-side sync (e.g. Vercel Cron / GitHub Actions).
 * Auth: Authorization: Bearer $SYNC_CRON_SECRET. Only works where the EA CDN
 * accepts the host's IP; otherwise the log records the block and the local
 * agent should be used.
 */
import { NextResponse, type NextRequest } from "next/server";
import { isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { bearerMatches } from "@/server/token-auth";
import { runReminders } from "@/server/reminders";
import { MIN_SYNC_INTERVAL_MS, fetchAllMatchTypes, lastServerFetch, runLoggedImport, syncMembersFromEa } from "@/server/services/ea-sync";
import { EA_PLATFORMS, type EaPlatform } from "@/integrations/ea-fc/types";

export async function GET(req: NextRequest) {
  if (!bearerMatches(req.headers.get("authorization"), process.env.SYNC_CRON_SECRET)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // Reminders run for every club on each scheduled call, even before EA is configured.
  for (const c of await db.select({ id: schema.clubs.id }).from(schema.clubs)) await runReminders(c.id);
  // ?ea=0 → reminders only (the GitHub runner already fetched EA and pushed it to /ingest).
  if (req.nextUrl.searchParams.get("ea") === "0") return NextResponse.json({ results: [], reminders: "ok" });
  const clubs = await db.select().from(schema.clubs).where(isNotNull(schema.clubs.eaClubId));
  const results = [];
  for (const c of clubs) {
    if (!EA_PLATFORMS.includes(c.eaPlatform as EaPlatform)) continue;
    const last = await lastServerFetch(c.id);
    if (last && Date.now() - last.startedAt.getTime() < MIN_SYNC_INTERVAL_MS) {
      results.push({ club: c.slug, skipped: "too soon" });
      continue;
    }
    // Each step is isolated: a failure in one (e.g. EA refusing the members list) never hides the others,
    // and the reason is returned instead of an empty HTTP 500.
    try {
      const log = await runLoggedImport({
        clubId: c.id, eaClubId: c.eaClubId!, trigger: "scheduled", userId: null, origin: "server",
        batches: () => fetchAllMatchTypes(c.eaPlatform as EaPlatform, c.eaClubId!),
      });
      let overallChanges: number | null = null, membersError: string | null = null;
      try {
        overallChanges = (await syncMembersFromEa(c.id, c.eaPlatform as EaPlatform, c.eaClubId!)).length;
      } catch (e) {
        membersError = (e as Error).message;
        console.error("[sync] members failed", e);
      }
      results.push({ club: c.slug, status: log.status, created: log.itemsCreated, overallChanges, error: log.errorMessage, membersError });
    } catch (e) {
      console.error("[sync] import failed", e);
      results.push({ club: c.slug, status: "failed", error: (e as Error).message });
    }
  }
  const failed = results.some((r) => "status" in r && r.status === "failed");
  return NextResponse.json({ results }, { status: failed ? 502 : 200 });
}
