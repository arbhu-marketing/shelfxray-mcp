// Private query-log review (same Bearer token as /stats; anyone else gets 404).
//   GET /queries?from=&to=&install=&q=&tool=&ok=&limit=   recent queries, newest first
//   GET /queries/top?days=7                               top queries, tools, error types, clients
import { authorized } from "../lib/auth.js";
import { queryLogEnabled, sbGet, sbRpc } from "../lib/querylog.js";

const send = (res, status, obj) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(obj, null, 2)); };
const isoOrNull = (v) => { if (!v) return null; const t = Date.parse(v); return Number.isNaN(t) ? undefined : new Date(t).toISOString(); };

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex");
  if (!authorized(req)) { res.statusCode = 404; return res.end("Not found"); }
  if (!queryLogEnabled()) return send(res, 503, { error: "query log not enabled or not configured" });
  try {
    const u = new URL(req.url, "http://x");
    const top = u.searchParams.get("view") === "top" || /\/queries\/top\/?$/.test(u.pathname);
    if (top) {
      const days = Math.max(1, Math.min(90, parseInt(u.searchParams.get("days") || "7", 10) || 7));
      return send(res, 200, await sbRpc("mcp_query_top", { p_days: days }));
    }
    const p = new URLSearchParams();
    p.set("select", "id,ts,install_id,tool,args,query_text,ok,error_type,error_msg,latency_ms,client_name");
    p.set("order", "ts.desc");
    p.set("limit", String(Math.max(1, Math.min(500, parseInt(u.searchParams.get("limit") || "50", 10) || 50))));
    const from = isoOrNull(u.searchParams.get("from")), to = isoOrNull(u.searchParams.get("to"));
    if (from === undefined || to === undefined) return send(res, 400, { error: "from/to must be ISO dates, e.g. 2026-12-01" });
    const and = [];
    if (from) and.push(`ts.gte.${from}`);
    if (to) and.push(`ts.lte.${to}`);
    if (and.length) p.set("and", `(${and.join(",")})`);
    const install = u.searchParams.get("install");
    if (install) { if (!/^[0-9a-f]{24}$/.test(install)) return send(res, 400, { error: "install must be a 24-char hex id" }); p.set("install_id", `eq.${install}`); }
    const tool = u.searchParams.get("tool");
    if (tool) { if (!/^[\w()]{1,64}$/.test(tool)) return send(res, 400, { error: "bad tool" }); p.set("tool", `eq.${tool}`); }
    const ok = u.searchParams.get("ok");
    if (ok === "true" || ok === "false") p.set("ok", `eq.${ok}`);
    const q = (u.searchParams.get("q") || "").replace(/[%_*,()\\]/g, " ").trim().slice(0, 80);
    if (q) p.set("query_text", `ilike.*${q}*`);
    const rows = await sbGet(`/rest/v1/mcp_query_log?${p}`);
    send(res, 200, { count: rows.length, rows });
  } catch (e) {
    send(res, 502, { error: "query log read failed" });
  }
}
