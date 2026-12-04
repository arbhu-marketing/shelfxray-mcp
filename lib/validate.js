// Input validation for tools/call, run at the MCP layer BEFORE any data lookup.
// - normalises case/whitespace and known aliases to the canonical dataset values,
// - turns bad input into a friendly isError result (valid options + closest matches + an example),
// - never changes the published tool schemas (no enums), so every previously valid call still works.
import { PLATFORMS, CITIES, CATEGORIES, KEYWORDS, KEYWORD_CATEGORY, PLATFORM_ALIASES, CITY_ALIASES, CATEGORY_ALIASES, resolve, norm, fail } from "./tools.js";
import { suggest } from "./fuzzy.js";

const FIELDS = {
  platform: { list: PLATFORMS, aliases: PLATFORM_ALIASES },
  city: { list: CITIES, aliases: CITY_ALIASES, note: " Only Bengaluru and Delhi NCR are covered." },
  category: { list: CATEGORIES, aliases: CATEGORY_ALIASES },
  keyword: { list: KEYWORDS, aliases: {} },
};
const pick = (list, want) => (list.includes(want) ? want : list[0]);
const EXAMPLE_VALUE = { keyword: pick(KEYWORDS, "protein bar"), platform: pick(PLATFORMS, "Zepto"), city: pick(CITIES, "Bengaluru"), category: pick(CATEGORIES, "Coffee"), brand: "Cetaphil" };
const ARG_SYNONYMS = { query: "keyword", search: "keyword", term: "keyword", product: "keyword", search_term: "keyword", brand_name: "brand", name: "brand", location: "city", region: "city", store: "platform", app: "platform", n: "limit", count: "limit", top: "top_n" };

const show = (v) => String(typeof v === "string" ? v : JSON.stringify(v)).replace(/[\u0000-\u001f]+/g, " ").slice(0, 60);
const exampleFor = (tool, required) => ({ tool: tool.name, arguments: Object.fromEntries((required.length ? required : Object.keys(tool.inputSchema.properties || {}).slice(0, 1)).map((k) => [k, EXAMPLE_VALUE[k] ?? ""])) });
const blank = (v) => v === undefined || v === null || (typeof v === "string" && !norm(v));

/**
 * @param {{name:string, inputSchema:object}} tool
 * @param {object} rawArgs arguments as sent by the client
 * @returns {{args:object}|{result:object}} normalised args, or a ready-to-return isError tool result
 */
export function validateArgs(tool, rawArgs) {
  const props = tool.inputSchema.properties || {};
  const required = tool.inputSchema.required || [];
  const example = exampleFor(tool, required);
  const bad = (message, obj = {}) => ({ result: fail(message, { example, ...obj }) });

  // Unknown argument names: tool error (not a JSON-RPC error) so the model can self-correct.
  const extra = Object.keys(rawArgs).filter((k) => !(k in props));
  if (extra.length) {
    const hint = extra.map((k) => ARG_SYNONYMS[k.toLowerCase()] || suggest(k, Object.keys(props), {}, 1)[0]).filter((v, i, a) => v && v in props && a.indexOf(v) === i);
    return bad(`Unknown argument(s): ${extra.map(show).join(", ")}. This tool accepts: ${Object.keys(props).join(", ") || "(no arguments)"}.`,
      { error_type: "unknown_argument", did_you_mean: hint, valid_values: Object.keys(props) });
  }

  const args = {};
  for (const [k, v] of Object.entries(rawArgs)) {
    if (v === null || v === undefined || (typeof v === "string" && !norm(v))) continue; // null / "" / "  " mean "not given"
    args[k] = v;
  }

  for (const k of required) {
    if (blank(rawArgs[k])) {
      const t = k === "keyword" ? "missing_keyword" : k === "brand" ? "missing_brand" : "missing_argument";
      return bad(`Missing required argument "${k}"${k === "keyword" ? `. Pick one of the searched keywords` : ""}.`, { error_type: t, ...(k === "keyword" ? { valid_values: KEYWORDS } : {}) });
    }
  }

  for (const [k, spec] of Object.entries(props)) {
    if (!(k in args)) continue;
    if (spec.type === "string" && typeof args[k] !== "string") return bad(`Argument "${k}" must be a text value, e.g. ${JSON.stringify(EXAMPLE_VALUE[k] ?? "text")}; got ${Array.isArray(args[k]) ? "a list" : typeof args[k]}.`, { error_type: "bad_argument_type", field: k });
    if (k === "brand") args[k] = args[k].trim().replace(/\s+/g, " ");
    const f = FIELDS[k];
    if (!f) continue;
    const r = resolve(args[k], f.list, f.aliases);
    if (!r.ok || !r.value) {
      return bad(`Unknown ${k} "${show(args[k])}".${f.note || ""}`, { error_type: `unknown_${k}`, field: k, did_you_mean: suggest(args[k], f.list, f.aliases), valid_values: f.list });
    }
    args[k] = r.value; // canonical spelling
  }

  // keyword + category must agree (each keyword belongs to one category).
  if (args.keyword && args.category && tool.name !== "brand_shelf_snapshot" && KEYWORD_CATEGORY[args.keyword] !== args.category) {
    const inCat = KEYWORDS.filter((k) => KEYWORD_CATEGORY[k] === args.category);
    return bad(`Keyword "${args.keyword}" belongs to the category "${KEYWORD_CATEGORY[args.keyword]}", not "${args.category}". Drop one of the two, or use a keyword from "${args.category}".`,
      { error_type: "keyword_category_mismatch", valid_values: inCat, did_you_mean: [] });
  }
  return { args };
}
