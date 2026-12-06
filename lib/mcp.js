// Minimal stateless MCP server over Streamable HTTP (JSON responses, no sessions, no auth, read-only).
// Implements: initialize, notifications/*, ping, tools/list, tools/call.
import { TOOLS, AS_OF, CITATION } from "./tools.js";
import { SKILL_ENTRIES, SKILL_RESOURCES, readSkillFile } from "./skills.js";

const SERVER = {
  name: "in.shelfxray/shelf-data",
  title: "ShelfXray quick-commerce shelf data",
  version: "0.1.0",
  websiteUrl: "https://shelfxray.in/mcp",
};
const SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS =
  `Free, read-only quick-commerce shelf data for Blinkit, Zepto and Swiggy Instamart in Bengaluru and Delhi NCR (categories: Coffee, Protein & energy bars, Baby care). ` +
  `The data is a CACHED public snapshot, latest read ${AS_OF}; it is not live. Always state the as-of date when quoting numbers. ` +
  `Only the top 8 brands per search are recorded; sponsored slots are placements owned, not spend. Start with get_dataset_info. For a full brand or category audit, load the skill skill://quick-commerce-shelf-audit/SKILL.md. ${CITATION}`;

// ---- polite per-IP rate limit (best effort, per warm instance) ----
const LIMIT = 60;          // requests
const WINDOW_MS = 60_000;  // per minute
const hits = new Map();
export function rateCheck(ip, now = Date.now()) {
  const arr = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  if (arr.length >= LIMIT) {
    hits.set(ip, arr);
    return { ok: false, remaining: 0, retryAfter: Math.max(1, Math.ceil((WINDOW_MS - (now - arr[0])) / 1000)) };
  }
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > WINDOW_MS) hits.delete(k);
  return { ok: true, remaining: LIMIT - arr.length };
}

const CAPABILITIES = { tools: { listChanged: false }, resources: {}, extensions: { "io.modelcontextprotocol/skills": {} } };

const rpcError = (id, code, message, data) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data ? { data } : {}) } });
const rpcResult = (id, result) => ({ jsonrpc: "2.0", id, result });

function handleOne(msg, ctx) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return rpcError(msg?.id, -32600, "Invalid Request");
  const isNotification = msg.id === undefined || msg.id === null;
  const { method, params } = msg;
  if (typeof method !== "string") {
    // a response object from the client (e.g. to a server request): we send none, just accept
    return isNotification || "result" in msg || "error" in msg ? null : rpcError(msg.id, -32600, "Invalid Request");
  }
  if (isNotification) return null; // notifications/initialized, notifications/cancelled, ...
  switch (method) {
    case "initialize": {
      ctx.log?.({ evt: "init" });
      const asked = params?.protocolVersion;
      const protocolVersion = SUPPORTED.includes(asked) ? asked : SUPPORTED[0];
      return rpcResult(msg.id, {
        protocolVersion,
        capabilities: CAPABILITIES,
        serverInfo: SERVER,
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return rpcResult(msg.id, {});
    case "tools/list":
      return rpcResult(msg.id, {
        tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })),
      });
    case "tools/call": {
      const tool = TOOLS.find((t) => t.name === params?.name);
      if (!tool) return rpcError(msg.id, -32602, `Unknown tool: ${params?.name}`);
      const t0 = Date.now();
      let result;
      try {
        const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
        const allowed = Object.keys(tool.inputSchema.properties || {});
        const extra = Object.keys(args).filter((k) => !allowed.includes(k));
        if (extra.length) return rpcError(msg.id, -32602, `Unknown argument(s): ${extra.join(", ")}`);
        for (const r of tool.inputSchema.required || []) if (args[r] === undefined) return rpcError(msg.id, -32602, `Missing required argument: ${r}`);
        result = tool.run(args);
      } catch (e) {
        result = { isError: true, content: [{ type: "text", text: `Internal error: ${e.message}. Data as of ${AS_OF} (cached).` }] };
      }
      ctx.log?.({ evt: "call", tool: tool.name, ok: !result.isError, ms: Date.now() - t0 });
      return rpcResult(msg.id, result);
    }
    case "server/discover":
      return rpcResult(msg.id, { supportedVersions: SUPPORTED, capabilities: CAPABILITIES, serverInfo: SERVER, instructions: INSTRUCTIONS });
    case "skills/list":
      ctx.log?.({ evt: "skills_list" });
      return rpcResult(msg.id, { skills: SKILL_ENTRIES, ttlMs: 300000, cacheScope: "public" });
    case "skills/get": {
      const entry = SKILL_ENTRIES.find((e) => e.uri === params?.uri);
      if (!entry) return rpcError(msg.id, -32602, `Unknown skill: ${params?.uri}`);
      return rpcResult(msg.id, { skill: entry });
    }
    case "resources/list": return rpcResult(msg.id, { resources: SKILL_RESOURCES });
    case "resources/templates/list": return rpcResult(msg.id, { resourceTemplates: [] });
    case "resources/read": {
      const c = readSkillFile(params?.uri);
      if (!c) return rpcError(msg.id, -32002, `Resource not found: ${params?.uri}`);
      ctx.log?.({ evt: "skill_read", uri: c.uri });
      return rpcResult(msg.id, { contents: [c] });
    }
    case "prompts/list": return rpcResult(msg.id, { prompts: [] });
    default:
      return rpcError(msg.id, -32601, `Method not found: ${method}`);
  }
}

