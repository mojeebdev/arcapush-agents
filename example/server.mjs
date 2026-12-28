// A small website with the helper on it. Run `npm run example`, then open http://localhost:3000.
// It uses a made-up listing. Set LISTING=product/your-listing to try a live one.
import http from "node:http";
import { createHelper } from "../dist/server.js";
import { ANSWERS, FACTS } from "../test/sample.mjs";

const helper = createHelper({
  listing: process.env.LISTING ?? "product/sample-build-d",
  name: "Dot",
  contact: "team@example.com",
  color: "#0f6b5c",
  answers: process.env.LISTING ? [] : ANSWERS,
  ...(process.env.LISTING ? {} : { fetch: async () => Response.json(FACTS) }),
});

export const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Sample build D</title>
<style>body{margin:0;background:#eef5f2;color:#14231f;font:18px/1.5 system-ui,sans-serif}main{max-width:720px;padding:12vh 24px}h1{font-size:clamp(40px,9vw,72px);line-height:1.02;letter-spacing:-.04em;margin:0 0 20px}</style></head>
<body><main><p><b>Sample build D</b></p><h1>Meetings end. The list stays.</h1><p>Paste your notes and see who promised what, and by when.</p></main>
<arcapush-helper endpoint="/api/helper"></arcapush-helper><script src="/api/helper?file=widget.js" defer></script></body></html>`;

const port = Number(process.env.PORT ?? 3000);
http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname !== "/api/helper") {
    // The strict policy proves the helper needs no inline script or style of its own.
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": `default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'sha256-${styleHash}'` });
    return res.end(PAGE);
  }
  const chunks = [];
  for await (const chunk of req) if (chunks.push(chunk) > 64) break;
  const request = new Request(url, { method: req.method, headers: req.headers, ...(req.method === "POST" ? { body: Buffer.concat(chunks) } : {}) });
  const response = req.method === "POST" ? await helper.POST(request) : await helper.GET(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, () => console.log(`Open http://localhost:${port}`));

const { createHash } = await import("node:crypto");
const styleHash = createHash("sha256").update(/<style>([^]*?)<\/style>/.exec(PAGE)[1]).digest("base64");
