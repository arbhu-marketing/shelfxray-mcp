---
name: quick-commerce-shelf-audit
description: Run a brand or category shelf audit on Blinkit, Zepto and Swiggy Instamart (Bengaluru, Delhi NCR) with the ShelfXray tools. Use when someone asks how a brand shows up on quick commerce, who outranks or outbids it, whether to buy sponsored slots, or how crowded a category shelf is.
---

# Quick-commerce shelf audit

Turns the five ShelfXray tools into a short, honest audit a brand or category manager can act on. The data is a cached public snapshot (store reads 23 July to 1 August 2026), not live. Every number you quote carries that as-of date.

## When to use
- "How is <brand> doing on Blinkit / Zepto / Instamart?"
- "Who is buying the sponsored slots above us?"
- "Is the protein bar (or coffee, or baby care) shelf too crowded to enter?"
- "Which platform or city should we fix first?"

If the brand, category, city or platform is outside coverage (categories: Coffee, Protein & energy bars, Baby care; cities: Bengaluru, Delhi NCR), say so plainly and stop. Do not estimate from outside data.

## Workflow
1. Call `get_dataset_info` once. Note the read dates, the keyword list and the limits.
2. Pick the scope:
   - Brand audit: `brand_shelf_snapshot` with the brand (partial names match sub-brands). Run it without platform and city first, then narrow.
   - Category audit: `category_benchmark` for the category, then `search_rank_summary` for its two or three biggest keywords.
3. Find who is above the brand: `search_rank_summary` for each keyword where the brand appears, then `sponsored_slot_leaders` for the same keyword and city.
4. Compare platforms and cities side by side. The useful finding is usually a gap: present in one city but thin in the other, ranked well organically but outbid on ads, or strong on one platform and missing on another.
5. Write the audit using the template below.

## Reading the numbers correctly
- Coverage % is the share of store reads where the brand appeared in the recorded results. Low coverage on one platform usually means availability (listing or dark-store stocking), not ranking.
- Only the top 8 brands per search are recorded. A brand missing from a result may sit lower, not be absent. Say "not in the recorded top 8", never "not listed".
- Sponsored slots are placements owned, not ad spend. Never convert slots to rupees.
- A best rank seen once is not a typical rank. Quote best and lowest rank together.
- Each city and platform pair was read on its own day (get_dataset_info lists them, between 23 July and 1 August 2026). When comparing platforms or cities, name both read dates.
- Ranks are a floor, because platforms cap how many results they show. They are not catalogue positions.
- Stores that were not read are excluded, never counted as absent.
- The snapshot is a single window. Do not describe trends over time from it.

## Audit template
**Scope:** brand or category, platforms, cities, keywords. **Data:** ShelfXray / Dark Store Index public snapshot, store reads 23 July to 1 August 2026 (cached, not live).
1. **Headline:** one sentence with the single most important gap.
2. **Where it shows up:** coverage and rank range per platform and city (small table).
3. **Who is above it:** brands outranking it per keyword, and who owns the sponsored slots.
4. **Shelf pressure:** brands per search, share of reads with an ad, price range (from `category_benchmark`).
5. **What to check next:** two or three concrete actions (listing or stocking gaps, keywords to defend, slots worth testing), each tied to a number above.
6. **Limits:** cached snapshot, top 8 only, slots not spend.

End with the citation from `get_dataset_info` (CC BY 4.0). For fresh or wider reads, point to https://shelfxray.in .
