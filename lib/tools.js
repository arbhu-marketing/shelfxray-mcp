// Pure data layer + tool definitions for the ShelfXray MCP server.
// Source data: the public Dark Store Index open dataset (CC BY 4.0),
// https://darkstoreindex.com/data . Public shopper-facing shelf reads only.
// No client data, no live API calls, nothing that needs credits.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { suggest } from "./fuzzy.js";

const here = dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(readFileSync(join(here, "..", "data", "shelf-data.json"), "utf8"));

export const SEARCH = DATA.search_summary;
export const SHELF = DATA.brand_shelf;

const readDates = [...new Set([...SEARCH, ...SHELF].map((r) => r.read_date))].sort();
export const AS_OF = readDates[readDates.length - 1]; // latest read date in the file
export const FIRST_READ = readDates[0];
export const DATASET_URL = "https://darkstoreindex.com/data";
export const CITATION = `Source: The Dark Store Index, ${fmtDate(FIRST_READ)} – ${fmtDate(AS_OF)}. ${DATASET_URL} (CC BY 4.0)`;

function fmtDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const mon = ["January","February","March","April","May","June","July","August","September","October","November","December"][m - 1];
  return `${d} ${mon} ${y}`;
}

export const PLATFORMS = [...new Set(SEARCH.map((r) => r.platform))].sort();
export const CITIES = [...new Set(SEARCH.map((r) => r.city))].sort();
export const CATEGORIES = [...new Set(SEARCH.map((r) => r.category))].sort();
export const KEYWORDS = [...new Set(SEARCH.map((r) => r.keyword))].sort();
/** keyword -> category, derived from the data (a keyword belongs to exactly one category). */
export const KEYWORD_CATEGORY = Object.fromEntries(SEARCH.map((r) => [r.keyword, r.category]));

export const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const lc = (s) => String(s ?? "").trim().toLowerCase();

/** Resolve a user string to a canonical value from a list (case-insensitive, with a few aliases). */
export function resolve(value, list, aliases = {}) {
  if (value == null || value === "") return { ok: true, value: null };
  const n = norm(value);
  const a = aliases[n];
  const target = a ?? n;
  const hit = list.find((x) => norm(x) === target) ?? list.find((x) => norm(x).includes(target) || target.includes(norm(x)));
  return hit ? { ok: true, value: hit } : { ok: false, value: null };
}
export const PLATFORM_ALIASES = { instamart: "swiggy instamart", swiggy: "swiggy instamart", "swiggy insta mart": "swiggy instamart" };
export const CITY_ALIASES = { delhi: "delhi ncr", ncr: "delhi ncr", "new delhi": "delhi ncr", delhincr: "delhi ncr", gurgaon: "delhi ncr", gurugram: "delhi ncr", noida: "delhi ncr", bangalore: "bengaluru", blr: "bengaluru" };
export const CATEGORY_ALIASES = { coffee: "coffee", "protein bars": "protein energy bars", protein: "protein energy bars", bars: "protein energy bars", baby: "baby care", "protein and energy bars": "protein energy bars" };

const FIELD_ALIASES = { platform: PLATFORM_ALIASES, city: CITY_ALIASES, category: CATEGORY_ALIASES, keyword: {} };
function badValue(field, value, list) {
  return { error: `Unknown ${field} "${value}".`, error_type: `unknown_${field}`, field, did_you_mean: suggest(value, list, FIELD_ALIASES[field] || {}), valid_values: list };
}

// Dates of the rows actually used for an answer (defaults to the whole dataset).
const datesOf = (rows) => (rows && rows.length ? [...new Set(rows.map((r) => r.read_date))].sort() : readDates);
let CUR = readDates; // set per call by run() wrapper
const asOf = () => CUR[CUR.length - 1];
const asOfText = () => `${asOf()} (cached${CUR.length > 1 ? `; rows read ${CUR.join(", ")}` : ""})`;

