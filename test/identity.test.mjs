import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAgent, readIdentity, registerAgent } from "../dist/agent.js";
import { runAgentCommand } from "../dist/identity.js";
import { verifyAgent } from "../dist/verify.js";
import { fakeArcapush, jwt, newKey, print } from "./arcapush.mjs";

const SITE = "https://example.com";
const words = { name: " Launch helper ", purpose: "Prepares listings for my team." };
async function known() {
  const arcapush = fakeArcapush();
  const { identity } = await registerAgent(words, { fetch: arcapush.fetch });
  return { arcapush, identity };
}
/** Sends one real request from an agent to a site, and hands back what the site received. */
async function received(arcapush, identity, url = `${SITE}/api/orders?page=2`, init = {}) {
  let got;
  const agent = createAgent(identity, { fetch: async (to, options) => (String(to).startsWith("https://arcapush.com") ? arcapush.fetch(to, options) : ((got = new Request(to, options)), new Response("ok"))) });
  await agent.fetch(url, init);
  return got;
}
const check = (request, arcapush, options = {}) => verifyAgent(request, { audience: SITE, fetch: arcapush.fetch, ...options });
const reason = async (work) => { const result = await work; assert.equal(result.ok, false); return result.reason; };

test("an agent registers, signs in once for many calls, and gets a new token when the old one ends", async () => {
  const { arcapush, identity } = await known();
  assert.deepEqual(readIdentity(JSON.stringify(identity)), identity, "it can be kept as text in a server secret");
  const agent = createAgent(JSON.stringify(identity), { fetch: arcapush.fetch });
  await Promise.all([agent.me(), agent.me(), agent.me()]);
  assert.equal(arcapush.tokens, 1);
  arcapush.token = null;
  assert.equal((await agent.me()).level, "new");
  assert.equal(arcapush.tokens, 2);
  await assert.rejects(agent.claimLink(), { code: "daily_limit", status: 429, retryAfterSeconds: 60, message: "Try later." });
  const { got } = await agent.prepareListing({ type: "product", payload: { name: "Sample" } });
  assert.match(got.contextId, /^[0-9a-f-]{36}$/);
  arcapush.down = true;
  await assert.rejects(agent.me(), { code: "offline" });
});

test("a dropped connection is tried again for reading, never for sending, and the reason is told", async () => {
  const { arcapush, identity } = await known();
  let drops = 0;
  const shaky = async (url, init) => {
    if (drops-- > 0) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ETIMEDOUT" } });
    return arcapush.fetch(url, init);
  };
  const agent = createAgent(identity, { fetch: shaky });
  await agent.me();
  drops = 2;
  assert.equal((await agent.me()).level, "new");
  drops = 3;
  await assert.rejects(agent.me(), { code: "offline", message: /ETIMEDOUT/ });
  arcapush.calls.length = 0;
  drops = 1;
  await assert.rejects(agent.claimCode(), { code: "offline" });
  assert.equal(arcapush.calls.length, 0);
  drops = 2;
  assert.ok((await registerAgent(words, { fetch: shaky })).claimUrl, "registering starts with reading a challenge");
});

test("a broken identity is refused without repeating it", () => {
  for (const bad of ["", "{", "{}", JSON.stringify({ id: "agt_x", key: newKey() }), JSON.stringify({ id: `agt_${"a".repeat(26)}`, key: { ...newKey(), d: "secret-part" } })]) {
    assert.throws(() => readIdentity(bad), (error) => error instanceof TypeError && !error.message.includes("secret-part"));
  }
});

test("a site accepts a real agent once, and knows who is behind it", async () => {
  const { arcapush, identity } = await known();
  const request = await received(arcapush, identity, undefined, { method: "post", body: "{}" });
  assert.deepEqual(await check(request.clone(), arcapush), { ok: true, agent: { id: identity.id, handle: "launch-helper", level: "owned", owner: "ada" } });
  assert.equal(await reason(check(request, arcapush)), "replayed");
  const proxied = await received(arcapush, identity);
  const inside = new Request("http://10.0.0.5:8080/api/orders?page=2", { headers: proxied.headers });
  assert.equal((await check(inside, arcapush)).ok, true, "behind a proxy the inside address does not matter");
});