/**
 * Transport-agnostic request handler.
 * @returns {{status:number, headers:object, body:string|null}}
 */
export function handleMcp({ method, headers, rawBody, ip, log }) {
  const base = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, GET, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID, Authorization",
    "Access-Control-Expose-Headers": "Mcp-Session-Id, RateLimit-Limit, RateLimit-Remaining, Retry-After",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  const json = (status, obj, extra = {}) => ({ status, headers: { ...base, "Content-Type": "application/json", ...extra }, body: JSON.stringify(obj) });
  if (method === "OPTIONS") return { status: 204, headers: base, body: null };
  if (method !== "POST") {
    // Stateless server: no server-initiated SSE stream, no sessions to delete.
    return { status: 405, headers: { ...base, Allow: "POST, OPTIONS", "Content-Type": "application/json" }, body: JSON.stringify(rpcError(null, -32000, "Method not allowed. POST JSON-RPC to this endpoint (Streamable HTTP, stateless).")) };
  }
  const rl = rateCheck(ip || "unknown");
  const rlHeaders = { "RateLimit-Limit": String(LIMIT), "RateLimit-Remaining": String(rl.remaining) };
  if (!rl.ok) {
    return json(429, rpcError(null, -32000, `Rate limit: ${LIMIT} requests per minute per IP. Please retry in ${rl.retryAfter}s.`), { ...rlHeaders, "Retry-After": String(rl.retryAfter) });
  }
  if (rawBody && rawBody.length > 65536) return json(413, rpcError(null, -32600, "Request too large."), rlHeaders);
  let payload;
  try { payload = JSON.parse(rawBody || ""); } catch { return json(400, rpcError(null, -32700, "Parse error"), rlHeaders); }
  const proto = headers["mcp-protocol-version"];
  if (proto && !SUPPORTED.includes(proto)) return json(400, rpcError(null, -32600, `Unsupported MCP-Protocol-Version: ${proto}. Supported: ${SUPPORTED.join(", ")}`), rlHeaders);

  const ctx = { log };
  if (Array.isArray(payload)) {
    if (!payload.length) return json(400, rpcError(null, -32600, "Invalid Request"), rlHeaders);
    const out = payload.map((m) => handleOne(m, ctx)).filter(Boolean);
    return out.length ? json(200, out, rlHeaders) : { status: 202, headers: { ...base, ...rlHeaders }, body: null };
  }
  const out = handleOne(payload, ctx);
  if (!out) return { status: 202, headers: { ...base, ...rlHeaders }, body: null };
  return json(200, out, rlHeaders);
}
