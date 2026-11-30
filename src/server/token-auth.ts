import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time check of an `Authorization: Bearer <token>` header against a secret. */
export function bearerMatches(header: string | null, secret: string | undefined) {
  if (!secret || secret.length < 24 || !header?.startsWith("Bearer ")) return false;
  const a = createHash("sha256").update(header.slice(7)).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

/**
 * Tokens allowed to push EA data / read the sync config: the agent token and the scheduler secret.
 * Both are server secrets known only to the club owner; accepting the scheduler secret lets the
 * GitHub Actions runner fetch EA itself (EA blocks cloud hosting IPs) without a second secret.
 */
export function syncTokenMatches(header: string | null) {
  return bearerMatches(header, process.env.EA_SYNC_TOKEN) || bearerMatches(header, process.env.SYNC_CRON_SECRET);
}
