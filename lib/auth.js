// Shared Bearer-token check for the private review endpoints (/stats, /queries). Unauthorized callers get a plain 404.
import { timingSafeEqual } from "node:crypto";

export function authorized(req) {
  const want = process.env.MCP_STATS_TOKEN || "";
  const got = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  return want.length >= 32 && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
