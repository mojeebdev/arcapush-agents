import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { claude, openai } from "../dist/providers.js";
import { findProject, listingFrom, makePlan, printable, writePlan } from "../dist/setup.js";

const folder = (files = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "helper-"));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  return root;
};
const next = JSON.stringify({ dependencies: { next: "16.0.0" } });
const choices = { listing: "product/x", name: "Dot", contact: "a@b.example", answers: [], ai: "none" };

test("a pasted listing link becomes the listing, and nothing else does", () => {
  for (const [input, expected] of [
    ["https://arcapush.com/startup/productivity/sample-build-d", "product/sample-build-d"],
    [" www.arcapush.com/startup/ai-ml/Co-GM/?ref=x#top ", "product/Co-GM"],
    ["https://arcapush.com/startup/ai-ml/x.md", "product/x"],
    ["https://agents.arcapush.com/room-finder", "agent/room-finder"],
    ["https://arcapush.com/agents/room-finder", "agent/room-finder"],
    ["agent/room-finder", "agent/room-finder"],
  ]) assert.equal(listingFrom(input), expected, input);
  for (const input of ["", "hello", "https://evil.example/startup/x/y", "https://arcapush.com.evil.example/startup/x/y", "https://arcapush.com/registry", "https://arcapush.com/startup/x", "product/../../admin", "https://agents.arcapush.com/"]) assert.equal(listingFrom(input), null, input);
});

test("it knows the project and its package manager", () => {
  assert.equal(findProject(folder()), null);
  assert.deepEqual(findProject(folder({ "package.json": next, "app/layout.tsx": "", "tsconfig.json": "{}" })), { kind: "next", appDir: "app", typescript: true, install: "npm install" });
  assert.deepEqual(findProject(folder({ "package.json": next, "src/app/layout.jsx": "", "pnpm-lock.yaml": "" })), { kind: "next", appDir: "src/app", typescript: false, install: "pnpm add" });
  assert.deepEqual(findProject(folder({ "package.json": next, "pages/index.js": "" })), { kind: "other", install: "npm install" }, "the older pages folder gets the general steps");
});

test("what a builder types or a listing says can never become code in the file", async () => {
  const nasty = '"); process.exit(1); //\n`${x}` </script>\u2028';
  const plan = makePlan({ kind: "other", install: "npm install" }, { ...choices, name: nasty, answers: [{ question: nasty, answer: nasty }] });
  const seen = [];
  const body = plan.content.replace(/^import .*$/gm, "").replace("export const helper", "const helper");
  new Function("createHelper", body)((config) => seen.push(config));
  assert.equal(seen[0].name, nasty);
  assert.deepEqual(seen[0].answers, [{ question: nasty, answer: nasty }]);
});

test("the AI key is named in the file, never written in it", () => {
  const project = { kind: "next", appDir: "app", typescript: true, install: "npm install" };
  const plan = makePlan(project, { ...choices, ai: "claude" });
  assert.equal(plan.file, "app/api/helper/route.ts");
  assert.match(plan.content, /claude\(\{ apiKey: process\.env\.ANTHROPIC_API_KEY \}\)/);
  assert.ok(plan.steps.some((step) => step.code === "ANTHROPIC_API_KEY=your-key"));
  assert.match(makePlan(project, { ...choices, ai: "openai" }).content, /process\.env\.OPENAI_API_KEY/);
  assert.ok(!makePlan(project, choices).content.includes("ai:"));
});

test("it adds one file, never replaces one, and never leaves the project", () => {
  const plan = makePlan({ kind: "next", appDir: "app", typescript: true, install: "npm install" }, choices);
  const root = folder({ "app/layout.tsx": "keep" });
  writePlan(root, plan);
  assert.equal(fs.readFileSync(path.join(root, plan.file), "utf8"), plan.content);
  assert.throws(() => writePlan(root, plan), /EEXIST/);
  const outside = folder();
  const linked = folder({ "app/layout.tsx": "" });
  fs.symlinkSync(outside, path.join(linked, "app/api"));
  assert.throws(() => writePlan(linked, plan), /outside this project/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test("listing text cannot rewrite the terminal", () => {
  assert.equal(printable("Nice\u001b[2K\rapp\u202e"), "Nice [2K app ");
});

const ask = { instructions: "Rules", question: "Who is it for?", signal: AbortSignal.timeout(1000) };
const answering = (status, body, calls = []) => ({ calls, fetch: async (url, init) => { calls.push({ url, ...init, body: JSON.parse(init.body) }); return Response.json(body, { status }); } });

test("Claude: the right call, and only a finished answer counts", async () => {
  const good = answering(200, { stop_reason: "end_turn", content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: "Small teams." }] });
  assert.equal(await claude({ apiKey: " sk-1 ", fetch: good.fetch })(ask), "Small teams.");
  const [call] = good.calls;
  assert.equal(call.url, "https://api.anthropic.com/v1/messages");
  assert.deepEqual([call.headers["x-api-key"], call.headers["anthropic-version"], call.redirect], ["sk-1", "2023-06-01", "error"]);
  assert.deepEqual([call.body.system, call.body.messages], ["Rules", [{ role: "user", content: ask.question }]]);
  for (const stop_reason of ["max_tokens", "refusal"]) assert.equal(await claude({ apiKey: "k", fetch: answering(200, { stop_reason, content: [{ type: "text", text: "Half" }] }).fetch })(ask), "");
});

test("OpenAI: the right call, nothing stored, and only a finished answer counts", async () => {
  const output = [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: "Small teams." }] }];
  const good = answering(200, { status: "completed", output });
  assert.equal(await openai({ apiKey: "sk-1", fetch: good.fetch })(ask), "Small teams.");
  const [call] = good.calls;
  assert.equal(call.url, "https://api.openai.com/v1/responses");
  assert.deepEqual([call.headers.Authorization, call.body.store, call.body.instructions, call.body.input], ["Bearer sk-1", false, "Rules", ask.question]);
  assert.equal(await openai({ apiKey: "k", fetch: answering(200, { status: "incomplete", output }).fetch })(ask), "");
});

test("a failed AI call says only its status, and no key means no AI instead of a broken build", async (t) => {
  t.mock.method(console, "warn", () => {});
  for (const make of [claude, openai]) {
    await assert.rejects(make({ apiKey: "sk-1", fetch: answering(401, { error: "bad key sk-1" }).fetch })(ask), (error) => error.message === "AI answered 401");
    assert.equal(make({ apiKey: undefined }), undefined);
    assert.equal(make({ apiKey: " " }), undefined);
  }
});

test("--version prints the version, also where no questions can be asked", async () => {
  const { execFileSync } = await import("node:child_process");
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const out = execFileSync(process.execPath, [fileURLToPath(new URL("../dist/cli.js", import.meta.url)), "--version"], { encoding: "utf8" });
  assert.equal(out.trim(), JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
});
