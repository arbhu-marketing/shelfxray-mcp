// Anonymous usage counters for the scorecard (Upstash Redis via Vercel Marketplace).
//
// Privacy of THESE counters: no raw IP, user agent or tool arguments are stored here. (The separate, optional,
// flag-gated query log in lib/querylog.js DOES store scrubbed tool arguments; see docs/query-logging-privacy.md.)
// A client is counted as
//   fp = HMAC-SHA256(salt, ip | user-agent), truncated to 16 hex chars,
// where the salt is random, lives only in Redis, rotates every 7 days and expires
// after 15 days, so old fingerprints can't be recomputed or linked across weeks.
// Weekly (not daily) rotation is deliberate: it is the shortest rotation that still
// lets us count 7-day active installs.
import { createHmac, randomBytes } from "node:crypto";

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const TOK_ = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";
export const ENABLED = !!(URL_ && TOK_);
const P = "mcpm:";
const DAY_TTL = 400 * 86400;
// Failure log (privacy: only time, tool name and a fixed error-type label; never IP, user agent or arguments).
const ERR_TTL = 30 * 86400;
const ERR_LIST = P + "errlog";   // newest first, capped
const ERR_CAP = 300;
const TOOL_RE = /^[a-z0-9_]{1,64}$/;
const TYPE_RE = /^[a-z_]{1,40}$/;
const EPOCH0 = Date.UTC(2026, 10, 15, 18, 30); // Mon 16 Nov 2026 00:00 IST

export function istDay(t = Date.now()) {
  return new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10);
}
const epochOf = (t = Date.now()) => Math.floor((t - EPOCH0) / (7 * 86400e3));

