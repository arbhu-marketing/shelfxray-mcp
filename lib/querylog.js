// Query log: every tools/call (ok or failed) is written to Supabase (table mcp_query_log) AFTER the response is sent.
//
// OFF by default. Turned on only when ALL of these are set on the deployment:
//   QUERY_LOG_ENABLED=1, SUPABASE_URL, SUPABASE_SERVICE_KEY, INSTALL_ID_SECRET (>=32 chars)
//
// Privacy (see docs/query-logging-privacy.md):
//  - install_id = HMAC-SHA256(INSTALL_ID_SECRET, ip|user-agent), 24 hex chars. The secret is long-lived and is NOT the
//    weekly-rotating stats salt, so the same client stays linkable over time. That is the trade-off requested.
//  - The IP and user agent themselves are never stored or logged.
//  - Tool arguments are stored as JSON after scrubbing emails, phone numbers and long digit runs, capped in size.
//  - Writes are fire-and-forget with a short timeout and can never throw into a tool call.
import { createHmac } from "node:crypto";

const env = () => ({
  on: /^(1|true|yes)$/i.test(process.env.QUERY_LOG_ENABLED || ""),
  url: (process.env.SUPABASE_URL || "").replace(/\/+$/, ""),
  key: process.env.SUPABASE_SERVICE_KEY || "",
  secret: process.env.INSTALL_ID_SECRET || "",
});
export const queryLogEnabled = () => { const e = env(); return !!(e.on && e.url && e.key && e.secret.length >= 32); };

export const installId = (ip, ua, secret = process.env.INSTALL_ID_SECRET || "") =>
  createHmac("sha256", secret).update(`${ip}|${ua}`).digest("hex").slice(0, 24);

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?<![\w])\+?\d[\d\s().-]{8,}\d(?![\w])/g;   // candidate; only replaced when it holds 10+ digits (so dates stay)
const LONGNUM = /\d{9,}/g;
export function scrubText(s) {
  return String(s).replace(EMAIL, "[email]").replace(PHONE, (m) => (m.replace(/\D/g, "").length >= 10 ? "[phone]" : m)).replace(LONGNUM, "[number]");
}
function scrubValue(v, depth = 0) {
  if (typeof v === "string") return scrubText(v).slice(0, 300);
  if (v === null || typeof v === "number" || typeof v === "boolean") return v;
  if (depth >= 3) return "[nested]";
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => scrubValue(x, depth + 1));
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).slice(0, 20).map(([k, x]) => [scrubText(k).slice(0, 60), scrubValue(x, depth + 1)]));
  return String(v).slice(0, 60);
}
/** Scrub + size-cap tool arguments. Returns {args, query_text}. */
export function scrubArgs(args, cap = 2000) {
  let clean = scrubValue(args && typeof args === "object" ? args : {});
  if (JSON.stringify(clean).length > cap) clean = { _truncated: true, preview: JSON.stringify(clean).slice(0, 500) };
  const parts = [];
  for (const k of ["keyword", "brand", "category", "platform", "city"]) if (typeof clean[k] === "string") parts.push(clean[k]);
  return { args: clean, query_text: parts.join(" ").slice(0, 300) || null };
}

/** Build table rows from the events recorded for one HTTP request. */
export function buildRows(events, { ip, ua }, now = new Date()) {
  const e = env();
  const id = installId(ip, ua, e.secret);
  const rows = [];
  for (const ev of events) {
    if (ev.evt === "call") {
      const { args, query_text } = scrubArgs(ev._args);
      rows.push({
        ts: now.toISOString(), install_id: id, tool: String(ev.tool).slice(0, 64), args, query_text,
        ok: !!ev.ok, error_type: ev.ok ? null : String(ev.error_type || "tool_error").slice(0, 40),
        error_msg: ev.ok ? null : scrubText(String(ev._msg || "")).slice(0, 200) || null,
        latency_ms: Number.isFinite(ev.ms) ? Math.min(Math.round(ev.ms), 600000) : null,
        client_name: null,
      });
    } else if (ev.evt === "init") {
      // clientInfo is only sent on initialize (stateless transport), so it is logged as its own row to allow joins by install_id.
      const name = typeof ev.client_name === "string" ? scrubText(ev.client_name).replace(/[^\w .@/+-]/g, "").slice(0, 60) : null;
      rows.push({ ts: now.toISOString(), install_id: id, tool: "(initialize)", args: null, query_text: null, ok: true, error_type: null, error_msg: null, latency_ms: null, client_name: name || null });
    }
  }
  return rows;
}

/** Fire-and-forget insert. Never throws. */
export async function logQueries(events, who, { timeoutMs = 800, fetchImpl = fetch } = {}) {
  try {
    if (!queryLogEnabled() || !events.length) return false;
    const rows = buildRows(events, who);
    if (!rows.length) return false;
    const e = env();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(`${e.url}/rest/v1/mcp_query_log`, {
        method: "POST",
        headers: { apikey: e.key, Authorization: `Bearer ${e.key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify(rows),
        signal: ctl.signal,
      });
      if (!r.ok) throw new Error(`supabase ${r.status}`);
      return true;
    } finally { clearTimeout(timer); }
  } catch (err) {
    console.log(JSON.stringify({ evt: "querylog_error", msg: String(err?.message || err).slice(0, 80) }));
    return false;
  }
}

/** Read helpers for the review endpoints (service key, server side only). */
export async function sbGet(path, { timeoutMs = 6000, fetchImpl = fetch } = {}) {
  const e = env();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(`${e.url}${path}`, { headers: { apikey: e.key, Authorization: `Bearer ${e.key}` }, signal: ctl.signal });
    if (!r.ok) throw new Error(`supabase ${r.status}`);
    return await r.json();
  } finally { clearTimeout(timer); }
}
export async function sbRpc(fn, body, { timeoutMs = 8000, fetchImpl = fetch } = {}) {
  const e = env();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(`${e.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: e.key, Authorization: `Bearer ${e.key}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
    if (!r.ok) throw new Error(`supabase ${r.status}`);
    return await r.json();
  } finally { clearTimeout(timer); }
}
