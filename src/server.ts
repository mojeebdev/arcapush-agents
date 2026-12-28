import { checked, instructions, type AskAI } from "./ai.ts";
import { findItem, setList, type Answer } from "./answers.ts";
import { factsReader, webLink } from "./facts.ts";
import { WIDGET_SOURCE } from "./widget-source.ts";

/**
 * The server half of the Arcapush Helper. It holds any AI key, reads the listing, and answers the piece on the page.
 * Works anywhere that speaks Request and Response: Next.js, Cloudflare Workers, Node 22, Bun and Deno.
 */

export type { Answer, AskAI };

export type HelperConfig = {
  /** Your live Arcapush listing, such as "product/sample-build-d". */
  listing: string;
  /** What visitors call it. */
  name?: string;
  /** Where a visitor goes when the helper does not know: an email address or an https link. */
  contact: string;
  /** Your colour, such as "#0f6b5c". */
  color?: string;
  /** Questions you answer yourself. They come before the listing's answers. */
  answers?: readonly Answer[];
  /** Your own AI, with your own key. Leave it out to answer from the set list only. */
  ai?: AskAI | undefined;
  limits?: { perVisitorPerMinute?: number; aiPerDay?: number };
  /** Other addresses of your own site that may use this helper. Its own address always may. */
  origins?: readonly string[];
  /** For tests. */
  arcapush?: string;
  fetch?: typeof fetch;
  now?: () => number;
};

const MAX_QUESTION = 300;
const MAX_BODY = 2000;
const DAY = 86_400_000;
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function contactLink(value: string): string {
  if (/^[^\s@<>"?&]+@[^\s@<>"?&]+\.[^\s@<>"?&]+$/.test(value)) return `mailto:${value}`;
  const link = webLink(value);
  if (!link) throw new Error("contact must be an email address or an https link.");
  return link;
}

/** Counts in this server's memory. With several servers each keeps its own count, so set a spending cap at your AI company too. */
function counter(limit: number, windowMs: number, now: () => number) {
  let seen = new Map<string, number>();
  let resets = 0;
  return (key: string): boolean => {
    if (now() >= resets) {
      seen = new Map();
      resets = now() + windowMs;
    }
    const count = (seen.get(key) ?? 0) + 1;
    // A flood of made-up visitors must not fill the memory.
    if (count > limit || (seen.size >= 10_000 && !seen.has(key))) return false;
    seen.set(key, count);
    return true;
  };
}

function limitOf(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 0) throw new Error(`limits.${name} must be a whole number.`);
  return value;
}

export function createHelper(config: HelperConfig): { GET(request: Request): Promise<Response>; POST(request: Request): Promise<Response> } {
  if (typeof document !== "undefined") throw new Error("createHelper belongs on your server. In a page it would show your keys to everyone.");
  const now = config.now ?? Date.now;
  const name = (config.name ?? "Helper").trim().slice(0, 40);
  const color = config.color ?? "#14231f";
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error('color must look like "#0f6b5c".');
  const contact = contactLink(config.contact);
  const own = (config.answers ?? []).map((entry) => {
    if (!entry.question?.trim() || !entry.answer?.trim()) throw new Error("Each of your answers needs a question and an answer.");
    return { question: entry.question.trim().slice(0, 120), answer: entry.answer.trim().slice(0, 1500) };
  });
  const origins = new Set((config.origins ?? []).map((origin) => new URL(origin).origin));
  const facts = factsReader(config.listing, (config.arcapush ?? "https://arcapush.com").replace(/\/$/, ""), config.fetch ?? fetch, now);
  const visitor = counter(limitOf(config.limits?.perVisitorPerMinute, 20, "perVisitorPerMinute"), 60_000, now);
  const aiToday = counter(limitOf(config.limits?.aiPerDay, 200, "aiPerDay"), DAY, now);

  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: HEADERS });
  const load = async () => {
    try {
      const current = await facts();
      return current ? { current, items: setList(current, own) } : null;
    } catch (error) {
      console.error("[arcapush-helper] could not read the listing:", error instanceof Error ? error.message : "unknown error");
      return null;
    }
  };

  /** Only a page of the builder's own site. A browser always sends Origin with a POST and no page can change it. */
  const allowed = (request: Request): boolean => {
    const origin = request.headers.get("origin");
    if (!origin || origin === "null") return false;
    if (origins.has(origin)) return true;
    const hosts = [request.headers.get("host"), request.headers.get("x-forwarded-host")?.split(",")[0]?.trim(), new URL(request.url).host];
    try {
      return hosts.includes(new URL(origin).host);
    } catch {
      return false;
    }
  };

  return {
    async GET(request) {
      if (new URL(request.url).searchParams.get("file") === "widget.js") {
        return new Response(WIDGET_SOURCE, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff" } });
      }
      const loaded = await load();
      // Not live, or never read: the page shows nothing instead of a broken helper.
      if (!loaded) return json({ on: false });
      return json({ on: true, ai: Boolean(config.ai), name, color, product: loaded.current.name, contact, listingUrl: loaded.current.listingUrl, questions: loaded.items.slice(0, 6).map(({ id, question }) => ({ id, question })) });
    },

    async POST(request) {
      if (!allowed(request)) return json({ error: "This helper only answers its own website." }, 403);
      if (!request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "Send JSON." }, 415);
      const who = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
      if (!visitor(who)) return json({ error: "Too many questions at once. Try again in a minute." }, 429);

      const raw = await request.text();
      let body: { id?: unknown; question?: unknown };
      try {
        if (raw.length > MAX_BODY) throw new Error();
        body = JSON.parse(raw) ?? {};
      } catch {
        return json({ error: "That question could not be read." }, 400);
      }
      const question = typeof body.question === "string" ? body.question.trim() : "";
      if (typeof body.id !== "string" && (!question || question.length > MAX_QUESTION)) return json({ error: `Ask in ${MAX_QUESTION} characters or fewer.` }, 400);

      const loaded = await load();
      if (!loaded) return json({ error: "The helper is off right now." }, 503);
      const { current, items } = loaded;
      const item = typeof body.id === "string" ? items.find((entry) => entry.id === body.id) : findItem(question, items);
      if (item) return json({ answer: item.answer, from: item.from });

      if (config.ai && question && aiToday("all")) {
        try {
          const reply = await config.ai({ instructions: instructions(current, items), question, signal: AbortSignal.timeout(20_000) });
          const answer = checked(reply, current, items);
          if (answer) return json({ answer, from: "ai" });
        } catch (error) {
          // The message only: a full error from an AI library can hold the request, and with it the key.
          console.error("[arcapush-helper] the AI did not answer:", error instanceof Error ? error.name : "unknown error");
        }
      }
      return json({ answer: null, from: "unknown" });
    },
  };
}