function envelope(extra) {
  return {
    data_as_of: asOf(),
    read_dates_of_rows_used: CUR,
    dataset_latest_read: AS_OF,
    read_type: "cached",
    data_note: `Cached public shelf reads, not live. Rows used here were read on ${CUR.join(", ")} (dataset spans ${FIRST_READ} to ${AS_OF}). Each row carries its own read_date; different city/platform sets were read on different days.`,
    citation: CITATION,
    license: "CC BY 4.0",
    ...extra,
  };
}

const DISCLAIMERS = [
  "Only the top 8 brands by store coverage per search are in the dataset: a brand not listed is not necessarily absent from the shelf.",
  "Ranks are a floor (platforms cap result lists), not catalogue positions.",
  "sponsored_slots_owned counts paid placements a brand held across the stores read; it is NOT rupees spent.",
  "Coverage is of the dark stores read (9 per city/platform), not of all dark stores.",
];

const text = (summary, obj) => ({
  content: [{ type: "text", text: `${summary}\n\n${JSON.stringify(obj, null, 2)}` }],
  structuredContent: obj,
});
const HINT = "Tip: call get_dataset_info for full coverage, or use the shelfxray_get_started prompt / shelfxray://getting-started resource for sample queries that work.";
export const fail = (message, obj = {}) => ({
  isError: true,
  content: [{
    type: "text",
    text: `${message}${obj.did_you_mean?.length ? "\nDid you mean: " + obj.did_you_mean.map((v) => `"${v}"`).join(", ") + "?" : ""}` +
      `${obj.valid_values ? "\nValid values: " + obj.valid_values.join(", ") : ""}` +
      `${obj.example ? "\nExample: " + JSON.stringify(obj.example) : ""}\n${HINT}\nData as of ${asOfText()}.`,
  }],
  structuredContent: envelope({ error: message, error_type: "tool_error", ...obj }),
});

function filters(args) {
  const out = { problems: [] };
  const p = resolve(args.platform, PLATFORMS, PLATFORM_ALIASES);
  if (!p.ok) return { fail: fail(`Unknown platform "${args.platform}".`, badValue("platform", args.platform, PLATFORMS)) };
  const c = resolve(args.city, CITIES, CITY_ALIASES);
  if (!c.ok) return { fail: fail(`Unknown city "${args.city}". Only Bengaluru and Delhi NCR are covered.`, badValue("city", args.city, CITIES)) };
  out.platform = p.value; out.city = c.value;
  return out;
}