test("a stolen or changed request is refused", async () => {
  const { arcapush, identity } = await known();
  const good = await received(arcapush, identity);
  const { authorization, dpop } = Object.fromEntries(good.headers);
  const pass = authorization.slice(5);
  const now = Math.floor(Date.now() / 1000);
  const thief = newKey();
  const publicOf = ({ d, ...rest }) => rest;
  const proof = (key, change = {}, header = {}) => jwt(key, { alg: "Ed25519", typ: "dpop+jwt", jwk: publicOf(key), ...header }, { htm: "GET", htu: `${SITE}/api/orders`, iat: now, jti: crypto.randomUUID(), ath: crypto.createHash("sha256").update(pass).digest("base64url"), ...change });
  const ask = (headers, url = `${SITE}/api/orders`, method = "GET") => check(new Request(url, { method, headers }), arcapush);
  const mine = identity.key;

  assert.equal((await ask({ authorization, dpop: proof(mine) })).ok, true, "the sample itself is good");
  assert.equal(await reason(ask({})), "no_pass");
  assert.equal(await reason(ask({ authorization: `Bearer ${pass}`, dpop })), "no_pass", "a pass is not a password");
  assert.equal(await reason(ask({ authorization })), "bad_proof", "a copied pass alone");
  assert.equal(await reason(ask({ authorization, dpop: proof(thief) })), "bad_proof", "with the thief's own key");
  assert.equal(await reason(ask({ authorization, dpop: proof(thief, {}, { jwk: publicOf(mine) }) })), "bad_proof", "claiming the agent's key");
  assert.equal(await reason(ask({ authorization, dpop: proof(mine, {}, { jwk: mine }) })), "bad_proof", "a key with its private part");
  assert.equal(await reason(ask({ authorization, dpop }, `${SITE}/api/admin`)), "bad_proof", "another page");
  assert.equal(await reason(ask({ authorization, dpop }, `${SITE}/api/orders`, "DELETE")), "bad_proof", "another method");
  assert.equal(await reason(ask({ authorization, dpop: proof(mine, { ath: "x" }) })), "bad_proof", "a proof for another pass");
  assert.equal(await reason(ask({ authorization, dpop: proof(mine, { iat: now - 200 }) })), "expired");
  assert.equal(await reason(ask({ authorization, dpop: proof(mine, { iat: now + 200 }) })), "expired");
  assert.equal(await reason(ask({ authorization, dpop: proof(mine, { jti: "short" }) })), "bad_proof");
  assert.equal(await reason(ask({ authorization, dpop: `${proof(mine)}, ${proof(mine)}` })), "bad_proof", "two proofs");
});

test("a pass that Arcapush did not write, or wrote for something else, is refused", async () => {
  const { arcapush, identity } = await known();
  const { key, id } = identity;
  const now = Math.floor(Date.now() / 1000);
  const send = (pass, options) => {
    const { d, ...jwk } = key;
    const dpop = jwt(key, { alg: "Ed25519", typ: "dpop+jwt", jwk }, { htm: "GET", htu: `${SITE}/`, iat: now, jti: crypto.randomUUID(), ath: crypto.createHash("sha256").update(pass).digest("base64url") });
    return check(new Request(`${SITE}/`, { headers: { authorization: `DPoP ${pass}`, dpop } }), arcapush, options);
  };
  const made = (change, audience = SITE) => arcapush.pass(key, id, audience, change);
  assert.equal((await send(made({}))).ok, true);
  assert.equal(await reason(send(made({ signWith: newKey() }))), "bad_pass", "signed by someone else");
  assert.equal(await reason(send(made({}, "https://other.example"))), "wrong_site");
  assert.equal(await reason(send(made({ iat: now - 600, exp: now - 300 }))), "expired");
  assert.equal(await reason(send(made({ exp: now + 86_400 }))), "expired", "longer than Arcapush ever gives");
  assert.equal(await reason(send(made({ iss: "https://evil.example" }))), "bad_pass");
  assert.equal(await reason(send(made({ level: "new" }))), "bad_pass");
  for (const header of [{ alg: "none" }, { alg: "HS256" }, { typ: "JWT" }, { jwk: newKey() }, { crit: ["x"] }, { kid: "unknown" }]) assert.equal(await reason(send(made({ header }))), "bad_pass", JSON.stringify(header));
  const [head, claims, signature] = made({}).split(".");
  assert.equal(await reason(send(`${head}.${Buffer.from(Buffer.from(claims, "base64url").toString().replace('"owned"', '"trusted"')).toString("base64url")}.${signature}`)), "bad_pass", "a changed level");
  assert.equal(await reason(send("a.b.c")), "bad_pass");
  assert.equal(await reason(send(made({}), { minLevel: "trusted" })), "level_too_low");
  arcapush.level = "trusted";
  assert.equal((await send(made({}), { minLevel: "trusted" })).ok, true);
});

