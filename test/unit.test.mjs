// Offline tests (no network, no SDK): node --test test/unit.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

// ---- fake Upstash (pipeline REST) ----
const redis = { kv: new Map(), ttl: new Map(), fail: false };
function runCmd([cmd, ...a]) {
  const c = String(cmd).toUpperCase(); const k = a[0];
  const get = () => redis.kv.get(k);
  switch (c) {
    case "SET": if (a.includes("NX") && redis.kv.has(k)) return null; redis.kv.set(k, a[1]); return "OK";
    case "GET": return get() ?? null;
    case "INCR": redis.kv.set(k, String(Number(get() || 0) + 1)); return Number(get());
    case "HINCRBY": { const h = get() || {}; h[a[1]] = String(Number(h[a[1]] || 0) + Number(a[2])); redis.kv.set(k, h); return Number(h[a[1]]); }
    case "HGETALL": return Object.entries(get() || {}).flat();
    case "LPUSH": { const l = get() || []; l.unshift(a[1]); redis.kv.set(k, l); return l.length; }
    case "LTRIM": redis.kv.set(k, (get() || []).slice(Number(a[1]), Number(a[2]) + 1)); return "OK";
    case "LRANGE": return (get() || []).slice(Number(a[1]), Number(a[2]) + 1);
    case "EXPIRE": redis.ttl.set(k, Number(a[1])); return 1;
    case "PFADD": { const s = get() || new Set(); s.add(a[1]); redis.kv.set(k, s); return 1; }
    case "PFCOUNT": return new Set(a.flatMap((x) => [...(redis.kv.get(x) || [])])).size;
    default: throw new Error("unsupported " + c);
  }
}
let redisSrv, sbSrv; const sbRows = []; const sbReq = []; let sbDelay = 0; let sbStatus = 201;
before(async () => {
  redisSrv = createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
    if (redis.fail) { res.statusCode = 500; return res.end("x"); }
    res.setHeader("content-type", "application/json"); res.end(JSON.stringify(JSON.parse(b).map((c) => ({ result: runCmd(c) }))));
  }); }).listen(0);
  sbSrv = createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => setTimeout(() => {
    sbReq.push({ method: req.method, url: req.url, headers: req.headers, body: b });
    if (req.method === "POST" && req.url.startsWith("/rest/v1/mcp_query_log")) { if (sbStatus < 300) sbRows.push(...JSON.parse(b)); res.statusCode = sbStatus; return res.end(); }
    res.setHeader("content-type", "application/json"); res.end(req.url.includes("/rpc/") ? JSON.stringify({ total_calls: 1 }) : JSON.stringify([{ id: 1 }]));
  }, sbDelay)); }).listen(0);
  await new Promise((r) => setTimeout(r, 50));
  process.env.KV_REST_API_URL = `http://127.0.0.1:${redisSrv.address().port}`;
  process.env.KV_REST_API_TOKEN = "t";
  process.env.MCP_STATS_TOKEN = "s".repeat(40);
});
after(() => { redisSrv.close(); sbSrv.close(); });
const enableQL = () => Object.assign(process.env, { QUERY_LOG_ENABLED: "1", SUPABASE_URL: `http://127.0.0.1:${sbSrv.address().port}`, SUPABASE_SERVICE_KEY: "svc", INSTALL_ID_SECRET: "i".repeat(40) });
const disableQL = () => { delete process.env.QUERY_LOG_ENABLED; };

