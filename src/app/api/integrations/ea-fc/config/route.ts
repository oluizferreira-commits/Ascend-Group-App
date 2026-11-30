/**
 * Sync configuration for trusted fetchers (local agent, GitHub Actions runner): which EA clubs to fetch.
 * Auth: Authorization: Bearer $EA_SYNC_TOKEN or $SYNC_CRON_SECRET. Returns only public EA identifiers.
 */
import { NextResponse, type NextRequest } from "next/server";
import { isNotNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { syncTokenMatches } from "@/server/token-auth";
import { EA_PLATFORMS, type EaPlatform } from "@/integrations/ea-fc/types";

export async function GET(req: NextRequest) {
  if (!syncTokenMatches(req.headers.get("authorization"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const clubs = await db.select({ slug: schema.clubs.slug, eaClubId: schema.clubs.eaClubId, platform: schema.clubs.eaPlatform }).from(schema.clubs).where(isNotNull(schema.clubs.eaClubId));
  return NextResponse.json({ clubs: clubs.filter((c) => EA_PLATFORMS.includes(c.platform as EaPlatform)) }, { headers: { "Cache-Control": "no-store" } });
}
