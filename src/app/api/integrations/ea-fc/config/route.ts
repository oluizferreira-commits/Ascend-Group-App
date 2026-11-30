/**
 * Sync configuration for trusted fetchers (local agent, GitHub Actions runner): which EA clubs to fetch.
 * Auth: Authorization: Bearer $EA_SYNC_TOKEN or $SYNC_CRON_SECRET. Returns only public EA identifiers.
 */
import { NextResponse, type NextRequest } from "next/server";
import { isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { syncTokenMatches } from "@/server/token-auth";
import { EA_PLATFORMS, type EaPlatform } from "@/integrations/ea-fc/types";
import { dispatchEaWorkflow, ghDispatchConfigured } from "@/server/services/gh-dispatch";

export async function GET(req: NextRequest) {
  if (!syncTokenMatches(req.headers.get("authorization"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const clubs = await db.select({ slug: schema.clubs.slug, eaClubId: schema.clubs.eaClubId, platform: schema.clubs.eaPlatform }).from(schema.clubs).where(isNotNull(schema.clubs.eaClubId));
  // ?dispatch=1 → owner diagnostic: start the GitHub EA runner and report whether it worked.
  const dispatch = req.nextUrl.searchParams.get("dispatch") === "1" ? await dispatchEaWorkflow() : undefined;
  return NextResponse.json({ clubs: clubs.filter((c) => EA_PLATFORMS.includes(c.platform as EaPlatform)), dispatchConfigured: ghDispatchConfigured(), dispatch }, { headers: { "Cache-Control": "no-store" } });
}
