// Vercel serverless entry: POST https://mcp.shelfxray.in/mcp
import { handleMcp } from "../lib/mcp.js";
import { record } from "../lib/stats.js";
import { logQueries } from "../lib/querylog.js";
import { runAfterResponse } from "../lib/waituntil.js";

const BG_TIMEOUT_MS = 800;

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    return typeof req.body === "string" ? req.body : Buffer.isBuffer(req.body) ? req.body.toString("utf8") : JSON.stringify(req.body);
  }
  const chunks = [];
  let n = 0;
  for await (const c of req) { n += c.length; if (n > 70000) break; chunks.push(c); }
  return Buffer.concat(chunks).toString("utf8");
}

export default async function handler(req, res) {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ip = xff || req.headers["x-real-ip"] || req.socket?.remoteAddress || "unknown";
  const rawBody = req.method === "POST" ? await readBody(req) : "";
  const events = [];
  const out = handleMcp({
    method: req.method, headers: req.headers, rawBody, ip,
    log: (o) => {
      events.push(o);
      const { _args, _msg, ...safe } = o; // "_" fields are for the optional query log only, never the console
      console.log(JSON.stringify({ evt: "mcp", ...safe })); // no IPs or arguments logged
    },
  });
  // 1. Respond first. Nothing below may delay or change the response.
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.statusCode = out.status;
  res.end(out.body ?? "");
  // 2. Then do the bookkeeping off the critical path (Vercel waitUntil, ~800 ms cap). Each writer swallows its own errors.
  // Our own smoke tests send x-shelfxray-test so they don't pollute the scorecard or the query log.
  if (req.headers["x-shelfxray-test"] !== "1" && events.length) {
    const who = { ip, ua: String(req.headers["user-agent"] || "") };
    await runAfterResponse(() => Promise.all([
      record(events, who, { timeoutMs: BG_TIMEOUT_MS }).catch(() => {}),
      logQueries(events, who, { timeoutMs: BG_TIMEOUT_MS }).catch(() => {}),
    ]), BG_TIMEOUT_MS);
  }
}
