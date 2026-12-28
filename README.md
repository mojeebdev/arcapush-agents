# Arcapush Helper

Put a helper on your own site. It answers visitors from your [Arcapush](https://arcapush.com) listing. When it does not know, it says so and sends them to you.

> **Early build.** It is not on npm yet, and settings may change.

- **Works without AI.** It answers a set list: what your product does, the price, what is new, and questions you write yourself.
- **Your AI, your key.** Add your own AI company if you want it to understand any wording. The key stays on your server.
- **Nothing to clean up.** No tracking, no cookies, no saved chats. Arcapush never receives what your visitors type.
- **No outside packages.**

## Set it up in Next.js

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

## Any other site

Pass requests for `/api/helper` to `helper.GET(request)` and `helper.POST(request)`. They take a standard `Request` and return a `Response`. [`example/server.mjs`](example/server.mjs) does it with plain Node. Then add:

```html
<arcapush-helper endpoint="/api/helper"></arcapush-helper>
<script src="/api/helper?file=widget.js" defer></script>
```

## Add your own AI

Give it one function that calls your AI company and returns text:

```ts
ai: async ({ instructions, question, signal }) => {
  // Call your AI here, with the key from your server's secrets.
  return answerText;
},
limits: { aiPerDay: 200 },
```

The AI is asked only when the set list has no answer. A reply with a number, link or handle that is not in your listing or your own answers is thrown away, and the visitor is sent to you. This stops invented prices. It cannot catch every wrong sentence, so read a few answers before you launch.

Limits are counted in each server's memory. If you run several servers, also set a spending cap at your AI company.

## Settings

| Setting | What it does |
|---|---|
| `listing` | Your live listing: `product/…` or `agent/…` |
| `contact` | An email address or https link for questions it cannot answer |
| `name`, `color` | What visitors see |
| `answers` | Your own questions and answers. They win over the listing |
| `ai` | Optional. Your function that asks your AI |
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
