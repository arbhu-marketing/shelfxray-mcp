# ShelfXray MCP query logging: privacy and compliance note

Status: **code shipped but OFF.** Nothing is logged until `QUERY_LOG_ENABLED=1` is set on Vercel **and** the privacy policy and MCP listings are updated (checklist at the end). This is an engineering note, not legal advice; have it reviewed before switching on.

## What is stored (table `mcp_query_log`, Supabase project sxr-accounts)
| Field | Content |
|---|---|
| ts | server time of the call |
| install_id | 24-hex `HMAC-SHA256(INSTALL_ID_SECRET, ip + "|" + user-agent)` |
| tool, ok, error_type, latency_ms | tool name, success flag, fixed error label, ms |
| args, query_text | tool arguments as JSON after scrubbing (see below), capped at ~2 KB; plus the keyword/brand/category/platform/city values joined for text search |
| error_msg | first line of the error text, scrubbed, max 200 chars |
| client_name | `clientInfo.name` from `initialize` (e.g. "cursor-vscode"), stored on a separate `(initialize)` row because the stateless transport only sends it on initialize |

Never stored: IP address, user agent, request headers, tool responses.

## Install ID: the trade-off
The install id is derived from IP + user-agent with a **long-lived** secret (`INSTALL_ID_SECRET`), separate from the weekly-rotating salt used by the existing `/stats` counters. That makes a client **linkable over time**, which is what was asked for. It is a pseudonymous identifier (personal data under GDPR and likely under DPDP if it can be linked to a person), not anonymous data. Caveats: it is not a true install identity (a new IP or a new client version produces a new id), and rotating `INSTALL_ID_SECRET` severs all links to old rows.

## Scrubbing and caps
Before storing: emails become `[email]`, phone-like numbers with 10+ digits become `[phone]`, any other run of 9+ digits becomes `[number]`; strings cut to 300 chars, at most 20 keys/items, depth 3; if the JSON is still over 2 KB only a 500-char preview is kept. Scrubbing is pattern-based and best effort: free-text fields (`brand`, an LLM-typed keyword) can still contain a name or other personal text. Treat the table as potentially containing personal data.

## Retention and deletion
- Retention 90 days, enforced by a daily `pg_cron` job (02:00 IST) in the migration. If pg_cron cannot be enabled, run the DELETE in the migration monthly by hand.
- Deletion on request, by install id: `delete from public.mcp_query_log where install_id = '<24-hex id>';` The user must supply their id (we cannot derive it from them without their IP and user agent). Publish a contact address for requests and decide how an id is obtained (for example a tool or documented command that returns it). **This is a manual step and a gap for users who do not know their id.**
- Access: RLS on, no policies, anon/authenticated revoked. Only the Vercel function (service key) and the Bearer-protected `/queries` endpoints read it.

## Law checklist (summary)
- **India DPDP Act 2023:** give notice before or at collection (what is collected, why, how to withdraw/erase, grievance contact); use only for the stated purpose (product improvement and abuse/quality monitoring); keep for no longer than needed (90 days); a consent mechanism or another lawful ground has to be chosen. The MCP has no UI for notice, so the notice has to live in the MCP listing, server `instructions`, the shelfxray.in/mcp page and the privacy policy.
- **GDPR (EU users):** pseudonymous ID plus query content is personal data. Needs a lawful basis (legitimate interest with a balancing test, or consent), a privacy-policy section, data-subject rights (access, erasure, objection) via the install id, and the Supabase DPA / transfer terms (the project runs on AWS ap-south-1, which is outside the EU).
- **Disclosure update:** privacy policy, shelfxray.in/mcp page, README, and each MCP directory listing must say that queries (tool arguments), a pseudonymous install id, timestamps and latency are logged for 90 days.

## Conflicts with current claims (must be fixed before enabling)
- `lib/stats.js` and `lib/mcp.js` comments said "no ... tool arguments are stored/logged". That remains true for the Redis counters and the console logs, and the comments now say so, but it is **no longer true of the product** once the query log is on.
- Any public text saying "no arguments logged", "anonymous" or "no tracking" (shelfxray.in/mcp, the directory listings, the Glama/Smithery/etc. descriptions, `/stats` documentation about weekly rotation) becomes inaccurate when the query log is on. Those live outside this repo and were not edited. The `/stats` definitions still describe the weekly-rotating counters correctly.
- The `/stats` `recent_errors` / `failed_by_tool` store only time, tool and a fixed error label (no arguments), so they stay consistent with the old claim.

## Switch-on checklist (all need Gulshan's yes)
1. Update the privacy policy and public pages/listings as above; decide the lawful basis and the deletion contact.
2. Apply `db/migrations/0002_mcp_query_log.sql` to sxr-accounts (ref zfklfvpzgryspzxjofzd).
3. Set on Vercel project shelfxray-mcp: `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (service role / secret key, sensitive), `INSTALL_ID_SECRET` (random, 32+ chars, sensitive, never rotate casually), then `QUERY_LOG_ENABLED=1` last.
4. Redeploy, then check `GET /queries?limit=5` with the stats token.
