import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";

/**
 * EA blocks requests from the app's hosting, so fresh data is fetched by the GitHub Actions runner
 * (.github/workflows/ea-sync.yml). This module starts that workflow on demand ("Atualizar agora")
 * and when someone opens the app with stale data — GitHub's own schedule can lag by an hour.
 *
 * Needs GH_DISPATCH_TOKEN: a fine-grained GitHub token limited to this repository with
 * "Actions: read and write". Repository/branch come from Vercel's git env vars (or GH_REPO / GH_REF).
 */
const WORKFLOW = "ea-sync.yml";

export const ghDispatchConfigured = () => !!process.env.GH_DISPATCH_TOKEN?.trim();

function target() {
  const repo = process.env.GH_REPO?.trim()
    || (process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG ? `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}` : "oluizferreira-commits/ascend-group-app");
  const ref = process.env.GH_REF?.trim() || process.env.VERCEL_GIT_COMMIT_REF || "claude/ascend-fc-platform-ktqlmu";
  return { repo, ref };
}

/** Claims a one-off key (club-wide, across instances). */
async function claim(key: string) {
  const r = await db.insert(schema.remindersSent).values({ key }).onConflictDoNothing().returning({ key: schema.remindersSent.key });
  return r.length > 0;
}

export async function dispatchEaWorkflow(): Promise<{ ok: true } | { ok: false; error: string }> {
  const token = process.env.GH_DISPATCH_TOKEN?.trim();
  if (!token) return { ok: false, error: "not_configured" };
  const { repo, ref } = target();
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "AscendFC-Platform" },
      body: JSON.stringify({ ref }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 204) return { ok: true };
    return { ok: false, error: `GitHub respondeu HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** Last successful data delivery from the runner/agent. */
export async function lastAgentPush(clubId: string) {
  const [r] = await db.select({ at: sql<Date | null>`max(coalesce(${schema.synchronizationLogs.finishedAt}, ${schema.synchronizationLogs.startedAt}))` })
    .from(schema.synchronizationLogs)
    .where(and(eq(schema.synchronizationLogs.clubId, clubId), sql`${schema.synchronizationLogs.details}->>'origin' = 'agent'`, inArray(schema.synchronizationLogs.status, ["success", "partial"])));
  return r?.at ? new Date(r.at) : null;
}

/** "Atualizar agora": at most one dispatch per club per minute. */
export async function dispatchForButton(clubId: string): Promise<{ status: "dispatched" } | { status: "throttled"; retryInS: number } | { status: "failed"; error: string }> {
  const now = Date.now();
  if (!(await claim(`ea-dispatch:${clubId}:${Math.floor(now / 60_000)}`))) return { status: "throttled", retryInS: Math.max(1, 60 - Math.floor((now % 60_000) / 1000)) };
  const r = await dispatchEaWorkflow();
  return r.ok ? { status: "dispatched" } : { status: "failed", error: r.error };
}

/** On app visits: if the runner hasn't delivered for 15 min, start it (at most once per 10 min). */
export async function maybeDispatchOnVisit(clubId: string) {
  const last = await lastAgentPush(clubId);
  if (last && Date.now() - last.getTime() < 15 * 60_000) return;
  if (!(await claim(`ea-autodispatch:${clubId}:${Math.floor(Date.now() / 600_000)}`))) return;
  const r = await dispatchEaWorkflow();
  if (!r.ok) console.error("[ea-dispatch] failed", r.error);
}
