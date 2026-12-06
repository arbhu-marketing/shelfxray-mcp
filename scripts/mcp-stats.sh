#!/usr/bin/env bash
# Daily scorecard read for the ShelfXray MCP.
# Token lives at /home/box/secure/shelfxray-mcp-stats-token (never commit it).
# Usage: scripts/mcp-stats.sh [days]      (add --json for the raw payload)
set -euo pipefail
TOKEN_FILE="${MCP_STATS_TOKEN_FILE:-/home/box/secure/shelfxray-mcp-stats-token}"
DAYS="${1:-14}"
RAW="$(curl -sf -H "Authorization: Bearer $(cat "$TOKEN_FILE")" "https://mcp.shelfxray.in/stats?days=${DAYS}")"
if [ "${2:-}" = "--json" ]; then echo "$RAW"; exit 0; fi
echo "$RAW" | python3 -c '
import sys, json
s = json.load(sys.stdin); y = s["yesterday"]; t = s["today_so_far"]
print("ShelfXray MCP %s (IST): confirmed installs %d | 7-day active installs %d | successful calls %d | initialized %d | failed %d" % (y["day"], y["confirmed_installs"], y["active_7d"], y["successful_calls"], y["installs_initialized"], y["failed_calls"]))
print("Today so far %s: confirmed %d, calls %d. Successful calls, last 7 full days: %d" % (t["day"], t["confirmed_installs"], t["successful_calls"], s["last_7_days_total_calls"]))
print("Calls by tool yesterday: " + json.dumps(y["calls_by_tool"]))'
