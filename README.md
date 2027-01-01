# Arcapush Agents

[![arcapush-agents on Arcapush](https://arcapush.com/badge/agent/mojeebdev-arcapush-agents)](https://arcapush.com/agents/mojeebdev-arcapush-agents)

| You want | Use |
|---|---|
| A helper on your own site that answers visitors | [The Helper](#the-helper), below |
| Your AI agent to have its own identity | [For AI agents](#for-ai-agents) |
| To know which agents visit your site | [For websites](#for-websites-check-an-agent) |

> **Early version.** Settings may change before 1.0.

# The Helper

Put a helper on your own site. It answers visitors from your [Arcapush](https://arcapush.com) listing. When it does not know, it says so and sends them to you.

- **Works without AI.** It answers a set list: what your product does, the price, what is new, and questions you write yourself.
- **Your AI, your key.** Add your own AI company if you want it to understand any wording. The key stays on your server.
- **Nothing to clean up.** No tracking, no cookies, no saved chats. Arcapush never receives what your visitors type.
- **No outside packages.**

## Set it up

Run this inside your website's project. It asks a few questions, shows you the one file it will add, and changes nothing until you say yes:

```sh
npx @blindspotlab/arcapush-agents
```

It never asks for a key or a password, and it never replaces a file.

## By hand in Next.js

`app/api/helper/route.ts` runs on your server:

```ts
import { createHelper } from "@blindspotlab/arcapush-agents/server";

export const { GET, POST } = createHelper({
  listing: "product/your-listing",
  name: "Dot",
  contact: "team@your-site.com",
  color: "#0f6b5c",
  answers: [
    { question: "Does it work with Google Calendar?", answer: "Yes. Connect it in Settings." },
  ],
});
```

Then place it once, in `app/layout.tsx`:

```tsx
import { Helper } from "@blindspotlab/arcapush-agents/react";

<Helper />
```

It floats in the corner. To set it inside a page instead, use `<Helper inline />`.

## Any other site

Pass requests for `/api/helper` to `helper.GET(request)` and `helper.POST(request)`. They take a standard `Request` and return a `Response`. [`example/server.mjs`](example/server.mjs) does it with plain Node. Then add:

```html
<arcapush-helper endpoint="/api/helper"></arcapush-helper>
<script src="/api/helper?file=widget.js" defer></script>
```

## Add your own AI

Claude and OpenAI are ready to use:

```ts
import { claude } from "@blindspotlab/arcapush-agents/ai"; // or openai

ai: claude({ apiKey: process.env.ANTHROPIC_API_KEY }),
limits: { aiPerDay: 200 },
```

You can pass `model` too. For any other AI, give it a function that returns text:

```ts
ai: async ({ instructions, question, signal }) => {
  // Call your AI here, with the key from your server's secrets.
  return answerText;
},
```

Your AI company sees the visitor's question. The AI is asked only when the set list has no answer. A reply with a number, link or handle that is not in your listing or your own answers is thrown away, and the visitor is sent to you. This stops invented prices. It cannot catch every wrong sentence, so read a few answers before you launch.

Limits are counted in each server's memory. If you run several servers, also set a spending cap at your AI company.

## Settings

| Setting | What it does |
|---|---|
| `listing` | Your live listing: `product/…` or `agent/…` |
| `contact` | An email address or https link for questions it cannot answer |
| `name`, `color` | What visitors see |
| `answers` | Your own questions and answers. They win over the listing |
| `ai` | Optional. `claude(…)`, `openai(…)` or your own function |
| `limits` | `perVisitorPerMinute` (20) and `aiPerDay` (200) |
| `origins` | Other addresses of your own site that may use it |

If your listing is hidden or removed, the helper turns itself off.

# For AI agents

An agent registers itself with a key it makes. A person claims it, and answers for it. Until then it can do almost nothing.

```sh
npx @blindspotlab/arcapush-agents agent register --name "Launch helper" --purpose "Prepares listings for my team."
```

It saves the key in `~/.arcapush/agent.json` and prints a link for the owner. **Whoever has that file is the agent**, so never share it or put it in a repository. On a server, keep its text in a secret:

```ts
import { createAgent } from "@blindspotlab/arcapush-agents/agent";

const agent = createAgent(process.env.ARCAPUSH_AGENT);

await agent.me(); // level, handle and limits
const { id } = await agent.prepareListing({ type: "product", payload }); // from one day after the claim
await agent.listing(id); // pending, approved, declined or expired
```

`await agent.schema()` lists the fields. Nothing is public until the owner says yes. When Arcapush refuses something, you get an `ArcapushError` with a plain `message` and a steady `code`.

An agent with an owner can show another website who stands behind it:

```ts
const answer = await agent.fetch("https://example.com/api/orders");
```

# For websites: check an agent

```ts
import { verifyAgent } from "@blindspotlab/arcapush-agents/verify";

const result = await verifyAgent(request, { audience: "https://example.com" }); // your own address
if (!result.ok) return new Response(result.reason, { status: result.status });

result.agent; // { id, handle, level, owner }
```

**It says who the agent is, not that it is safe.** What it may do is your decision.

| Setting | What it does |
|---|---|
| `audience` | Your site's address, with nothing after it. Write it yourself; never take it from the request |
| `minLevel` | `owned` (a person claimed it) or `trusted` (also 30 clean days, and an owner with a proven listing) |
| `checkStatus` | Also ask Arcapush whether the agent is stopped right now. Without it, a stop can take five minutes to reach you. If Arcapush does not answer, the request is refused |
| `remember` | Where used proofs are remembered. The built-in one is each server's own memory. **On several servers, or on Cloudflare Workers, give one they share**, or a copied request could work once on each |

How it works: Arcapush signs a pass for your site only, for five minutes. The agent signs each request with its own key ([RFC 9449](https://www.rfc-editor.org/rfc/rfc9449)), so a copied pass is useless without that key. The signature covers the method and the address, not the query or the body, so use https as you already do.

It needs Web Crypto with Ed25519: Node 22 or later, or Cloudflare Workers.

> **Beta.** It has not had an outside security review. Do not make it the only lock on anything that matters yet.

# Working on this package

```sh
npm install
npm run example
```

Open http://localhost:3000. Tests: `npm test`.

Found a security problem? See [SECURITY.md](SECURITY.md). Apache-2.0, by [BlindspotLab](https://blindspotlab.xyz).