const { handleMcp } = await import("../lib/mcp.js");
const { TOOLS, KEYWORDS, PLATFORMS, CITIES, CATEGORIES, SAMPLE_QUERIES } = await import("../lib/tools.js");
const call = (name, args, log) => {
  const out = handleMcp({ method: "POST", headers: {}, ip: "1.2.3.4", log, rawBody: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  return JSON.parse(out.body).result ?? JSON.parse(out.body);
};
const rpc = (method, params) => JSON.parse(handleMcp({ method: "POST", headers: {}, ip: "1.2.3.4", rawBody: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).body);

// ---------------- 1. validation ----------------
test("valid inputs still succeed, including every sample query and description example", () => {
  for (const q of SAMPLE_QUERIES) assert.equal(call(q.tool, q.arguments).isError, undefined, `${q.tool} ${JSON.stringify(q.arguments)}`);
  for (const [t, a] of [["brand_shelf_snapshot", { brand: "Cetaphil", city: "Bengaluru" }], ["category_benchmark", { category: "Coffee", city: "Bengaluru" }],
    ["search_rank_summary", { keyword: "protein bar", city: "Bengaluru" }], ["sponsored_slot_leaders", { category: "Baby care", city: "Bengaluru", limit: 3 }]])
    assert.equal(call(t, a).isError, undefined, t);
});
test("case, whitespace and aliases are normalised", () => {
  const r = call("search_rank_summary", { keyword: "  PROTEIN   Bar ", platform: "instamart", city: "Delhi", top_n: 2 });
  assert.equal(r.isError, undefined);
  assert.equal(r.structuredContent.keyword, "protein bar");
  assert.deepEqual(r.structuredContent.results.map((x) => x.platform), ["Swiggy Instamart"]);
  assert.equal(call("search_rank_summary", { keyword: "protein bar", city: "" , platform: null }).isError, undefined, "blank optionals mean not given");
});
test("near-miss keyword gets a friendly error with suggestion and valid values", () => {
  const r = call("search_rank_summary", { keyword: "protein powder" });
  assert.equal(r.isError, true);
  assert.equal(r.structuredContent.error_type, "unknown_keyword");
  assert.ok(r.structuredContent.did_you_mean.includes("protein bar"));
  assert.deepEqual(r.structuredContent.valid_values, KEYWORDS);
  assert.match(r.content[0].text, /Did you mean: "protein bar"/);
  assert.match(r.content[0].text, /Valid values: .*baby lotion/);
  assert.match(r.content[0].text, /get_dataset_info/);
  assert.deepEqual(r.structuredContent.example, { tool: "search_rank_summary", arguments: { keyword: "protein bar" } });
});
test("typos in city, platform, category are suggested", () => {
  assert.deepEqual(call("category_benchmark", { city: "Bengalore" }).structuredContent.did_you_mean, ["Bengaluru"]);
  assert.ok(call("category_benchmark", { platform: "Blinkt" }).structuredContent.did_you_mean.includes("Blinkit"));
  assert.ok(call("category_benchmark", { category: "Cofee" }).structuredContent.did_you_mean.includes("Coffee"));
  const far = call("search_rank_summary", { keyword: "pizza" });
  assert.equal(far.isError, true); assert.deepEqual(far.structuredContent.did_you_mean, []);
});
test("missing/empty required, unknown args, wrong types and keyword/category mismatch are tool errors (not protocol errors)", () => {
  assert.equal(call("search_rank_summary", {}).structuredContent.error_type, "missing_keyword");
  assert.equal(call("search_rank_summary", { keyword: "   " }).structuredContent.error_type, "missing_keyword");
  assert.equal(call("brand_shelf_snapshot", {}).structuredContent.error_type, "missing_brand");
  const u = call("search_rank_summary", { query: "protein bar" });
  assert.equal(u.structuredContent.error_type, "unknown_argument"); assert.deepEqual(u.structuredContent.did_you_mean, ["keyword"]);
  assert.equal(call("search_rank_summary", { keyword: ["protein bar"] }).structuredContent.error_type, "bad_argument_type");
  const m = call("sponsored_slot_leaders", { keyword: "protein bar", category: "Coffee" });
  assert.equal(m.structuredContent.error_type, "keyword_category_mismatch");
  assert.equal(call("nope", {}).error.code, -32602, "unknown tool stays a protocol error");
});
test("schemas stay backward compatible: no enums, same required lists, examples added", () => {
  for (const t of TOOLS) for (const p of Object.values(t.inputSchema.properties || {})) assert.equal(p.enum, undefined);
  assert.deepEqual(TOOLS.map((t) => [t.name, t.inputSchema.required || []]), [["get_dataset_info", []], ["brand_shelf_snapshot", ["brand"]], ["category_benchmark", []], ["search_rank_summary", ["keyword"]], ["sponsored_slot_leaders", []]]);
  assert.deepEqual(TOOLS.find((t) => t.name === "search_rank_summary").inputSchema.properties.platform.examples, PLATFORMS);
  assert.deepEqual(TOOLS.find((t) => t.name === "category_benchmark").inputSchema.properties.city.examples, CITIES);
  assert.deepEqual(TOOLS.find((t) => t.name === "category_benchmark").inputSchema.properties.category.examples, CATEGORIES);
});
test("onboarding help: prompts, getting-started resource, dataset info sample queries", () => {
  const init = rpc("initialize", { protocolVersion: "2025-11-25" }).result;
  assert.ok(init.capabilities.prompts && init.capabilities.resources);
  const names = rpc("prompts/list").result.prompts.map((p) => p.name);
  assert.deepEqual(names, ["shelfxray_get_started", "keyword_shelf_check", "brand_shelf_check"]);
  assert.match(rpc("prompts/get", { name: "keyword_shelf_check", arguments: { keyword: "Protein Bar" } }).result.messages[0].content.text, /"protein bar"/);
  assert.equal(rpc("prompts/get", { name: "keyword_shelf_check", arguments: { keyword: "pizza" } }).error.code, -32602);
  assert.ok(rpc("resources/list").result.resources.some((r) => r.uri === "shelfxray://getting-started"));
  const txt = rpc("resources/read", { uri: "shelfxray://getting-started" }).result.contents[0].text;
  for (const k of KEYWORDS) assert.ok(txt.includes(k));
  assert.ok(call("get_dataset_info", {}).structuredContent.sample_queries.length === SAMPLE_QUERIES.length);
});

// ---------------- 2. failure logging (Redis) ----------------
test("failures write per-day per-tool hash + capped list with 30-day TTL, exposed on /stats; no args/IP/UA stored", async () => {
  const { record, readStats, istDay } = await import("../lib/stats.js");
  const events = [];
  call("search_rank_summary", { keyword: "secret-john@example.com 9920096686" }, (o) => events.push(o));
  call("search_rank_summary", { keyword: "protein bar" }, (o) => events.push(o));
  assert.deepEqual(events.map((e) => [e.ok, e.error_type]), [[false, "unknown_keyword"], [true, undefined]]);
  await record(events, { ip: "9.9.9.9", ua: "UA-STRING" });
  const day = istDay();
  assert.deepEqual(redis.kv.get(`mcpm:d:${day}:errors_by_tool`), { search_rank_summary: "1" });
  assert.equal(redis.ttl.get(`mcpm:d:${day}:errors_by_tool`), 30 * 86400);
  assert.equal(redis.ttl.get("mcpm:errlog"), 30 * 86400);
  assert.equal(redis.kv.get(`mcpm:d:${day}:errors`), "1");
  const dump = JSON.stringify([...redis.kv.entries()].map(([k, v]) => [k, v instanceof Set ? [...v] : v]));
  for (const bad of ["john@example.com", "9920096686", "9.9.9.9", "UA-STRING"]) assert.ok(!dump.includes(bad), `redis must not contain ${bad}`);
  const s = await readStats(3);
  assert.deepEqual(s.failed_by_tool, { search_rank_summary: 1 });
  assert.equal(s.recent_errors.length, 1);
  assert.deepEqual(Object.keys(s.recent_errors[0]).sort(), ["error_type", "tool", "ts"]);
  assert.equal(s.recent_errors[0].error_type, "unknown_keyword");
  assert.equal(s.days[0].failed_by_tool.search_rank_summary, 1);
  // list cap
  const many = Array.from({ length: 350 }, () => ({ evt: "call", tool: "search_rank_summary", ok: false, error_type: "unknown_city" }));
  await record(many, { ip: "1", ua: "u" });
  assert.equal(redis.kv.get("mcpm:errlog").length, 300);
});
test("a Redis outage never throws out of record()", async () => {
  const { record } = await import("../lib/stats.js");
  redis.fail = true;
  try { await record([{ evt: "call", tool: "x", ok: false, error_type: "a_b" }], { ip: "1", ua: "u" }); } finally { redis.fail = false; }
});

// ---------------- 3. query log (Supabase) ----------------
test("query log is off by default and does nothing", async () => {
  disableQL(); sbRows.length = 0;
  const { logQueries, queryLogEnabled } = await import("../lib/querylog.js");
  assert.equal(queryLogEnabled(), false);
  assert.equal(await logQueries([{ evt: "call", tool: "t", ok: true, ms: 1, _args: {} }], { ip: "1", ua: "u" }), false);
  assert.equal(sbRows.length, 0);
});
test("scrubbing removes emails, phones and long digit runs; keeps dates and keywords; caps size", async () => {
  const { scrubArgs, scrubText } = await import("../lib/querylog.js");
  assert.equal(scrubText("mail a.b@x.co or call +91 99200 96686 or 9920096686 or id 1234567890123 on 2026-12-05"), "mail [email] or call [phone] or [phone] or id [phone] on 2026-12-05");
  assert.equal(scrubText("order 123456789"), "order [number]");
  const { args, query_text } = scrubArgs({ keyword: "protein bar", brand: "x@y.com", limit: 5 });
  assert.deepEqual(args, { keyword: "protein bar", brand: "[email]", limit: 5 }); assert.equal(query_text, "protein bar [email]");
  const big = scrubArgs({ brand: "a".repeat(5000), extra: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, "b".repeat(300)])) });
  assert.equal(big.args._truncated, true);
});
test("rows have the required fields; install id is stable, HMAC based, not weekly-rotating and not the IP/UA", async () => {
  enableQL();
  const { buildRows, installId } = await import("../lib/querylog.js");
  const events = [{ evt: "init", client_name: "cursor-vscode" }, { evt: "call", tool: "search_rank_summary", ok: false, ms: 1.4, error_type: "unknown_keyword", _msg: 'Unknown keyword "a@b.com".', _args: { keyword: "a@b.com" } },
    { evt: "call", tool: "get_dataset_info", ok: true, ms: 3, _args: undefined }];
  const rows = buildRows(events, { ip: "5.5.5.5", ua: "Agent/1" });
  assert.equal(rows.length, 3);
  const id = installId("5.5.5.5", "Agent/1");
  assert.match(id, /^[0-9a-f]{24}$/); assert.ok(rows.every((r) => r.install_id === id));
  assert.equal(installId("5.5.5.5", "Agent/1"), id); assert.notEqual(installId("5.5.5.6", "Agent/1"), id);
  assert.deepEqual(rows[1], { ts: rows[1].ts, install_id: id, tool: "search_rank_summary", args: { keyword: "[email]" }, query_text: "[email]", ok: false, error_type: "unknown_keyword", error_msg: 'Unknown keyword "[email]".', latency_ms: 1, client_name: null });
  assert.equal(rows[2].ok, true); assert.equal(rows[2].error_type, null); assert.deepEqual(rows[2].args, {});
  assert.equal(rows[0].tool, "(initialize)"); assert.equal(rows[0].client_name, "cursor-vscode");
  assert.ok(!JSON.stringify(rows).includes("5.5.5.5") && !JSON.stringify(rows).includes("Agent/1"));
});
test("logQueries posts one batch with the service key, and failures/timeouts never throw", async () => {
  enableQL(); sbRows.length = 0; sbReq.length = 0; sbDelay = 0; sbStatus = 201;
  const { logQueries } = await import("../lib/querylog.js");
  assert.equal(await logQueries([{ evt: "call", tool: "get_dataset_info", ok: true, ms: 2, _args: {} }], { ip: "1", ua: "u" }), true);
  assert.equal(sbReq[0].headers.apikey, "svc"); assert.equal(sbReq[0].headers.prefer, "return=minimal"); assert.equal(sbRows.length, 1);
  sbStatus = 500; assert.equal(await logQueries([{ evt: "call", tool: "t", ok: true, ms: 1, _args: {} }], { ip: "1", ua: "u" }), false);
  sbStatus = 201; sbDelay = 400;
  const t0 = Date.now();
  assert.equal(await logQueries([{ evt: "call", tool: "t", ok: true, ms: 1, _args: {} }], { ip: "1", ua: "u" }, { timeoutMs: 100 }), false);
  assert.ok(Date.now() - t0 < 350, "aborted at the timeout");
  sbDelay = 0; await new Promise((r) => setTimeout(r, 450)); // let the aborted request drain at the fake server
  assert.equal(await logQueries([{ evt: "call", tool: "t", ok: true, _args: {} }], { ip: "1", ua: "u" }, { fetchImpl: () => { throw new Error("boom"); } }), false);
});

