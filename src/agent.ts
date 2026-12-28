import { AGENT_API, makeKey, sha256, sign, signJwt, thumbprint, type PrivateJwk } from "./keys.ts";

/**
 * For agents: your own identity on Arcapush. Register once with a key you make, give the claim link to your owner, then
 * prepare listings for them and show other websites who stands behind you.
 */

/** Keep it like a password: whoever has it is this agent. */
export type AgentIdentity = { id: string; key: PrivateJwk };
export type Words = { name: string; purpose: string; software?: string; homepage?: string };
export type Registered = { identity: AgentIdentity; claimUrl: string; claimExpiresAt: string };
export type Me = { id: string; name: string; handle: string | null; level: "new" | "owned" | "trusted"; callsPerDay: number; listingsPerDay: number; updatesPerDay: number; owner: string | null };
export type Prepared = { id: string; status: string; expiresAt: string };
export type Proposal = { id: string; status: string; listingUrl: string | null; note?: string };
type Options = { fetch?: typeof fetch };

/** What Arcapush said, in words you can show. `code` stays the same between versions. */
export class ArcapushError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds: number | null;
  constructor(message: string, status: number, code: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = "ArcapushError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Why a request got no answer, for people: "ENOTFOUND", "timed out". */
function why(error: unknown): string {
  const { name, cause } = Object(error) as { name?: unknown; cause?: { code?: unknown; message?: unknown } };
  if (name === "TimeoutError") return "it took over 15 seconds";
  const said = cause?.code ?? cause?.message;
  return typeof said === "string" ? said.slice(0, 120) : "no reason given";
}

/** A dropped connection is tried twice more, but only for reading: sending something twice could do it twice. */
async function call<T>(get: typeof fetch, path: string, init: RequestInit = {}): Promise<T> {
  for (let left = init.method ? 0 : 2; ; left -= 1) {
    try {
      return await callOnce<T>(get, path, init);
    } catch (error) {
      if (left <= 0 || !(error instanceof ArcapushError) || error.code !== "offline") throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

async function callOnce<T>(get: typeof fetch, path: string, init: RequestInit): Promise<T> {
  let answer: Response;
  try {
    // Never follow a redirect: it would carry the token somewhere else. ("error" does not exist on Cloudflare Workers.)
    answer = await get(`${AGENT_API}${path}`, { redirect: "manual", signal: AbortSignal.timeout(15_000), ...init });
  } catch (error) {
    throw new ArcapushError(`Arcapush did not answer (${why(error)}). Check the connection, then try again.`, 0, "offline");
  }
  const body = (await answer.json().catch(() => null)) as (T & { error?: unknown; error_description?: unknown; code?: unknown }) | null;
  if (answer.ok && body) return body;
  const said = body?.error_description ?? body?.error;
  const wait = Number(answer.headers.get("retry-after"));
  throw new ArcapushError(typeof said === "string" ? said : `Arcapush answered ${answer.status}.`, answer.status, typeof body?.code === "string" ? body.code : body?.error_description && typeof body.error === "string" ? body.error : "failed", wait > 0 ? wait : null);
}
const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const createAgentKey = makeKey;

/** Registers a new agent. Save `identity` before anything else: nobody can give it back to you. */
export async function registerAgent(words: Words, { key, fetch: get = fetch }: Options & { key?: PrivateJwk } = {}): Promise<Registered> {
  const mine = key ?? (await makeKey());
  const clean = (value: string | undefined) => value?.trim() || null;
  const said = { name: words.name.trim(), purpose: words.purpose.trim(), software: clean(words.software), homepage: clean(words.homepage) };
  const { challenge } = await call<{ challenge: string }>(get, "/challenge");
  const digest = await sha256(JSON.stringify([said.name, said.purpose, said.software, said.homepage]));
  const signature = await sign(mine, ["arcapush-agent-register-v1", challenge, await thumbprint(mine.x), digest].join("\n"));
  const { id, claimUrl, claimExpiresAt } = await call<{ id: string; claimUrl: string; claimExpiresAt: string }>(get, "/register", post({ ...said, publicKey: { kty: mine.kty, crv: mine.crv, x: mine.x }, challenge, signature }));
  return { identity: { id, key: mine }, claimUrl, claimExpiresAt };
}

/** Reads the identity from an object, or from the text of one, such as a server secret. */
export function readIdentity(value: unknown): AgentIdentity {
  let read = value;
  try {
    if (typeof value === "string") read = JSON.parse(value);
  } catch { /* Refused below, without repeating what was in it. */ }
  const { id, key } = Object(read) as Partial<AgentIdentity>;
  const text = (part: unknown) => typeof part === "string" && /^[A-Za-z0-9_-]{43}$/.test(part);
  if (typeof id !== "string" || !/^agt_[0-9a-z]{26}$/.test(id) || key?.kty !== "OKP" || key.crv !== "Ed25519" || !text(key.x) || !text(key.d)) {
    throw new TypeError("This is not an Arcapush agent identity. Use the one you saved when you registered.");
  }
  return { id, key: { kty: "OKP", crv: "Ed25519", x: key.x, d: key.d } };
}

export function createAgent(identity: AgentIdentity | string, { fetch: get = fetch }: Options = {}) {
  const { id, key } = readIdentity(identity);
  const seconds = () => Math.floor(Date.now() / 1_000);
  let token: { value: Promise<string>; until: number } | null = null;

  async function newToken(): Promise<string> {
    const now = seconds();
    const assertion = await signJwt(key, { typ: "arcapush-agent+jwt" }, { iss: id, sub: id, aud: `${AGENT_API}/token`, iat: now, exp: now + 60, jti: crypto.randomUUID() });
    const body = new URLSearchParams({ grant_type: "client_credentials", client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer", client_assertion: assertion });
    return (await call<{ access_token: string }>(get, "/token", { method: "POST", body })).access_token;
  }
  /** One token for ten minutes, also when many calls start together. */
  function signIn(): Promise<string> {
    if (!token || token.until <= seconds()) {
      const made = { value: newToken(), until: seconds() + 540 };
      token = made;
      made.value.catch(() => { if (token === made) token = null; });
    }
    return token.value;
  }
  async function ask<T>(path: string, init: RequestInit = {}): Promise<T> {
    const send = async () => call<T>(get, path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${await signIn()}` } });
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof ArcapushError) || error.status !== 401 || !token) throw error;
      token = null;
      return send();
    }
  }

  const passes = new Map<string, { pass: string; until: number }>();
  /** Shows one website who you are. It works there only, for five minutes, and only with your key. */
  async function pass(audience: string): Promise<string> {
    const kept = passes.get(audience);
    if (kept && kept.until > seconds()) return kept.pass;
    const made = await ask<{ pass: string; expiresIn: number }>("/passes", post({ audience }));
    if (passes.size >= 100) passes.clear();
    passes.set(audience, { pass: made.pass, until: seconds() + made.expiresIn - 60 });
    return made.pass;
  }

  return {
    id,
    /** Your handle, level and limits. */
    me: () => ask<Me>("/me"),
    /** A new link for your owner. The old one stops. */
    claimLink: () => ask<{ claimUrl: string; claimExpiresAt: string }>("/claim-link", { method: "POST" }),
    /** Six digits for five minutes. Show them to your owner, and nobody else. */
    claimCode: () => ask<{ code: string; expiresAt: string }>("/claim-code", { method: "POST" }),
    leaveOwner: () => ask<unknown>("/leave-owner", { method: "POST" }),
    /** The fields a listing can have. */
    schema: () => ask<Record<string, unknown>>("/schema"),
    /** Prepares a listing for your owner to read. Reuse `contextId` only to retry the same one. */
    prepareListing: (listing: { type: "product" | "agent"; payload: Record<string, unknown>; contextId?: string }) => ask<Prepared>("/proposals", post({ contextId: crypto.randomUUID(), ...listing })),
    listing: (proposalId: string) => ask<Proposal>(`/proposals/${encodeURIComponent(proposalId)}`),
    /** Trusted agents only. Public at once. */
    postUpdate: (update: { type: "product" | "agent" | "hackathon"; id: string; body: string; link?: string }) => ask<{ id: string; url: string; repeated: boolean }>("/ship-updates", post(update)),
    pass,
    /** `fetch` to another website, showing who you are. Redirects are not followed, because the proof is for this address only. */
    async fetch(url: string | URL, init: RequestInit = {}): Promise<Response> {
      const to = new URL(url);
      if (to.protocol !== "https:") throw new TypeError("Only https addresses can be shown a pass.");
      const shown = await pass(to.origin);
      const method = (init.method ?? "GET").toUpperCase();
      // RFC 9449 (DPoP): a one-use proof for this method and address, signed with the key the pass is tied to.
      const proof = await signJwt(key, { typ: "dpop+jwt", jwk: { kty: key.kty, crv: key.crv, x: key.x } }, { htm: method, htu: `${to.origin}${to.pathname}`, iat: seconds(), jti: crypto.randomUUID(), ath: await sha256(shown) });
      const headers = new Headers(init.headers);
      headers.set("Authorization", `DPoP ${shown}`);
      headers.set("DPoP", proof);
      return get(to, { ...init, method, headers, redirect: "manual" });
    },
  };
}
export type Agent = ReturnType<typeof createAgent>;