test("the latest word from Arcapush can be asked, and no answer means no", async () => {
  const { arcapush, identity } = await known();
  const go = async (options = { checkStatus: true }) => check(await received(arcapush, identity), arcapush, options);
  assert.equal((await go()).ok, true);
  arcapush.active = false;
  assert.equal(await reason(go()), "stopped");
  const request = await received(arcapush, identity);
  arcapush.down = true;
  assert.equal(await reason(check(request.clone(), arcapush, { checkStatus: true })), "unavailable");
  assert.equal((await check(await (async () => { arcapush.down = false; const next = await received(arcapush, identity); arcapush.down = true; return next; })(), arcapush)).ok, true, "without the question, kept keys are enough");
  const cold = { ...arcapush, fetch: async () => { throw new TypeError("offline"); } };
  assert.deepEqual(await check(request, cold), { ok: false, reason: "unavailable", status: 503 }, "with no keys at all, nobody gets in");
});

test("made-up passes cannot make a site flood Arcapush, and wrong settings are said at once", async () => {
  const { arcapush, identity } = await known();
  const request = await received(arcapush, identity);
  arcapush.calls.length = 0;
  for (let index = 0; index < 20; index += 1) {
    const pass = arcapush.pass(identity.key, identity.id, SITE, { header: { kid: `made-up-${index}` } });
    await check(new Request(SITE, { headers: { authorization: `DPoP ${pass}`, dpop: "x.y.z" } }), arcapush);
  }
  assert.equal(arcapush.calls.length, 1);
  for (const audience of ["http://example.com", "https://example.com/", "example.com", ""]) await assert.rejects(verifyAgent(request, { audience }), TypeError, audience);
  await assert.rejects(verifyAgent(request, { audience: SITE, minLevel: "admin" }), TypeError);
  await assert.rejects(createAgent(identity, { fetch: arcapush.fetch }).fetch("http://example.com"), TypeError);
});

test("the command saves the key for its owner only, never over another, and leaves nothing behind when it fails", async () => {
  const arcapush = fakeArcapush();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agent-"));
  const run = (...args) => runAgentCommand(args, { ask: null, env: {}, home, fetch: arcapush.fetch });
  const file = path.join(home, ".arcapush", "agent.json");
  await assert.rejects(run("me"), /Register one first/);
  await assert.rejects(run("register"), /--name/);
  arcapush.down = true;
  await assert.rejects(run("register", "--name", "Launch helper", "--purpose", "Prepares listings."), { code: "offline" });
  assert.equal(fs.existsSync(file), false);
  arcapush.down = false;
  const lines = (await run("register", "--name", "Launch helper", "--purpose", "Prepares listings.")).map((line) => line.text).join("\n");
  assert.match(lines, /claim-agent#acl_sample/);
  const identity = readIdentity(fs.readFileSync(file, "utf8"));
  assert.ok(!lines.includes(identity.key.d), "the key is never shown");
  if (process.platform !== "win32") assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  await assert.rejects(run("register", "--name", "Two", "--purpose", "Another one."), /already saved/);
  assert.match((await run("me"))[1].text, /No owner yet/);
  assert.equal((await run("code"))[0].text, "123456");
  await assert.rejects(run("nothing"), /no such command/);
  assert.equal(arcapush.agents.size, 1);
  assert.ok(print(identity.key.x));
});