async function pipeline(cmds, timeoutMs = 1200) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${URL_}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOK_}`, "Content-Type": "application/json" },
      body: JSON.stringify(cmds),
      signal: ctl.signal,
    });
    if (!r.ok) throw new Error(`kv ${r.status}`);
    return (await r.json()).map((x) => x.result);
  } finally {
    clearTimeout(timer);
  }
}

const saltCache = new Map(); // epoch -> salt (per warm instance)
async function saltFor(epoch, timeoutMs) {
  if (saltCache.has(epoch)) return saltCache.get(epoch);
  const key = `${P}salt:${epoch}`;
  const [, salt] = await pipeline([["SET", key, randomBytes(32).toString("hex"), "NX", "EX", String(15 * 86400)], ["GET", key]], timeoutMs);
  saltCache.clear();
  saltCache.set(epoch, salt);
  return salt;
}

/** events: [{evt:"init"} | {evt:"call", tool, ok, error_type?}]. Never throws: a Redis problem must not affect a tool call. */
export async function record(events, { ip, ua }, { timeoutMs = 1200 } = {}) {
  if (!ENABLED || !events.length) return;
  try {
    const now = Date.now();
    const salt = await saltFor(epochOf(now), timeoutMs);
    const fp = createHmac("sha256", salt).update(`${ip}|${ua}`).digest("hex").slice(0, 16);
    const d = `${P}d:${istDay(now)}:`;
    const cmds = [];
    const touched = new Set();
    for (const e of events) {
      if (e.evt === "init") { cmds.push(["PFADD", d + "init", fp], ["INCR", d + "inits"]); touched.add("init").add("inits"); }
      if (e.evt === "call") {
        if (e.ok) {
          cmds.push(["PFADD", d + "active", fp], ["INCR", d + "calls"], ["HINCRBY", d + "tools", e.tool, "1"]);
          touched.add("active").add("calls").add("tools");
        } else {
          cmds.push(["INCR", d + "errors"]); touched.add("errors");
          // Per-day, per-tool failure hash + capped recent-failure list, both with a 30-day TTL.
          const tool = TOOL_RE.test(String(e.tool)) ? e.tool : "unknown";
          const error_type = TYPE_RE.test(String(e.error_type)) ? e.error_type : "tool_error";
          cmds.push(["HINCRBY", d + "errors_by_tool", tool, "1"], ["EXPIRE", d + "errors_by_tool", String(ERR_TTL)]);
          cmds.push(["LPUSH", ERR_LIST, JSON.stringify({ ts: new Date(now).toISOString(), tool, error_type })], ["LTRIM", ERR_LIST, "0", String(ERR_CAP - 1)], ["EXPIRE", ERR_LIST, String(ERR_TTL)]);
        }
      }
    }
    for (const k of touched) cmds.push(["EXPIRE", d + k, String(DAY_TTL)]);
    await pipeline(cmds, timeoutMs);
  } catch (e) {
    console.log(JSON.stringify({ evt: "stats_error", msg: String(e.message || e).slice(0, 80) }));
  }
}

/** Scorecard read: per-day numbers plus 7-day rolling active installs. */
export async function readStats(days = 14, t = Date.now()) {
  const list = [];
  for (let i = 0; i < days; i++) list.push(istDay(t - i * 86400e3));
  const cmds = [];
  for (const day of list) {
    const d = `${P}d:${day}:`;
    cmds.push(["PFCOUNT", d + "init"], ["PFCOUNT", d + "active"], ["GET", d + "calls"], ["GET", d + "errors"], ["GET", d + "inits"], ["HGETALL", d + "tools"], ["HGETALL", d + "errors_by_tool"]);
  }
  const win = (start) => list.slice(start, start + 7).map((day) => `${P}d:${day}:active`);
  cmds.push(["PFCOUNT", ...win(0)], ["PFCOUNT", ...win(1)], ["LRANGE", ERR_LIST, "0", String(ERR_CAP - 1)]);
  const r = await pipeline(cmds, 4000);
  const perDay = list.map((day, i) => {
    const [inst, active, calls, errors, inits, tools, errTools] = r.slice(i * 7, i * 7 + 7);
    const hash = (h) => { const o = {}; for (let j = 0; j < (h || []).length; j += 2) o[h[j]] = Number(h[j + 1]); return o; };
    return { day, installs_initialized: inst || 0, confirmed_installs: active || 0, successful_calls: Number(calls || 0), failed_calls: Number(errors || 0), initialize_requests: Number(inits || 0), calls_by_tool: hash(tools), failed_by_tool: hash(errTools) };
  });
  const [roll7Today, roll7Yesterday, errLog] = r.slice(list.length * 7);
  // Failures since tracking began (hash keys live 30 days), summed over the requested window, and newest-first recent entries.
  const failed_by_tool = {};
  for (const d of perDay) for (const [k, v] of Object.entries(d.failed_by_tool)) failed_by_tool[k] = (failed_by_tool[k] || 0) + v;
  const cutoff = t - ERR_TTL * 1000;
  const recent_errors = (Array.isArray(errLog) ? errLog : []).map((x) => { try { const o = JSON.parse(x); return { ts: String(o.ts), tool: String(o.tool), error_type: String(o.error_type) }; } catch { return null; } })
    .filter((x) => x && Date.parse(x.ts) >= cutoff);
  return {
    timezone: "Asia/Calcutta",
    generated_at: new Date(t).toISOString(),
    definitions: {
      confirmed_installs: "distinct anonymous clients with >=1 successful tools/call that day",
      installs_initialized: "distinct anonymous clients that sent initialize that day",
      failed_by_tool: "failed tool calls per tool over the requested window (per-day detail in days[].failed_by_tool). Only tracked from the deploy that added it; older days show {}",
      recent_errors: "newest-first log of failed calls (max 300, 30-day retention): UTC timestamp, tool, fixed error_type label. No IP, user agent or arguments are stored",
      active_7d: "distinct anonymous clients with >=1 successful call over the 7 days ending on the given day (may double-count a client across a weekly salt rotation)",
    },
    yesterday: perDay[1] ? { ...perDay[1], active_7d: roll7Yesterday || 0 } : null,
    today_so_far: { ...perDay[0], active_7d: roll7Today || 0 },
    failed_by_tool,
    recent_errors,
    last_7_days_total_calls: perDay.slice(1, 8).reduce((s, x) => s + x.successful_calls, 0),
    days: perDay,
  };
}
