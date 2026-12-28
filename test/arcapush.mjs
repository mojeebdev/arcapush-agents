// A small stand-in for Arcapush: real keys and signatures, no network. It checks what it is sent, as the real one does.
import crypto from "node:crypto";

export const PASS = "arcapush-agent-pass+jwt";
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const read = (part) => JSON.parse(Buffer.from(part, "base64url").toString());
export const print = (x) => crypto.createHash("sha256").update(`{"crv":"Ed25519","kty":"OKP","x":"${x}"}`).digest("base64url");
const publicKey = (x) => crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
export function newKey() {
  const { x, d } = crypto.generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  return { kty: "OKP", crv: "Ed25519", x, d };
}
export function jwt(key, header, claims) {
  const text = `${b64(header)}.${b64(claims)}`;
  return `${text}.${crypto.sign(null, Buffer.from(text), crypto.createPrivateKey({ key, format: "jwk" })).toString("base64url")}`;
}

export function fakeArcapush() {
  const key = newKey();
  const agents = new Map();
  const state = { key, agents, calls: [], down: false, active: true, level: "owned", tokens: 0, keys: () => ({ issuer: "https://arcapush.com", keys: [{ kty: "OKP", crv: "Ed25519", x: key.x, kid: print(key.x), alg: "Ed25519", use: "sig" }] }) };
  state.pass = (agentKey, id, audience, { header = {}, signWith = key, ...change } = {}) => {
    const now = Math.floor(Date.now() / 1000);
    return jwt(signWith, { alg: "Ed25519", typ: PASS, kid: print(key.x), ...header }, { iss: "https://arcapush.com", sub: id, aud: audience, iat: now, exp: now + 300, jti: crypto.randomUUID(), handle: "launch-helper", level: state.level, owner: "ada", cnf: { jkt: print(agentKey.x) }, ...change });
  };
  state.fetch = async (url, init = {}) => {
    const at = String(url);
    state.calls.push(at);
    if (state.down) throw new TypeError("fetch failed");
    const answer = (body, status = 200, headers = {}) => Response.json(body, { status, headers });
    if (at === "https://arcapush.com/.well-known/arcapush-agents.json") return answer(state.keys());
    const route = at.replace("https://arcapush.com/api/v1/agents", "");
    if (route.startsWith("/status/")) return agents.has(route.slice(8)) ? answer({ id: route.slice(8), active: state.active, level: state.level }) : answer({ error: "There is no such agent.", code: "not_found" }, 404);
    if (route === "/challenge") return answer({ challenge: "sample-challenge" });
    if (route === "/register") {
      const { name, purpose, software, homepage, publicKey: { x, ...rest }, challenge, signature } = JSON.parse(init.body);
      const digest = crypto.createHash("sha256").update(JSON.stringify([name, purpose, software, homepage])).digest("base64url");
      const said = ["arcapush-agent-register-v1", challenge, print(x), digest].join("\n");
      if ("d" in rest || !crypto.verify(null, Buffer.from(said), publicKey(x), Buffer.from(signature, "base64url"))) return answer({ error: "The signature is wrong.", code: "challenge_invalid" }, 400);
      const id = `agt_${crypto.randomBytes(13).toString("hex")}`;
      agents.set(id, x);
      return answer({ id, level: "new", claimUrl: "https://arcapush.com/claim-agent#acl_sample", claimExpiresAt: "2030-01-01T00:00:00.000Z" }, 201);
    }
    if (route === "/token") {
      const [head, claims, signature] = init.body.get("client_assertion").split(".");
      const { iss, sub, aud, iat, exp } = read(claims);
      if (iss !== sub || aud !== "https://arcapush.com/api/v1/agents/token" || exp - iat > 60 || read(head).typ !== "arcapush-agent+jwt" || !crypto.verify(null, Buffer.from(`${head}.${claims}`), publicKey(agents.get(iss)), Buffer.from(signature, "base64url"))) return answer({ error: "invalid_client", error_description: "Not signed by this agent." }, 401);
      state.tokens += 1;
      state.token = { value: `token-${state.tokens}`, id: iss };
      return answer({ access_token: state.token.value, expires_in: 600 });
    }
    if (new Headers(init.headers).get("authorization") !== `Bearer ${state.token?.value}`) return answer({ error: "This token has ended.", code: "token_invalid" }, 401);
    const { id } = state.token;
    if (route === "/me") return answer({ id, name: "Launch helper", handle: null, level: "new", callsPerDay: 100, listingsPerDay: 0, updatesPerDay: 0, owner: null });
    if (route === "/claim-code") return answer({ code: "123456", expiresAt: "2030-01-01T00:00:00.000Z" });
    if (route === "/passes") return answer({ pass: state.pass({ x: agents.get(id) }, id, JSON.parse(init.body).audience), expiresIn: 300 });
    if (route === "/proposals") return answer({ id: "sample", status: "pending", expiresAt: "2030-01-01T00:00:00.000Z", got: JSON.parse(init.body) });
    return answer({ error: "Try later.", code: "daily_limit" }, 429, { "retry-after": "60" });
  };
  return state;
}