// ---------------- 4. handler: response first, bookkeeping after; byte-identical response ----------------
function fakeRes() { const r = { headers: {}, ended: false, endedAt: 0, setHeader(k, v) { r.headers[k] = v; }, end(b) { r.body = b; r.ended = true; r.endedAt = Date.now(); } }; return r; }
const fakeReq = (body, extra = {}) => ({ method: "POST", headers: { "content-type": "application/json", "user-agent": "UA", ...extra }, body, socket: { remoteAddress: "7.7.7.7" } });
test("api/mcp.js: response is sent before slow stats/query-log writes finish and equals the pure handler output", async () => {
  enableQL(); sbRows.length = 0; sbDelay = 600; 
  const handler = (await import("../api/mcp.js")).default;
  const body = JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "search_rank_summary", arguments: { keyword: "protein bar", city: "Bengaluru" } } });
  const pure = handleMcp({ method: "POST", headers: {}, ip: "7.7.7.7", rawBody: body });
  const res = fakeRes(); const t0 = Date.now();
  let waited = null;
  globalThis[Symbol.for("@vercel/request-context")] = { get: () => ({ waitUntil: (p) => { waited = p; } }) };
  try {
    await handler(fakeReq(body), res);
    assert.equal(res.ended, true); assert.ok(Date.now() - t0 < 250, "handler returned without waiting for Supabase");
    assert.equal(res.body, pure.body); assert.equal(res.statusCode, pure.status);
    for (const [k, v] of Object.entries(pure.headers)) if (!/^RateLimit-Remaining$/.test(k)) assert.equal(res.headers[k], v, k);
    assert.ok(waited, "background work handed to waitUntil");
    await waited; assert.equal(sbRows.length, 1); assert.equal(sbRows[0].args.keyword, "protein bar");
  } finally { delete globalThis[Symbol.for("@vercel/request-context")]; sbDelay = 0; }
});
test("api/mcp.js: Supabase and Redis both down, call still answered; test header skips logging; console has no args", async () => {
  enableQL(); sbRows.length = 0; sbStatus = 500; redis.fail = true;
  const handler = (await import("../api/mcp.js")).default;
  const lines = []; const orig = console.log; console.log = (s) => lines.push(String(s));
  try {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_rank_summary", arguments: { keyword: "hidden-keyword-zzz" } } });
    const res = fakeRes(); await handler(fakeReq(body), res);
    assert.equal(JSON.parse(res.body).result.isError, true);
    const res2 = fakeRes(); await handler(fakeReq(body, { "x-shelfxray-test": "1" }), res2); assert.equal(res2.ended, true);
  } finally { console.log = orig; sbStatus = 201; redis.fail = false; }
  const callLine = lines.find((l) => l.includes('"evt":"call"'));
  assert.ok(callLine && callLine.includes('"error_type":"unknown_keyword"') && callLine.includes('"ok":false'));
  assert.ok(!lines.join("\n").includes("hidden-keyword-zzz"), "no arguments in console logs");
  assert.equal(sbRows.length, 0);
});

