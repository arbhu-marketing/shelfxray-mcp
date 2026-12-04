// First-run help for new installs: sample queries, a getting-started resource and MCP prompts.
// Everything here is derived from the dataset at load time, so no keyword, brand or category is invented.
import { PLATFORMS, CITIES, CATEGORIES, KEYWORDS, AS_OF, CITATION, resolve, norm, SAMPLE_QUERIES, DEFAULTS } from "./tools.js";


export const GETTING_STARTED_URI = "shelfxray://getting-started";

export const GETTING_STARTED_TEXT = [
  "# ShelfXray MCP: getting started",
  "",
  `Free, read-only, cached snapshot of quick-commerce shelf data (latest read ${AS_OF}). Not live. ${CITATION}`,
  "",
  "## Valid inputs (case-insensitive; extra spaces are ignored)",
  `- platform: ${PLATFORMS.join(", ")}  (also accepted: "Instamart", "Swiggy")`,
  `- city: ${CITIES.join(", ")}  (also accepted: "Delhi", "Bangalore")`,
  `- category: ${CATEGORIES.join(", ")}`,
  `- keyword (the searches that were read, exactly these ${KEYWORDS.length}): ${KEYWORDS.join(", ")}`,
  "- brand: free text, e.g. a name that appears on the shelf. Only the top 8 brands per search are recorded, so a missing brand is not proof it is absent.",
  "",
  "## Sample queries that work",
  ...SAMPLE_QUERIES.map((q) => `- ${q.tool} ${JSON.stringify(q.arguments)} : ${q.why}`),
  "",
  "## If a call fails",
  "Failures come back with a message that lists the valid values and the closest matches. Fix the input and retry; get_dataset_info always lists what is covered.",
].join("\n");

export const GETTING_STARTED_RESOURCE = {
  uri: GETTING_STARTED_URI,
  name: "getting-started",
  title: "Getting started: valid inputs and sample queries",
  description: "Valid platforms, cities, categories and keywords, plus sample tool calls that work.",
  mimeType: "text/markdown",
  size: Buffer.byteLength(GETTING_STARTED_TEXT),
};
export const readGettingStarted = () => ({ uri: GETTING_STARTED_URI, mimeType: "text/markdown", text: GETTING_STARTED_TEXT });

const user = (text) => ({ role: "user", content: { type: "text", text } });

export const PROMPTS = [
  {
    name: "shelfxray_get_started",
    title: "Getting started with ShelfXray",
    description: "Learn what the dataset covers and run a first working query.",
    arguments: [],
    build: () => [user(`I'm new to the ShelfXray quick-commerce shelf data. First call get_dataset_info and tell me what it covers (platforms, cities, categories, keywords, as-of date). Then run these sample calls and summarise what they show, always stating the as-of date:\n${SAMPLE_QUERIES.slice(1).map((q) => `- ${q.tool} ${JSON.stringify(q.arguments)}`).join("\n")}`)],
  },
  {
    name: "keyword_shelf_check",
    title: "Who leads the shelf for a search keyword",
    description: `Brands, ad pressure and price spread for one searched keyword. Valid keywords: ${KEYWORDS.join(", ")}.`,
    arguments: [{ name: "keyword", description: `One of: ${KEYWORDS.join(", ")}. Default: ${DEFAULTS.keyword}.`, required: false }],
    build: (a) => [user(`Use search_rank_summary with keyword "${a.keyword}" and tell me which brands led the shelf on each platform and city, how many stores showed an ad, and the price spread. State the as-of date.`)],
    validate: (a) => {
      const k = a.keyword == null || a.keyword === "" ? { ok: true, value: DEFAULTS.keyword } : resolve(a.keyword, KEYWORDS);
      return k.ok && norm(a.keyword ?? DEFAULTS.keyword) ? { keyword: k.value } : { error: `Unknown keyword "${String(a.keyword).slice(0, 60)}". Valid keywords: ${KEYWORDS.join(", ")}.` };
    },
  },
  {
    name: "brand_shelf_check",
    title: "How a brand shows up on the shelf",
    description: `Platform and city presence, rank and sponsored slots for one brand. Example brand: ${DEFAULTS.brand}.`,
    arguments: [{ name: "brand", description: `A brand name. Default: ${DEFAULTS.brand}.`, required: false }],
    build: (a) => [user(`Use brand_shelf_snapshot for the brand "${a.brand}" and summarise where it appears, its coverage, best rank and sponsored slots by platform and city. State the as-of date and that only the top 8 brands per search are recorded.`)],
    validate: (a) => ({ brand: String(a.brand ?? "").trim().slice(0, 80) || DEFAULTS.brand }),
  },
];

export const PROMPT_LIST = PROMPTS.map(({ name, title, description, arguments: args }) => ({ name, title, description, arguments: args }));

/** @returns {{result:object}|{error:string}} */
export function getPrompt(name, rawArgs) {
  const p = PROMPTS.find((x) => x.name === name);
  if (!p) return { error: `Unknown prompt: ${String(name).slice(0, 60)}. Available: ${PROMPTS.map((x) => x.name).join(", ")}.` };
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  const v = p.validate ? p.validate(args) : {};
  if (v.error) return { error: v.error };
  return { result: { description: p.description, messages: p.build(v) } };
}
