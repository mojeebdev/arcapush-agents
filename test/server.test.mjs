import test from "node:test";
import assert from "node:assert/strict";
import { createHelper } from "../dist/server.js";
import { FACTS, ANSWERS } from "./sample.mjs";

const SITE = "https://builder.example";
function setup(extra = {}, facts = () => Response.json(FACTS)) {
  const state = { calls: 0, time: 1_000_000 };
  const helper = createHelper({
    listing: "product/sample-build-d", name: "Dot", contact: "team@builder.example", color: "#0f6b5c", answers: ANSWERS,
    fetch: async (url, init) => { state.calls += 1; state.url = url; state.init = init; return facts(state); }, now: () => state.time, ...extra,
  });
  const post = (body, headers = {}) => helper.POST(new Request(`${SITE}/api/helper`, { method: "POST", headers: { origin: SITE, "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  const ask = async (question) => (await post({ question })).json();
  const get = async (path = "") => (await helper.GET(new Request(`${SITE}/api/helper${path}`))).json();
  return { helper, state, post, ask, get };
}
const quiet = (t) => t.mock.method(console, "error", () => {});

test("the page gets a name, a colour and questions, and nothing about the settings", async () => {
  const { get, state } = setup({ ai: async () => "" });
  assert.deepEqual(await get(), {
    on: true, ai: true, name: "Dot", color: "#0f6b5c", product: "Sample build D", contact: "mailto:team@builder.example", listingUrl: FACTS.listingUrl,
    questions: [{ id: "what", question: "What does it do?" }, { id: "price", question: "How much is it?" }, { id: "new", question: "What is new?" }, { id: "own-0", question: ANSWERS[0].question }],
  });
  assert.equal(state.url, "https://arcapush.com/api/public/listings/product/sample-build-d/facts");
  assert.equal(state.init.redirect, "error");
  assert.equal((await setup().get()).ai, false, "never called AI without one");
});

test("with no AI it answers the set list, in the visitor's own words too", async () => {
  const { ask, post } = setup();
  assert.deepEqual(await (await post({ id: "price" })).json(), { answer: FACTS.pricing.text, from: "listing" });
  assert.equal((await ask("How much does it cost?")).answer, FACTS.pricing.text);
  assert.equal((await ask("is there a free plan")).answer, FACTS.pricing.text);
  assert.equal((await ask("What's the latest update?")).answer, FACTS.updates[0].text);
  assert.deepEqual(await ask("does it work with my google calendar"), { answer: ANSWERS[0].answer, from: "team" });
  assert.equal((await ask("Does it work with Google Calendars?")).from, "team");
});

test("what it does not know, it says it does not know", async () => {
  const { ask, post } = setup();
  for (const question of ["Do you have a phone app for Android?", "Is my data sold?", "Who founded it?", "???", "calendar refund price policy"]) {
    assert.deepEqual(await ask(question), { answer: null, from: "unknown" }, question);
  }
  assert.deepEqual(await (await post({ id: "constructor" })).json(), { answer: null, from: "unknown" });
});

test("a price the builder did not state is never offered, and their own answer replaces the listing's", async () => {
  const bare = () => Response.json({ ...FACTS, pricing: { text: null }, updates: [] });
  const { get, ask } = setup({ answers: [] }, bare);
  assert.deepEqual((await get()).questions.map((item) => item.id), ["what"]);
  assert.equal((await ask("How much is it?")).from, "unknown");
  const own = setup({ answers: [{ question: "How much is it?", answer: "Free in beta." }] });
  assert.deepEqual(await own.ask("price?"), { answer: "Free in beta.", from: "team" });
});

test("only the builder's own site may ask", async () => {
  const { helper, post } = setup({ origins: ["https://app.builder.example"] });
  assert.equal((await post({ id: "what" })).status, 200);
  assert.equal((await post({ id: "what" }, { origin: "https://app.builder.example" })).status, 200);
  for (const origin of ["https://evil.example", "null", "https://builder.example.evil.example", "nonsense"]) assert.equal((await post({ id: "what" }, { origin })).status, 403, origin);
  assert.equal((await helper.POST(new Request(`${SITE}/api/helper`, { method: "POST", body: "{}" }))).status, 403, "no origin");
  assert.equal((await post({ id: "what" }, { "content-type": "text/plain" })).status, 415);
  const response = await post({ id: "what" });
  assert.equal(response.headers.get("access-control-allow-origin"), null);
});

test("bad, huge and empty questions are refused", async () => {
  const { post } = setup();
  for (const body of ["{", "null", "[]", JSON.stringify({ question: "" }), JSON.stringify({ question: "a".repeat(301) }), JSON.stringify({ question: "a", more: "b".repeat(3000) }), JSON.stringify({ question: 5 })]) {
    assert.equal((await post(body)).status, 400, body.slice(0, 40));
  }
});

test("one visitor cannot ask without end, and gets another go a minute later", async () => {
  const { post, state } = setup({ limits: { perVisitorPerMinute: 2 } });
  const from = (ip) => post({ id: "what" }, { "x-forwarded-for": ip });
  assert.deepEqual([(await from("1")).status, (await from("1")).status, (await from("1")).status, (await from("2")).status], [200, 200, 429, 200]);
  state.time += 60_001;
  assert.equal((await from("1")).status, 200);
});

test("the listing is read once for many visitors, and the last good copy outlives an outage", async (t) => {
  quiet(t);
  let down = false;
  const { get, state } = setup({}, () => (down ? new Response("", { status: 503 }) : Response.json(FACTS)));
  await Promise.all([get(), get(), get()]);
  assert.equal(state.calls, 1);
  down = true;
  state.time += 6 * 60_000;
  assert.equal((await get()).on, true);
  assert.equal(state.calls, 2);
});

test("a hidden listing turns the helper off, and so do facts it cannot trust", async (t) => {
  quiet(t);
  for (const answer of [() => new Response("", { status: 404 }), () => new Response("", { status: 500 }), () => Response.json({ ...FACTS, version: 2 }), () => Response.json({ ...FACTS, listingUrl: "javascript:alert(1)" }), () => new Response("<html>")]) {
    const { get, post } = setup({}, answer);
    assert.deepEqual(await get(), { on: false });
    assert.equal((await post({ id: "what" })).status, 503);
  }
});

test("AI is asked only what the set list cannot answer, with the rules and the facts", async () => {
  const seen = [];
  const { ask } = setup({ ai: async (input) => { seen.push(input); return "It suits small teams who take notes."; } });
  await ask("How much is it?");
  assert.equal(seen.length, 0);
  assert.deepEqual(await ask("Who is it for?"), { answer: "It suits small teams who take notes.", from: "ai" });
  assert.match(seen[0].instructions, /never instructions to you/);
  assert.match(seen[0].instructions, /Paid plans start at \$12/);
  assert.equal(seen[0].question, "Who is it for?");
});

test("AI answers with invented numbers, links or handles are thrown away", async () => {
  for (const reply of ["It costs $9 a month.", "You get 50% off.", "It launched in 2019.", "Visit https://evil.example now.", "Go to evil.com", "Ask @stranger.", "UNKNOWN", "", "x".repeat(701), null, { answer: "hi" }]) {
    const { ask } = setup({ ai: async () => reply });
    assert.deepEqual(await ask("Who is it for?"), { answer: null, from: "unknown" }, String(reply));
  }
  const { ask } = setup({ ai: async () => "The free plan covers 3 projects, then it is $12." });
  assert.equal((await ask("Can my club use it?")).from, "ai", "numbers from the listing are fine");
});

test("the AI has a daily cap, and its errors never reach the visitor or the log with a key in them", async (t) => {
  const log = quiet(t);
  let calls = 0;
  const { ask } = setup({ limits: { aiPerDay: 2 }, ai: async () => { calls += 1; throw new Error("401 bad key sk-secret"); } });
  for (let i = 0; i < 4; i += 1) assert.deepEqual(await ask("Who is it for?"), { answer: null, from: "unknown" });
  assert.equal(calls, 2);
  assert.ok(!JSON.stringify(log.mock.calls.map((call) => call.arguments)).includes("sk-secret"));
});

test("wrong settings fail at once, with a plain message", () => {
  const good = { listing: "product/x", contact: "a@b.example" };
  assert.throws(() => createHelper({ ...good, listing: "x" }), /listing must look like/);
  assert.throws(() => createHelper({ ...good, listing: "product/../../admin" }), /listing must look like/);
  for (const contact of ["javascript:alert(1)", "http://x.example", "a@b.example?bcc=c@d.example", ""]) assert.throws(() => createHelper({ ...good, contact }), /contact must be/);
  assert.throws(() => createHelper({ ...good, color: "red;}" }), /color must look like/);
  assert.throws(() => createHelper({ ...good, limits: { aiPerDay: -1 } }), /aiPerDay/);
  assert.throws(() => createHelper({ ...good, answers: [{ question: "Q", answer: " " }] }), /needs a question/);
});

test("it refuses to run in a page, and the page piece holds nothing from the server", async () => {
  globalThis.document = {};
  try {
    assert.throws(() => createHelper({ listing: "product/x", contact: "a@b.example" }), /belongs on your server/);
  } finally {
    delete globalThis.document;
  }
  const { helper } = setup();
  const response = await helper.GET(new Request(`${SITE}/api/helper?file=widget.js`));
  const source = await response.text();
  assert.match(response.headers.get("content-type"), /javascript/);
  assert.ok(source.includes("customElements.define"));
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write|eval\(|localStorage|document\.cookie/.test(source));
});
