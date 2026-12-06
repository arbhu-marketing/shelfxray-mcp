// Vercel serverless entry: POST https://mcp.shelfxray.in/mcp
import { handleMcp } from "../lib/mcp.js";
import { record } from "../lib/stats.js";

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
    log: (o) => { events.push(o); console.log(JSON.stringify({ evt: "mcp", ...o })); }, // no IPs or arguments logged
  });
  // Our own smoke tests send this header so they don't pollute the scorecard.
  if (req.headers["x-shelfxray-test"] !== "1") await record(events, { ip, ua: String(req.headers["user-agent"] || "") });
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.statusCode = out.status;
  res.end(out.body ?? "");
}
