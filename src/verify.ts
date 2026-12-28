import { AGENT_API, fromBase64url, ISSUER, PASS_KEYS, PASS_TYPE, PROOF_TYPE, readJwt, sha256, signedBy, thumbprint } from "./keys.ts";

/**
 * For websites: is this request from an agent that Arcapush knows, with a person behind it? It says who the agent is,
 * never that it is safe. What it may do is your decision.
 */

export type VerifiedAgent = {
  id: string;
  handle: string;
  /** `owned`: a person claimed it. `trusted`: also 30 clean days, and an owner with a proven listing. */
  level: "owned" | "trusted";
  /** The owner's Arcapush username, when they have one. */
  owner: string | null;
};
export type Reason = "no_pass" | "bad_pass" | "expired" | "wrong_site" | "bad_proof" | "replayed" | "level_too_low" | "stopped" | "unavailable";
export type Verified = { ok: true; agent: VerifiedAgent } | { ok: false; reason: Reason; status: 401 | 403 | 503 };
export type VerifyOptions = {
  /** Your site's own address with nothing after it: `https://example.com`. Never take it from the request. */
  audience: string;
  minLevel?: "owned" | "trusted";
  /** Also ask Arcapush whether the agent is stopped right now. Without this, a stop can take five minutes to reach you. */
  checkStatus?: boolean;
  /**
   * Remembers used proofs. Answer true when `id` is new, and remember it for `seconds`. The built-in one is each server's
   * own memory: if you run several servers, give one they share.
   */
  remember?: (id: string, seconds: number) => boolean | Promise<boolean>;
  fetch?: typeof fetch;
};

const SKEW = 30;
const PROOF_SECONDS = 60;
const REMEMBER_SECONDS = PROOF_SECONDS + 2 * SKEW;
const refuse = (reason: Reason): Verified => ({ ok: false, reason, status: reason === "unavailable" ? 503 : reason === "level_too_low" || reason === "stopped" ? 403 : 401 });

// ---- Arcapush's public keys -------------------------------------------------------------------------------------------

const FRESH_MS = 5 * 60_000;
/** Used this long when Arcapush cannot be reached, so its bad day is not yours. */
const STALE_MS = 60 * 60_000;
const BETWEEN_MS = 15_000;
type Keys = { byId: Map<string, string>; readAt: number; askedAt: number; asking: Promise<void> | null };
const stores = new WeakMap<typeof fetch, Keys>();

async function readKeys(get: typeof fetch, keys: Keys): Promise<void> {
  keys.askedAt = Date.now();
  try {
    const answer = await get(PASS_KEYS, { redirect: "manual", signal: AbortSignal.timeout(5_000) });
    if (!answer.ok) return;
    const body = (await answer.json()) as { issuer?: unknown; keys?: unknown };
    if (body.issuer !== ISSUER || !Array.isArray(body.keys)) return;
    const byId = new Map<string, string>();
    for (const item of body.keys.slice(0, 10)) {
      const { kty, crv, x, kid } = Object(item) as Record<string, unknown>;
      if (kty === "OKP" && crv === "Ed25519" && typeof x === "string" && fromBase64url(x, 32) && typeof kid === "string") byId.set(kid, x);
    }
    if (byId.size) Object.assign(keys, { byId, readAt: Date.now() });
  } catch { /* Keep what we have. */ }
}

async function findKey(get: typeof fetch, kid: string): Promise<{ x: string | undefined; reached: boolean }> {
  let keys = stores.get(get);
  if (!keys) stores.set(get, (keys = { byId: new Map(), readAt: 0, askedAt: 0, asking: null }));
  const store = keys;
  const wanted = Date.now() - store.readAt > FRESH_MS || !store.byId.has(kid);
  // Made-up key ids must not turn your site into a stream of requests to ours.
  if (wanted && (store.asking || Date.now() - store.askedAt > BETWEEN_MS)) await (store.asking ??= readKeys(get, store).finally(() => { store.asking = null; }));
  const usable = Date.now() - store.readAt <= STALE_MS;
  return { x: usable ? store.byId.get(kid) : undefined, reached: usable };
}

// ---- Used proofs --------------------------------------------------------------------------------------------------------

const used = new Map<string, number>();
function rememberHere(id: string, seconds: number): boolean {
  const now = Date.now();
  if ((used.get(id) ?? 0) > now) return false;
  // Oldest first, so this stops at the first one still in use.
  for (const [old, until] of used) {
    if (until > now) break;
    used.delete(old);
  }
  // Full of live ones: refuse rather than forget one and let it be used twice.
  if (used.size >= 100_000) return false;
  used.delete(id);
  used.set(id, now + seconds * 1_000);
  return true;
}

