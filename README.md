# Arcapush Helper

Put a helper on your own site. It answers visitors from your [Arcapush](https://arcapush.com) listing. When it does not know, it says so and sends them to you.

> **Early build.** It is not on npm yet, and settings may change.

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

## Try it here

```sh
npm install
npm run example
```

Open http://localhost:3000. Tests: `npm test`.

Found a security problem? See [SECURITY.md](SECURITY.md). Apache-2.0, by [BlindspotLab](https://blindspotlab.xyz).
