// End-to-end check with the official MCP SDK client over Streamable HTTP.
//   cd test && npm i && MCP_URL=https://mcp.shelfxray.in/mcp node smoke.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const url = process.env.MCP_URL || "http://localhost:8787/mcp";
const client = new Client({ name: "smoke", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: process.env.COUNT ? {} : { "x-shelfxray-test": "1" } } }));
console.log("server:", JSON.stringify(client.getServerVersion()), "protocol ok");
const { tools } = await client.listTools();
console.log("tools:", tools.map((t) => t.name).join(", "));
let fails = 0;
const check = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } };
check(tools.length >= 3 && tools.length <= 5, "3-5 tools");
for (const t of tools) check(t.annotations?.readOnlyHint === true && t.title, `annotations ${t.name}`);

const calls = [
  ["get_dataset_info", {}],
  ["brand_shelf_snapshot", { brand: "Cetaphil", platform: "Blinkit", city: "Delhi" }],
  ["brand_shelf_snapshot", { brand: "Nescafe" }],
  ["category_benchmark", { category: "Coffee" }],
  ["search_rank_summary", { keyword: "protein bar", platform: "Zepto", city: "Bengaluru" }],
  ["sponsored_slot_leaders", { category: "Baby care", city: "Bengaluru", limit: 3 }],
  ["brand_shelf_snapshot", { brand: "Nonexistent Brand XYZ" }],
  ["search_rank_summary", { keyword: "pizza" }],
];
for (const [name, args] of calls) {
  const r = await client.callTool({ name, arguments: args });
  const first = r.content[0].text.split("\n")[0];
  console.log(`\n[${name} ${JSON.stringify(args)}] isError=${!!r.isError}\n  ${first}`);
  check(/Data as of 2026-0[78]-\d\d|data as of/i.test(r.content[0].text), `${name} states as-of date`);
  check(/^2026-0[78]-\d\d$/.test(r.structuredContent?.data_as_of), `${name} structured as-of`);
  check(!/effilo|sacred|irida|forest essentials|blue tea|homemond/i.test(JSON.stringify(r)), `${name} no client data`);
}
await client.close();
console.log(fails ? `\n${fails} FAILURE(S)` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
