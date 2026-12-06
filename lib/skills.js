// Skills over MCP (io.modelcontextprotocol/skills, beta). Skill files are embedded so serverless bundles need no fs reads.
import { createHash } from "node:crypto";

const FILES = {
  "skill://quick-commerce-shelf-audit/SKILL.md": "---\nname: quick-commerce-shelf-audit\ndescription: Run a brand or category shelf audit on Blinkit, Zepto and Swiggy Instamart (Bengaluru, Delhi NCR) with the ShelfXray tools. Use when someone asks how a brand shows up on quick commerce, who outranks or outbids it, whether to buy sponsored slots, or how crowded a category shelf is.\n---\n\n# Quick-commerce shelf audit\n\nTurns the five ShelfXray tools into a short, honest audit a brand or category manager can act on. The data is a cached public snapshot (store reads 23 July to 1 August 2026), not live. Every number you quote carries that as-of date.\n\n## When to use\n- \"How is <brand> doing on Blinkit / Zepto / Instamart?\"\n- \"Who is buying the sponsored slots above us?\"\n- \"Is the protein bar (or coffee, or baby care) shelf too crowded to enter?\"\n- \"Which platform or city should we fix first?\"\n\nIf the brand, category, city or platform is outside coverage (categories: Coffee, Protein & energy bars, Baby care; cities: Bengaluru, Delhi NCR), say so plainly and stop. Do not estimate from outside data.\n\n## Workflow\n1. Call `get_dataset_info` once. Note the read dates, the keyword list and the limits.\n2. Pick the scope:\n   - Brand audit: `brand_shelf_snapshot` with the brand (partial names match sub-brands). Run it without platform and city first, then narrow.\n   - Category audit: `category_benchmark` for the category, then `search_rank_summary` for its two or three biggest keywords.\n3. Find who is above the brand: `search_rank_summary` for each keyword where the brand appears, then `sponsored_slot_leaders` for the same keyword and city.\n4. Compare platforms and cities side by side. The useful finding is usually a gap: present in one city but thin in the other, ranked well organically but outbid on ads, or strong on one platform and missing on another.\n5. Write the audit using the template below.\n\n## Reading the numbers correctly\n- Coverage % is the share of store reads where the brand appeared in the recorded results. Low coverage on one platform usually means availability (listing or dark-store stocking), not ranking.\n- Only the top 8 brands per search are recorded. A brand missing from a result may sit lower, not be absent. Say \"not in the recorded top 8\", never \"not listed\".\n- Sponsored slots are placements owned, not ad spend. Never convert slots to rupees.\n- A best rank seen once is not a typical rank. Quote best and lowest rank together.\n- Each city and platform pair was read on its own day (get_dataset_info lists them, between 23 July and 1 August 2026). When comparing platforms or cities, name both read dates.\n- Ranks are a floor, because platforms cap how many results they show. They are not catalogue positions.\n- Stores that were not read are excluded, never counted as absent.\n- The snapshot is a single window. Do not describe trends over time from it.\n\n## Audit template\n**Scope:** brand or category, platforms, cities, keywords. **Data:** ShelfXray / Dark Store Index public snapshot, store reads 23 July to 1 August 2026 (cached, not live).\n1. **Headline:** one sentence with the single most important gap.\n2. **Where it shows up:** coverage and rank range per platform and city (small table).\n3. **Who is above it:** brands outranking it per keyword, and who owns the sponsored slots.\n4. **Shelf pressure:** brands per search, share of reads with an ad, price range (from `category_benchmark`).\n5. **What to check next:** two or three concrete actions (listing or stocking gaps, keywords to defend, slots worth testing), each tied to a number above.\n6. **Limits:** cached snapshot, top 8 only, slots not spend.\n\nEnd with the citation from `get_dataset_info` (CC BY 4.0). For fresh or wider reads, point to https://shelfxray.in .\n",
};

function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  const out = {};
  if (m) for (const line of m[1].split("\n")) { const i = line.indexOf(":"); if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  return out;
}
const enc = new TextEncoder();
const meta = (uri) => { const bytes = enc.encode(FILES[uri]); return { uri, digest: "sha256:" + createHash("sha256").update(bytes).digest("hex"), size: bytes.length }; };

export const SKILL_ENTRIES = Object.keys(FILES).filter((u) => u.endsWith("/SKILL.md")).map((uri) => {
  const root = uri.slice(0, -"/SKILL.md".length);
  return { uri, frontmatter: frontmatter(FILES[uri]), resources: Object.keys(FILES).filter((u) => u.startsWith(root + "/")).map(meta) };
});

export const SKILL_RESOURCES = Object.keys(FILES).map((uri) => {
  const fm = uri.endsWith("/SKILL.md") ? frontmatter(FILES[uri]) : {};
  return { uri, name: fm.name || uri.split("/").pop(), ...(fm.description ? { description: fm.description } : {}), mimeType: "text/markdown", size: enc.encode(FILES[uri]).length };
});

export const readSkillFile = (uri) => (uri in FILES ? { uri, mimeType: "text/markdown", text: FILES[uri] } : null);
