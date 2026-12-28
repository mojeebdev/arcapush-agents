import type { AskAI } from "./ai.ts";

/** Ready-made callers for two AI companies. Each talks straight to that company with your key, and to nobody else. */

type Options = { apiKey: string | undefined; model?: string; fetch?: typeof fetch };
type Json = Record<string, unknown>;

async function send(get: typeof fetch, url: string, headers: Record<string, string>, body: Json, signal: AbortSignal): Promise<Json> {
  const response = await get(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), redirect: "error", signal });
  // The status only: an error body can repeat the request.
  if (!response.ok) throw new Error(`AI answered ${response.status}`);
  return (await response.json()) as Json;
}

function key(value: string | undefined, name: string): string | null {
  const found = value?.trim();
  if (found) return found;
  // Not an error: a build machine without the key must still build, and the set list still answers.
  console.warn(`[arcapush-helper] ${name} is not set, so the helper answers from its set list only.`);
  return null;
}

const texts = (blocks: unknown, type: string): string =>
  (Array.isArray(blocks) ? (blocks as Json[]) : []).filter((block) => block?.type === type && typeof block.text === "string").map((block) => block.text as string).join("");

/** Claude, by Anthropic. */
export function claude({ apiKey, model = "claude-haiku-5-5", fetch: get = fetch }: Options): AskAI | undefined {
  const secret = key(apiKey, "The Claude key");
  if (!secret) return undefined;
  return async ({ instructions, question, signal }) => {
    const reply = await send(get, "https://api.anthropic.com/v1/messages", { "x-api-key": secret, "anthropic-version": "2023-06-01" }, { model, max_tokens: 2000, system: instructions, messages: [{ role: "user", content: question }] }, signal);
    // Cut short or refused is not an answer.
    return reply.stop_reason === "end_turn" ? texts(reply.content, "text") : "";
  };
}

/** GPT, by OpenAI. `store: false` asks OpenAI not to keep the visitor's question for later use through its API. */
export function openai({ apiKey, model = "gpt-6-luna", fetch: get = fetch }: Options): AskAI | undefined {
  const secret = key(apiKey, "The OpenAI key");
  if (!secret) return undefined;
  return async ({ instructions, question, signal }) => {
    const reply = await send(get, "https://api.openai.com/v1/responses", { Authorization: `Bearer ${secret}` }, { model, instructions, input: question, max_output_tokens: 4000, store: false }, signal);
    if (reply.status !== "completed") return "";
    return (Array.isArray(reply.output) ? (reply.output as Json[]) : []).filter((item) => item?.type === "message").map((item) => texts(item.content, "output_text")).join("");
  };
}