// ---- The check -----------------------------------------------------------------------------------------------------------

export async function verifyAgent(request: Request, options: VerifyOptions): Promise<Verified> {
  const { audience, minLevel = "owned", checkStatus = false, remember = rememberHere, fetch: get = fetch } = options;
  // A wrong setting would refuse everyone, or accept too many. Say so at once.
  if (!URL.canParse(audience) || new URL(audience).origin !== audience || !audience.startsWith("https://")) throw new TypeError('audience must be your site\'s address with nothing after it, such as "https://example.com".');
  if (minLevel !== "owned" && minLevel !== "trusted") throw new TypeError('minLevel must be "owned" or "trusted".');

  const shown = /^DPoP ([A-Za-z0-9_.-]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const proofText = request.headers.get("dpop");
  if (!shown) return refuse("no_pass");
  if (!proofText) return refuse("bad_proof");

  // 1. The pass: written by Arcapush, for this site, for now.
  const pass = readJwt(shown);
  if (!pass) return refuse("bad_pass");
  const { header, claims } = pass;
  // One algorithm, and no header that could point at another key.
  if (header.alg !== "Ed25519" || header.typ !== PASS_TYPE || typeof header.kid !== "string" || Object.keys(header).length !== 3) return refuse("bad_pass");
  const { x: arcapushKey, reached } = await findKey(get, header.kid);
  if (!arcapushKey) return refuse(reached ? "bad_pass" : "unavailable");
  if (!(await signedBy(arcapushKey, pass.signature, pass.signed))) return refuse("bad_pass");
  const { iss, aud, sub, iat, exp, handle, level, owner, cnf } = claims;
  const jkt = (Object(cnf) as { jkt?: unknown }).jkt;
  if (iss !== ISSUER || typeof sub !== "string" || !/^agt_[0-9a-z]{26}$/.test(sub) || typeof handle !== "string" || typeof jkt !== "string" || typeof iat !== "number" || typeof exp !== "number") return refuse("bad_pass");
  if (level !== "owned" && level !== "trusted") return refuse("bad_pass");
  if (aud !== audience) return refuse("wrong_site");
  const now = Math.floor(Date.now() / 1_000);
  if (exp <= now - SKEW || iat > now + SKEW || exp - iat > 300) return refuse("expired");

  // 2. The proof (RFC 9449): the sender holds the agent's key, and made this for this very request.
  const proof = readJwt(proofText);
  if (!proof || proof.header.typ !== PROOF_TYPE || (proof.header.alg !== "Ed25519" && proof.header.alg !== "EdDSA") || Object.keys(proof.header).length !== 3) return refuse("bad_proof");
  const jwk = Object(proof.header.jwk) as Record<string, unknown>;
  if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.x !== "string" || "d" in jwk || (await thumbprint(jwk.x)) !== jkt) return refuse("bad_proof");
  if (!(await signedBy(jwk.x, proof.signature, proof.signed))) return refuse("bad_proof");
  const said = proof.claims;
  // Your address, not the request's: behind a proxy those differ, and a request can lie about its host.
  if (said.htm !== request.method || said.htu !== `${audience}${new URL(request.url).pathname}` || said.ath !== (await sha256(shown))) return refuse("bad_proof");
  if (typeof said.iat !== "number" || said.iat < now - PROOF_SECONDS - SKEW || said.iat > now + SKEW) return refuse("expired");
  if (typeof said.jti !== "string" || said.jti.length < 16 || said.jti.length > 128) return refuse("bad_proof");

  // 3. Your rules. The level comes before the memory, so refused agents cannot fill it.
  if (minLevel === "trusted" && level !== "trusted") return refuse("level_too_low");
  if (!(await remember(await sha256(`${jkt}.${said.jti}`), REMEMBER_SECONDS))) return refuse("replayed");
  if (checkStatus) {
    try {
      const answer = await get(`${AGENT_API}/status/${sub}`, { redirect: "manual", signal: AbortSignal.timeout(5_000) });
      if (answer.status === 404) return refuse("stopped");
      const latest = answer.ok ? ((await answer.json()) as { id?: unknown; active?: unknown; level?: unknown }) : null;
      if (!latest || latest.id !== sub) return refuse("unavailable");
      if (latest.active !== true) return refuse("stopped");
      if (minLevel === "trusted" && latest.level !== "trusted") return refuse("level_too_low");
    } catch {
      return refuse("unavailable");
    }
  }
  return { ok: true, agent: { id: sub, handle, level, owner: typeof owner === "string" ? owner : null } };
}