// ---------------- 5. review endpoints ----------------
async function qcall(url, token) {
  const h = (await import("../api/queries.js")).default; const res = fakeRes();
  await h({ method: "GET", url, headers: token ? { authorization: `Bearer ${token}` } : {} }, res); return res;
}
test("/queries and /queries/top: 404 without the token, filters passed to Supabase, 503 when disabled", async () => {
  enableQL(); sbReq.length = 0;
  assert.equal((await qcall("/queries")).statusCode, 404);
  assert.equal((await qcall("/queries", "wrong".repeat(10))).statusCode, 404);
  const tok = "s".repeat(40); const id = "a".repeat(24);
  const r = await qcall(`/queries?from=2026-12-01&to=2026-12-05&install=${id}&q=protein&tool=search_rank_summary&ok=false&limit=5`, tok);
  assert.equal(r.statusCode, 200);
  const u = new URL("http://x" + sbReq.at(-1).url);
  assert.equal(u.searchParams.get("install_id"), `eq.${id}`); assert.equal(u.searchParams.get("tool"), "eq.search_rank_summary");
  assert.equal(u.searchParams.get("ok"), "eq.false"); assert.equal(u.searchParams.get("query_text"), "ilike.*protein*"); assert.equal(u.searchParams.get("limit"), "5");
  assert.match(u.searchParams.get("and"), /ts\.gte\.2026-12-01.*ts\.lte\.2026-12-05/);
  assert.equal((await qcall("/queries?install=bad", tok)).statusCode, 400);
  assert.equal((await qcall("/queries?from=nonsense", tok)).statusCode, 400);
  const top = await qcall("/queries?view=top&days=30", tok);
  assert.equal(top.statusCode, 200); assert.equal(JSON.parse(sbReq.at(-1).body).p_days, 30); assert.match(sbReq.at(-1).url, /rpc\/mcp_query_top/);
  disableQL(); assert.equal((await qcall("/queries", tok)).statusCode, 503);
});
