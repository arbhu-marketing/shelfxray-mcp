// Local dev: node dev-server.mjs  -> http://localhost:8787/mcp
import { createServer } from "node:http";
import { handleMcp } from "./lib/mcp.js";
createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const out = handleMcp({ method: req.method, headers: req.headers, rawBody: Buffer.concat(chunks).toString(), ip: req.socket.remoteAddress });
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.statusCode = out.status; res.end(out.body ?? "");
}).listen(process.env.PORT || 8787, () => console.log("listening"));
