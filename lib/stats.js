// Anonymous usage counters for the scorecard (Upstash Redis via Vercel Marketplace).
//
// Privacy: no raw IP, user agent or tool arguments are stored. A client is counted as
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
async function saltFor(epoch) {
  if (saltCache.has(epoch)) return saltCache.get(epoch);
  const key = `${P}salt:${epoch}`;
  const [, salt] = await pipeline([["SET", key, randomBytes(32).toString("hex"), "NX", "EX", String(15 * 86400)], ["GET", key]]);
  saltCache.clear();
  saltCache.set(epoch, salt);
  return salt;
}

/** events: [{evt:"init"} | {evt:"call", tool, ok}] */
export async function record(events, { ip, ua }) {
  if (!ENABLED || !events.length) return;
  try {
    const now = Date.now();
    const salt = await saltFor(epochOf(now));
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
        } else { cmds.push(["INCR", d + "errors"]); touched.add("errors"); }
      }
    }
    for (const k of touched) cmds.push(["EXPIRE", d + k, String(DAY_TTL)]);
    await pipeline(cmds);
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
    cmds.push(["PFCOUNT", d + "init"], ["PFCOUNT", d + "active"], ["GET", d + "calls"], ["GET", d + "errors"], ["GET", d + "inits"], ["HGETALL", d + "tools"]);
  }
  const win = (start) => list.slice(start, start + 7).map((day) => `${P}d:${day}:active`);
  cmds.push(["PFCOUNT", ...win(0)], ["PFCOUNT", ...win(1)]);
  const r = await pipeline(cmds, 4000);
  const perDay = list.map((day, i) => {
    const [inst, active, calls, errors, inits, tools] = r.slice(i * 6, i * 6 + 6);
    const t2 = {};
    for (let j = 0; j < (tools || []).length; j += 2) t2[tools[j]] = Number(tools[j + 1]);
    return { day, installs_initialized: inst || 0, confirmed_installs: active || 0, successful_calls: Number(calls || 0), failed_calls: Number(errors || 0), initialize_requests: Number(inits || 0), calls_by_tool: t2 };
  });
  const [roll7Today, roll7Yesterday] = r.slice(list.length * 6);
  return {
    timezone: "Asia/Calcutta",
    generated_at: new Date(t).toISOString(),
    definitions: {
      confirmed_installs: "distinct anonymous clients with >=1 successful tools/call that day",
      installs_initialized: "distinct anonymous clients that sent initialize that day",
      active_7d: "distinct anonymous clients with >=1 successful call over the 7 days ending on the given day (may double-count a client across a weekly salt rotation)",
    },
    yesterday: perDay[1] ? { ...perDay[1], active_7d: roll7Yesterday || 0 } : null,
    today_so_far: { ...perDay[0], active_7d: roll7Today || 0 },
    last_7_days_total_calls: perDay.slice(1, 8).reduce((s, x) => s + x.successful_calls, 0),
    days: perDay,
  };
}