const matchRow = (r, f) => (!f.platform || r.platform === f.platform) && (!f.city || r.city === f.city);
const round = (n, d = 1) => (n == null || Number.isNaN(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
const median = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const clampLimit = (v, def = 10) => Math.max(1, Math.min(50, Number.isFinite(+v) ? Math.floor(+v) : def));

function shelfRow(r) {
  return {
    brand: r.brand, platform: r.platform, city: r.city, category: r.category, keyword: r.keyword,
    stores_present: r.stores_present, stores_read: r.stores_read, coverage_pct: r.coverage_pct,
    best_rank: r.best_rank, lowest_rank_seen: r.lowest_rank_seen,
    sponsored_slots_owned: r.sponsored_slots_owned, read_date: r.read_date,
  };
}

/* ---------------- tool implementations ---------------- */

function getDatasetInfo() {
  const obj = envelope({
    name: DATA.name,
    publisher: "The Dark Store Index (ShelfXray)",
    dataset_url: DATASET_URL,
    downloads: {
      brand_shelf_csv: "https://darkstoreindex.com/data/dsi-brand-shelf-asof-2026-08-01.csv",
      search_summary_csv: "https://darkstoreindex.com/data/dsi-search-summary-asof-2026-08-01.csv",
      combined_json: "https://darkstoreindex.com/data/dsi-shelf-data-asof-2026-08-01.json",
    },
    method_url: "https://darkstoreindex.com/about",
    method: DATA.method_note,
    coverage: {
      platforms: PLATFORMS, cities: CITIES, categories: CATEGORIES, keywords: KEYWORDS,
      brand_shelf_rows: SHELF.length, search_summary_rows: SEARCH.length,
      distinct_brands: new Set(SHELF.map((r) => lc(r.brand))).size,
      read_dates_by_city_platform: Object.entries(
        SEARCH.reduce((a, r) => { a[`${r.city} / ${r.platform}`] = r.read_date; return a; }, {})
      ).map(([k, v]) => ({ city_platform: k, read_date: v })),
    },
    how_to_cite: CITATION,
    limitations: DISCLAIMERS,
    notes: DATA.notes,
    next_refresh: "Not scheduled. The data is a frozen snapshot until the source reads are re-run.",
    input_tips: "Inputs are case-insensitive. keyword must be one of coverage.keywords; platform, city and category must be one of the lists above (aliases such as Delhi, Bangalore and Instamart also work). brand is free text.",
    sample_queries: SAMPLE_QUERIES.map(({ tool, arguments: a, why }) => ({ tool, arguments: a, why })),
  });
  return text(`ShelfXray shelf data: Blinkit, Zepto and Swiggy Instamart in Bengaluru and Delhi NCR. Data as of ${asOf()} (cached, reads ${FIRST_READ} to ${AS_OF}). ${CITATION}`, obj);
}

function brandShelfSnapshot(args) {
  const q = norm(args.brand);
  if (!q) return fail("Provide a brand name, e.g. \"Cetaphil\" or \"Blue Tokai\".", { error_type: "missing_brand", example: { tool: "brand_shelf_snapshot", arguments: { brand: "Cetaphil" } } });
  const f = filters(args); if (f.fail) return f.fail;
  const kw = args.keyword ? resolve(args.keyword, KEYWORDS) : { ok: true, value: null };
  if (!kw.ok) return fail(`Unknown keyword "${args.keyword}".`, badValue("keyword", args.keyword, KEYWORDS));
  const cat = args.category ? resolve(args.category, CATEGORIES, CATEGORY_ALIASES) : { ok: true, value: null };
  if (!cat.ok) return fail(`Unknown category "${args.category}".`, badValue("category", args.category, CATEGORIES));

  let rows = SHELF.filter((r) => matchRow(r, f) && (!kw.value || r.keyword === kw.value) && (!cat.value || r.category === cat.value));
  const exact = rows.filter((r) => norm(r.brand) === q);
  const hits = exact.length ? exact : rows.filter((r) => norm(r.brand).includes(q) || q.includes(norm(r.brand)));
  if (!hits.length) {
    const suggestions = [...new Set(SHELF.map((r) => r.brand))].filter((b) => norm(b).split(" ").some((w) => w && q.split(" ").some((x) => x.length > 2 && (w.startsWith(x.slice(0, 3)))))).slice(0, 10);
    return text(`No rows for "${args.brand}" in the filtered data. Data as of ${asOfText()}. Only the top 8 brands per search are recorded, so absence here does not mean absence on the shelf.`,
      envelope({ brand_query: args.brand, matches: 0, filters: { platform: f.platform, city: f.city, keyword: kw.value, category: cat.value }, did_you_mean: suggestions, limitations: DISCLAIMERS }));
  }
  CUR = datesOf(hits);
  const limit = clampLimit(args.limit, 25);
  const sorted = hits.slice().sort((a, b) => b.coverage_pct - a.coverage_pct || a.best_rank - b.best_rank);
  const best = sorted[0];
  const totalSponsored = hits.reduce((s, r) => s + (r.sponsored_slots_owned || 0), 0);
  const obj = envelope({
    brand_query: args.brand,
    brands_as_listed: [...new Set(hits.map((r) => r.brand))],
    filters: { platform: f.platform, city: f.city, keyword: kw.value, category: cat.value },
    matches: hits.length,
    summary: {
      searches_where_present: new Set(hits.map((r) => `${r.platform}|${r.city}|${r.keyword}`)).size,
      best_rank_seen: Math.min(...hits.map((r) => r.best_rank)),
      avg_coverage_pct: round(hits.reduce((s, r) => s + r.coverage_pct, 0) / hits.length),
      total_sponsored_slots_owned: totalSponsored,
    },
    rows: sorted.slice(0, limit).map(shelfRow),
    truncated: sorted.length > limit,
    limitations: DISCLAIMERS,
  });
  const s = obj.summary;
  return text(`${best.brand}: seen in ${hits.length} search read(s); best rank #${s.best_rank_seen}, avg store coverage ${s.avg_coverage_pct}%, ${totalSponsored} sponsored slots owned. Data as of ${asOfText()}.`, obj);
}

function categoryBenchmark(args) {
  const f = filters(args); if (f.fail) return f.fail;
  const cat = args.category ? resolve(args.category, CATEGORIES, CATEGORY_ALIASES) : { ok: true, value: null };
  if (!cat.ok) return fail(`Unknown category "${args.category}".`, badValue("category", args.category, CATEGORIES));
  const sums = SEARCH.filter((r) => matchRow(r, f) && (!cat.value || r.category === cat.value));
  if (!sums.length) return fail("No data for that combination.", { error_type: "no_data_for_combination" });
  CUR = datesOf(sums);
  const groups = {};
  for (const r of sums) {
    const k = `${r.category}|${r.platform}|${r.city}`;
    (groups[k] ||= []).push(r);
  }
  const benchmarks = Object.entries(groups).map(([k, rs]) => {
    const [category, platform, city] = k.split("|");
    const read = rs.reduce((s, r) => s + r.stores_read, 0);
    const withAd = rs.reduce((s, r) => s + r.stores_with_any_ad, 0);
    const slots = SHELF.filter((r) => r.category === category && r.platform === platform && r.city === city).reduce((s, r) => s + (r.sponsored_slots_owned || 0), 0);
    return {
      category, platform, city, read_date: rs[0].read_date, searches: rs.map((r) => r.keyword),
      avg_distinct_brands_per_search: round(rs.reduce((s, r) => s + r.distinct_brands, 0) / rs.length),
      avg_results_depth: round(rs.reduce((s, r) => s + (r.results_depth_min + r.results_depth_max) / 2, 0) / rs.length),
      store_reads_with_any_ad_pct: read ? round((withAd / read) * 100) : null,
      sponsored_slots_among_top8_brands: slots,
      price_median_inr: median(rs.map((r) => r.price_median_inr)),
      price_min_inr: Math.min(...rs.map((r) => r.price_min_inr)),
      price_max_inr: Math.max(...rs.map((r) => r.price_max_inr)),
    };
  }).sort((a, b) => a.category.localeCompare(b.category) || a.city.localeCompare(b.city) || a.platform.localeCompare(b.platform));
  const adAvg = round(benchmarks.reduce((s, b) => s + (b.store_reads_with_any_ad_pct ?? 0), 0) / benchmarks.length);
  const obj = envelope({
    filters: { category: cat.value, platform: f.platform, city: f.city },
    benchmarks,
    note: "price_median_inr is the median of per-search medians (rupees, listed shelf prices); it is a shelf-price guide, not a market average.",
    limitations: DISCLAIMERS,
  });
  return text(`Category benchmark${cat.value ? ` for ${cat.value}` : ""}: ${benchmarks.length} category/platform/city group(s); on average ${adAvg}% of store reads showed at least one sponsored result. Data as of ${asOfText()}.`, obj);
}

function searchRankSummary(args) {
  const kwq = norm(args.keyword);
  if (!kwq) return fail("Provide a search keyword, e.g. \"protein bar\".", { error_type: "missing_keyword", valid_values: KEYWORDS, example: { tool: "search_rank_summary", arguments: { keyword: "protein bar" } } });
  const kw = resolve(args.keyword, KEYWORDS);
  if (!kw.ok) return fail(`Keyword "${args.keyword}" is not in the dataset.`, badValue("keyword", args.keyword, KEYWORDS));
  const f = filters(args); if (f.fail) return f.fail;
  const sums = SEARCH.filter((r) => r.keyword === kw.value && matchRow(r, f));
  if (!sums.length) return fail("No data for that combination.", { error_type: "no_data_for_combination" });
  CUR = datesOf(sums);
  const limit = clampLimit(args.top_n, 8);
  const results = sums.map((s) => {
    const brands = SHELF.filter((r) => r.keyword === kw.value && r.platform === s.platform && r.city === s.city)
      .sort((a, b) => b.coverage_pct - a.coverage_pct || a.best_rank - b.best_rank).slice(0, limit)
      .map((r) => ({ brand: r.brand, best_rank: r.best_rank, lowest_rank_seen: r.lowest_rank_seen, coverage_pct: r.coverage_pct, sponsored_slots_owned: r.sponsored_slots_owned }));
    return {
      platform: s.platform, city: s.city, read_date: s.read_date, stores_read: s.stores_read,
      distinct_brands: s.distinct_brands, results_depth: `${s.results_depth_min}–${s.results_depth_max}`,
      stores_with_any_ad: s.stores_with_any_ad, stores_with_no_ad: s.stores_with_no_ad,
      price_inr: { min: s.price_min_inr, median: s.price_median_inr, max: s.price_max_inr },
      top_brands: brands,
    };
  }).sort((a, b) => a.city.localeCompare(b.city) || a.platform.localeCompare(b.platform));
  const obj = envelope({ keyword: kw.value, category: sums[0].category, filters: { platform: f.platform, city: f.city }, results, limitations: DISCLAIMERS });
  const first = results[0];
  return text(`"${kw.value}": ${results.length} platform/city read(s). Example: ${first.platform}, ${first.city} – ${first.distinct_brands} brands, ad shown in ${first.stores_with_any_ad}/${first.stores_read} stores, median price ₹${first.price_inr.median}. Data as of ${asOfText()}.`, obj);
}

function sponsoredSlotLeaders(args) {
  const f = filters(args); if (f.fail) return f.fail;
  const kw = args.keyword ? resolve(args.keyword, KEYWORDS) : { ok: true, value: null };
  if (!kw.ok) return fail(`Unknown keyword "${args.keyword}".`, badValue("keyword", args.keyword, KEYWORDS));
  const cat = args.category ? resolve(args.category, CATEGORIES, CATEGORY_ALIASES) : { ok: true, value: null };
  if (!cat.ok) return fail(`Unknown category "${args.category}".`, badValue("category", args.category, CATEGORIES));
  const rows = SHELF.filter((r) => matchRow(r, f) && (!kw.value || r.keyword === kw.value) && (!cat.value || r.category === cat.value));
  if (!rows.length) return fail("No data for that combination.", { error_type: "no_data_for_combination" });
  CUR = datesOf(rows);
  const by = new Map();
  for (const r of rows) {
    const key = lc(r.brand);
    const e = by.get(key) || { brand: r.brand, sponsored_slots_owned: 0, searches_with_sponsored: 0, searches_present: 0, best_rank: Infinity };
    e.sponsored_slots_owned += r.sponsored_slots_owned || 0;
    e.searches_present += 1;
    if ((r.sponsored_slots_owned || 0) > 0) e.searches_with_sponsored += 1;
    e.best_rank = Math.min(e.best_rank, r.best_rank);
    by.set(key, e);
  }
  const limit = clampLimit(args.limit, 10);
  const leaders = [...by.values()].filter((e) => e.sponsored_slots_owned > 0)
    .sort((a, b) => b.sponsored_slots_owned - a.sponsored_slots_owned || a.brand.localeCompare(b.brand)).slice(0, limit);
  const total = [...by.values()].reduce((s, e) => s + e.sponsored_slots_owned, 0);
  const obj = envelope({
    filters: { platform: f.platform, city: f.city, keyword: kw.value, category: cat.value },
    total_sponsored_slots_among_listed_brands: total,
    leaders: leaders.map((e) => ({ ...e, share_of_listed_sponsored_slots_pct: total ? round((e.sponsored_slots_owned / total) * 100) : 0 })),
    note: "Slots owned are paid placements counted across stores read, never spend. Brand name variants (e.g. AVOLT / Avolt) are merged case-insensitively; distinct sub-brands (e.g. Nescafe vs Nescafe Gold) are separate.",
    limitations: DISCLAIMERS,
  });
  const top = obj.leaders[0];
  return text(top
    ? `Sponsored-slot leader: ${top.brand} with ${top.sponsored_slots_owned} slots (${top.share_of_listed_sponsored_slots_pct}% of listed). Data as of ${asOfText()}.`
    : `No sponsored placements recorded for the filter. Data as of ${asOfText()}.`, obj);
}

/* ---------------- sample queries (derived from the data, never invented) ---------------- */

const countBy = (rows, key) => rows.reduce((m, r) => m.set(r[key], (m.get(r[key]) || 0) + 1), new Map());
const kwRows = countBy(SHELF, "keyword");
const brandRows = countBy(SHELF, "brand");
// Most-covered keyword per category (ties broken alphabetically), and the brand present in most reads.
const topKeywordIn = (cat) => KEYWORDS.filter((k) => KEYWORD_CATEGORY[k] === cat).sort((a, b) => (kwRows.get(b) || 0) - (kwRows.get(a) || 0) || a.localeCompare(b))[0];
const TOP_BRAND = [...brandRows.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
const city0 = CITIES[0];
const cat0 = CATEGORIES[0];

export const SAMPLE_QUERIES = [
  { tool: "get_dataset_info", arguments: {}, why: "Coverage, valid keywords, read dates and how to cite." },
  ...CATEGORIES.map((c) => ({ tool: "search_rank_summary", arguments: { keyword: topKeywordIn(c), city: city0 }, why: `Who led the shelf for "${topKeywordIn(c)}" (${c}) in ${city0}.` })),
  { tool: "category_benchmark", arguments: { category: cat0 }, why: `Ad pressure, depth and price for ${cat0}.` },
  { tool: "sponsored_slot_leaders", arguments: { category: cat0, city: city0, limit: 3 }, why: `Who owns the sponsored slots in ${cat0}, ${city0}.` },
  { tool: "brand_shelf_snapshot", arguments: { brand: TOP_BRAND }, why: `How "${TOP_BRAND}" appeared on each platform and city.` },
];
export const DEFAULTS = { keyword: topKeywordIn("Protein & energy bars") || KEYWORDS[0], brand: TOP_BRAND, city: city0, category: cat0 };

/* ---------------- tool registry ---------------- */

const ANN = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
// `examples` is a non-restrictive JSON Schema hint (no enum), so every previously accepted input still validates.
const platformProp = { type: "string", description: `Optional. One of: ${PLATFORMS.join(", ")} (case-insensitive; "Instamart" also works).`, examples: PLATFORMS };
const cityProp = { type: "string", description: `Optional. One of: ${CITIES.join(", ")} (case-insensitive; "Delhi" and "Bangalore" also work).`, examples: CITIES };
const keywordProp = { type: "string", description: `Optional. A searched keyword, exactly one of: ${KEYWORDS.join(", ")}.`, examples: KEYWORDS.slice(0, 3) };
const categoryProp = { type: "string", description: `Optional. One of: ${CATEGORIES.join(", ")}.`, examples: CATEGORIES };

const wrap = (fn) => (args) => { CUR = readDates; try { return fn(args); } finally { CUR = readDates; } };

export const TOOLS = [
  {
    name: "get_dataset_info",
    title: "Dataset info, coverage and citation",
    description: "Describes the free ShelfXray / Dark Store Index quick-commerce shelf dataset: platforms, cities, categories, searched keywords, read dates, method, limitations and how to cite it, plus sample queries that work. Call first. Takes no arguments. Cached data, not live.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { ...ANN, title: "Dataset info, coverage and citation" },
    run: wrap(getDatasetInfo),
  },
  {
    name: "brand_shelf_snapshot",
    title: "Brand shelf snapshot by platform and city",
    description: "For one brand, shows how it appeared on the Blinkit / Zepto / Swiggy Instamart shelf in Bengaluru and Delhi NCR: stores present, coverage %, best and lowest rank seen, and sponsored slots owned, per search keyword. Cached data with read dates. Only top-8 brands per search are recorded. Example: {\"brand\": \"Cetaphil\", \"city\": \"Bengaluru\"}.",
    inputSchema: {
      type: "object",
      properties: {
        brand: { type: "string", description: "Required. Brand name, e.g. \"Cetaphil\", \"Blue Tokai\", \"Yoga Bar\". Case-insensitive; partial names match sub-brands (e.g. \"Nescafe\")." },
        platform: platformProp, city: cityProp, keyword: keywordProp, category: categoryProp,
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Max rows returned (default 25)." },
      },
      required: ["brand"], additionalProperties: false,
    },
    annotations: { ...ANN, title: "Brand shelf snapshot by platform and city" },
    run: wrap(brandShelfSnapshot),
  },
  {
    name: "category_benchmark",
    title: "Category benchmark: ad pressure, depth and price",
    description: "Benchmarks a category (Coffee, Protein & energy bars, Baby care) by platform and city: average distinct brands per search, results depth, share of store reads showing a sponsored result, sponsored slots held by the top brands, and shelf price range. Example: {\"category\": \"Coffee\", \"city\": \"Bengaluru\"}. Cached data.",
    inputSchema: { type: "object", properties: { category: categoryProp, platform: platformProp, city: cityProp }, additionalProperties: false },
    annotations: { ...ANN, title: "Category benchmark: ad pressure, depth and price" },
    run: wrap(categoryBenchmark),
  },
  {
    name: "search_rank_summary",
    title: "Search rank summary for a keyword",
    description: "For a searched keyword (e.g. \"protein bar\"), shows per platform and city which brands led the shelf (store coverage, best rank, sponsored slots), how many stores showed an ad, results depth and price spread. Keyword must be one of the searched keywords (see get_dataset_info). Example: {\"keyword\": \"protein bar\", \"city\": \"Bengaluru\"}. Cached data.",
    inputSchema: {
      type: "object",
      properties: {
        keyword: { type: "string", description: `Required. One of: ${KEYWORDS.join(", ")}.`, examples: KEYWORDS.slice(0, 3) },
        platform: platformProp, city: cityProp,
        top_n: { type: "integer", minimum: 1, maximum: 50, description: "Brands per platform/city (default 8)." },
      },
      required: ["keyword"], additionalProperties: false,
    },
    annotations: { ...ANN, title: "Search rank summary for a keyword" },
    run: wrap(searchRankSummary),
  },
  {
    name: "sponsored_slot_leaders",
    title: "Who owns the sponsored slots",
    description: "Ranks brands by sponsored placements owned (slots, not spend) on the quick-commerce shelf, optionally filtered by platform, city, category or keyword. Answers \"who is buying the slots above me?\". Example: {\"category\": \"Baby care\", \"city\": \"Bengaluru\", \"limit\": 3}. Cached data.",
    inputSchema: {
      type: "object",
      properties: { platform: platformProp, city: cityProp, keyword: keywordProp, category: categoryProp, limit: { type: "integer", minimum: 1, maximum: 50, description: "Default 10." } },
      additionalProperties: false,
    },
    annotations: { ...ANN, title: "Who owns the sponsored slots" },
    run: wrap(sponsoredSlotLeaders),
  },
];
