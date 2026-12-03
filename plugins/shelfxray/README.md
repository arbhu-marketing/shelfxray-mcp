# ShelfXray quick-commerce shelf data

See how a brand or a category shows up on Blinkit, Zepto and Swiggy Instamart in Bengaluru and Delhi NCR, without opening three apps store by store. This plugin pairs the free ShelfXray connector with one skill, `quick-commerce-shelf-audit`, that turns its five read-only tools into a short audit a brand or category manager can act on.

## Install

In Claude Code:

```
/plugin install shelfxray --marketplace arbhu-marketing/shelfxray-mcp
```

On claude.ai or Claude Desktop without the plugin, add the connector alone: Settings, then Connectors, then Add custom connector, with the URL `https://mcp.shelfxray.in/mcp` and no authentication.

## Use it

Ask Claude things like:

- "How does Cetaphil show up on Blinkit in Delhi NCR?"
- "Who owns the sponsored slots for 'protein bar' on Zepto in Bengaluru?"
- "Is the coffee shelf too crowded for a new brand?"

Claude loads the skill, calls the ShelfXray tools, and answers with coverage and rank per platform and city, the brands above yours, shelf pressure, two or three next checks tied to the numbers, and the limits of the data.

## Read this first: the data is a cached snapshot

Shelf reads were taken between 23 July and 1 August 2026, and every answer states its read dates. Coverage is three categories (coffee, protein and energy bars, baby care), two cities, and the top 8 brands per search. Sponsored slots are placements owned, never rupees spent. The skill tells Claude not to estimate outside that coverage and not to describe trends from a single window.

## Data and privacy

The plugin contains only Markdown and JSON: one skill and a reference to the remote server `https://mcp.shelfxray.in/mcp` (Streamable HTTP, no sign-in, no API key, read-only). When Claude uses a tool, the server receives the tool name and its arguments, such as a brand name, keyword, platform or city, plus the request's IP address and user agent, which it uses for the rate limit and anonymous usage counts. It keeps only a rotating anonymous fingerprint, never the raw IP address or your tool arguments, asks for no personal data, and the plugin itself stores nothing. The server answers from the public Dark Store Index dataset, licensed CC BY 4.0 (https://darkstoreindex.com/data). Polite limit: 60 requests a minute per IP.

## Links

- Install page and tool list: https://shelfxray.in/mcp
- Official MCP Registry entry: `in.shelfxray/shelf-data`
- Privacy policy: https://shelfxray.in/privacy
- Publisher: Arbhu Enterprises Pvt. Ltd., Bengaluru (hello@shelfxray.in)

Plugin files are MIT licensed; the shelf data is CC BY 4.0.
