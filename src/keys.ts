/** Signing pieces shared by the agent's side and the checking side. All of it is Web Crypto: nothing is invented here. */

export type PublicJwk = { kty: "OKP"; crv: "Ed25519"; x: string };
export type PrivateJwk = PublicJwk & { d: string };
type Json = Record<string, unknown>;

export const AGENT_API = "https://arcapush.com/api/v1/agents";
export const PASS_KEYS = "https://arcapush.com/.well-known/arcapush-agents.json";
export const ISSUER = "https://arcapush.com";
export const PASS_TYPE = "arcapush-agent-pass+jwt";
export const PROOF_TYPE = "dpop+jwt";

const utf8 = new TextEncoder();

export function toBase64url(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Only text written exactly one way: no padding, no stray bits. */
export function fromBase64url(value: unknown, bytes?: number): Uint8Array<ArrayBuffer> | null {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) return null;
  const raw = Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (letter) => letter.charCodeAt(0));
  return toBase64url(raw) === value && (bytes === undefined || raw.length === bytes) ? raw : null;
}

export async function sha256(text: string): Promise<string> {
  return toBase64url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(text))));
}

/** RFC 7638: the key's required members in this exact order. */
export const thumbprint = (x: string): Promise<string> => sha256(`{"crv":"Ed25519","kty":"OKP","x":"${x}"}`);

export async function makeKey(): Promise<PrivateJwk> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const { x, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  if (!x || !d) throw new Error("This computer could not make an Ed25519 key.");
  return { kty: "OKP", crv: "Ed25519", x, d };
}

export async function sign(key: PrivateJwk, text: string): Promise<string> {
  const { kty, crv, x, d } = key;
  const ready = await crypto.subtle.importKey("jwk", { kty, crv, x, d }, { name: "Ed25519" }, false, ["sign"]);
  return toBase64url(new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, ready, utf8.encode(text))));
}

export async function signedBy(x: string, signature: string, text: string): Promise<boolean> {
  const [key, raw] = [fromBase64url(x, 32), fromBase64url(signature, 64)];
  if (!key || !raw) return false;
  try {
    return await crypto.subtle.verify({ name: "Ed25519" }, await crypto.subtle.importKey("raw", key, { name: "Ed25519" }, false, ["verify"]), raw, utf8.encode(text));
  } catch {
    return false;
  }
}

export async function signJwt(key: PrivateJwk, header: Json, claims: Json): Promise<string> {
  const part = (value: Json) => toBase64url(utf8.encode(JSON.stringify(value)));
  const text = `${part({ alg: "Ed25519", ...header })}.${part(claims)}`;
  return `${text}.${await sign(key, text)}`;
}

export type ReadJwt = { header: Json; claims: Json; signed: string; signature: string };

/** Takes a JWT apart. Says nothing about whether it is genuine. */
export function readJwt(value: string): ReadJwt | null {
  if (value.length > 4_096) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const read = (part: string | undefined): Json | null => {
    const raw = fromBase64url(part);
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Json) : null;
    } catch {
      return null;
    }
  };
  const [header, claims] = [read(parts[0]), read(parts[1])];
  return header && claims ? { header, claims, signed: `${parts[0]}.${parts[1]}`, signature: parts[2]! } : null;
}
