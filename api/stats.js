// Private scorecard read: GET https://mcp.shelfxray.in/stats  with header  Authorization: Bearer <MCP_STATS_TOKEN>
import { timingSafeEqual } from "node:crypto";
import { readStats, ENABLED } from "../lib/stats.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex");
  const want = process.env.MCP_STATS_TOKEN || "";
  const got = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const ok = want.length >= 32 && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
  if (!ok) { res.statusCode = 404; return res.end("Not found"); }
  if (!ENABLED) { res.statusCode = 503; return res.end(JSON.stringify({ error: "stats store not configured" })); }
  try {
    const days = Math.max(2, Math.min(60, parseInt(new URL(req.url, "http://x").searchParams.get("days") || "14", 10) || 14));
    const s = await readStats(days);
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(s, null, 2));
  } catch (e) {
    res.statusCode = 502;
    res.end(JSON.stringify({ error: "stats read failed" }));
  }
}
