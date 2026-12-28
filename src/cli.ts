#!/usr/bin/env node
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { AGENT_HELP, runAgentCommand } from "./identity.ts";
import { createHelper } from "./server.ts";
import { KEY_NAMES, fileFor, findProject, listingFrom, makePlan, printable, readListing, writePlan, type AI, type Choices } from "./setup.ts";

/** `npx @blindspotlab/arcapush-agents`: asks what you need, shows the one file it will add, and adds it when you say yes. */

const { stdin, stdout } = process;
const colors = stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (value: string) => (colors ? `\u001b[${code}m${value}\u001b[0m` : value);
const bold = paint("1");
const dim = paint("2");
const good = paint("32");
const accent = paint("35");
const say = (value = ""): void => { stdout.write(`${value}\n`); };

class Stopped extends Error {}
type Checked<T> = { ok: T; problem?: never } | { ok?: never; problem: string };

/** One line of text. Asks again until `check` is happy: it returns the value, or what is wrong. */
async function askText<T>(question: string, check: (value: string) => Checked<T> | Promise<Checked<T>>, hint = ""): Promise<T> {
  say(`\n${bold(question)}`);
  if (hint) say(dim(hint));
  for (;;) {
    const line = await new Promise<string>((resolve, reject) => {
      const ask = readline.createInterface({ input: stdin, output: stdout });
      let answered = false;
      ask.on("SIGINT", () => ask.close());
      ask.on("close", () => { if (!answered) reject(new Stopped()); });
      ask.question(accent("> "), (value) => { answered = true; ask.close(); resolve(value.trim()); });
    });
    const result = await check(line);
    if (result.problem === undefined) return result.ok;
    say(result.problem);
  }
}

/** Arrow keys and Enter, or the number of the choice. */
async function choose<T>(question: string, options: ReadonlyArray<{ value: T; label: string; note?: string }>): Promise<T> {
  say(`\n${bold(question)}`);
  let at = 0;
  // Kept to one line each: a wrapped line would make the redraw climb too far.
  const width = Math.max(20, (stdout.columns ?? 80) - 1);
  const row = (index: number) => {
    const { label, note } = options[index]!;
    const plain = `${index + 1}. ${label}${note ? ` (${note})` : ""}`.slice(0, width - 2);
    return index === at ? `${accent(">")} ${plain}` : `  ${dim(plain)}`;
  };
  const draw = (first: boolean) => {
    if (!first) stdout.write(`\u001b[${options.length}A`);
    for (let index = 0; index < options.length; index += 1) stdout.write(`\u001b[2K${row(index)}\n`);
  };
  draw(true);
  readline.emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  try {
    return await new Promise<T>((resolve, reject) => {
      const done = (act: () => void) => { stdin.off("keypress", onKey); act(); };
      const onKey = (text: string | undefined, key: { name?: string; ctrl?: boolean }) => {
        const number = Number(text);
        if (key.ctrl && (key.name === "c" || key.name === "d")) return done(() => reject(new Stopped()));
        if (key.name === "up" || key.name === "k") at = (at + options.length - 1) % options.length;
        else if (key.name === "down" || key.name === "j") at = (at + 1) % options.length;
        else if (Number.isInteger(number) && number >= 1 && number <= options.length) at = number - 1;
        else if (key.name === "return" || key.name === "enter") return done(() => resolve(options[at]!.value));
        else return;
        draw(false);
      };
      stdin.on("keypress", onKey);
    });
  } finally {
    stdin.setRawMode(false);
    stdin.pause();
  }
}

const words = (max: number, what: string) => (value: string): Checked<string> =>
  !value ? { problem: `Please type ${what}.` } : value.length > max ? { problem: `Keep it to ${max} characters.` } : { ok: value };

async function main(): Promise<void> {
  // Node gives each address a quarter of a second to connect, which is too short on many phones.
  net.setDefaultAutoSelectFamilyAttemptTimeout(3_000);
  if (process.argv[2] === "agent") return agent(process.argv.slice(3));
  const root = process.cwd();
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    say("Puts an Arcapush Helper on your own site. It asks a few questions, then adds one file.\n\n  npx @blindspotlab/arcapush-agents\n\nRun it inside your project.\n\nFor AI agents that want their own identity:\n\n  npx @blindspotlab/arcapush-agents agent --help");
    return;
  }
  if (process.argv.includes("--version") || process.argv.includes("-v")) {
    say(JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
    return;
  }
  if (!stdin.isTTY || !stdout.isTTY) throw new Error("This command asks questions, so run it yourself in a terminal. The README shows how to set the helper up by hand.");
  const project = findProject(root);
  if (!project) throw new Error("There is no package.json here. Run this inside your website's project.");

  // Before any question, so nobody answers them all for nothing. A route file of any kind already owns the address.
  const file = fileFor(project);
  const taken = [file, ...["ts", "tsx", "js", "jsx"].map((kind) => file.replace(/\/route\.\w+$/, `/route.${kind}`))].find((name) => fs.existsSync(path.join(root, name)));
  if (taken) throw new Error(`${taken} already exists, so nothing was changed. Move it away first, or edit it yourself.`);

  say(`\n${bold("Arcapush Helper")}\nIt answers your visitors from your Arcapush listing. Nothing is changed until you say yes.`);

  const base = (process.env.ARCAPUSH_URL ?? "https://arcapush.com").replace(/\/$/, "");
  const { listing, facts } = await askText("What is your listing's link on Arcapush?", async (value) => {
    const found = listingFrom(value);
    if (!found) return { problem: "That is not a listing link. It looks like https://arcapush.com/startup/productivity/your-product" };
    try {
      const read = await readListing(found, base, fetch);
      return read ? { ok: { listing: found, facts: read } } : { problem: "Arcapush has no live listing there. If it is still in review, try again when it is live." };
    } catch {
      return { problem: "Arcapush did not answer. Check your internet, then try again." };
    }
  });
  say(`${good("✓")} Your listing: ${accent(printable(facts.name))}`);
  say(`${good("✓")} Your project: ${accent(project.kind === "next" ? "Next.js" : "Something else, so I will show you where it goes")}`);

  for (;;) {
    const job = await choose("What do you need it for?", [
      { value: "answer", label: "Answer my visitors" },
      { value: "test", label: "Test my product", note: "coming later" },
      { value: "updates", label: "Draft my updates", note: "coming later" },
      { value: "other", label: "Something else", note: "tell us what" },
    ] as const);
    if (job === "answer") break;
    say(job === "other"
      ? "\nTell us here, and it helps us choose what to build next:\nhttps://github.com/mojeebdev/arcapush-agents/issues/new\nFor now it can answer your visitors."
      : "\nThat one is not ready yet. For now it can answer your visitors.");
  }

  const name = await askText("What should visitors call it?", (value) => words(40, "a name")(value || "Helper"), "Press Enter for Helper.");
  const contact = await askText("When it does not know, where should visitors go?", (value) => {
    try {
      createHelper({ listing, contact: value });
      return { ok: value };
    } catch {
      return { problem: "Type an email address, or a link that starts with https://" };
    }
  }, "Your visitors will see this email address or link.");

  const answers: Choices["answers"] = [];
  if (!facts.price) {
    const price = await askText("Your listing has no price. What should it say?", (value) => (value.length > 300 ? { problem: "Keep it to 300 characters." } : { ok: value }), "Press Enter to leave it out. It will then say it does not know.");
    if (price) answers.push({ question: "How much is it?", answer: price });
  }
  const often = await askText("What else do visitors often ask?", (value) => (value.length > 120 ? { problem: "Keep it to 120 characters." } : { ok: value }), "One question, or press Enter to skip. You can add more in the file later.");
  if (often) answers.push({ question: often, answer: await askText("And what is the answer?", words(1500, "the answer")) });

  const ai = await choose<AI>("Add your own AI?", [
    { value: "none", label: "Not yet", note: "it answers a set list of questions" },
    { value: "claude", label: "Claude", note: "you need a key" },
    { value: "openai", label: "OpenAI", note: "you need a key" },
    { value: "other", label: "Another AI", note: "you write the call" },
  ]);
  if (ai !== "none") say("\nYour AI company will see your visitors' questions, and bills you. Never type the key here.");

  const plan = makePlan(project, { listing, name, contact, answers, ai });
  say(`\n${bold(`This adds one file: ${plan.file}`)}\n`);
  say(printableBlock(plan.content));
  const yes = await choose("Add it?", [{ value: true, label: "Yes, add it" }, { value: false, label: "No, stop here" }]);
  if (!yes) {
    say("\nNothing was changed.");
    return;
  }
  writePlan(root, plan);

  say(`\n${good("✓")} Added ${plan.file}\n\n${bold("What is left for you")}`);
  plan.steps.forEach(({ title, code }, index) => say(`\n${index + 1}. ${title}:\n\n${code.split("\n").map((line) => (line ? `   ${accent(line)}` : "")).join("\n")}`));
  if (ai === "claude" || ai === "openai") say(dim(`\nWithout ${KEY_NAMES[ai]} it still works, from its set list.`));
  say("\nThen start your site and ask it something.");
}

/** The `agent` commands. Everything can also be given as options, because agents run these themselves. */
async function agent(args: string[]): Promise<void> {
  if (!args.length || args.includes("--help") || args.includes("-h")) return say(AGENT_HELP);
  const asked = stdin.isTTY && stdout.isTTY ? (question: string, max: number, what: string) => askText(question, words(max, what)) : null;
  for (const line of await runAgentCommand(args, { ask: asked })) say(line.bold ? bold(printable(line.text)) : printable(line.text));
}

const printableBlock = (value: string) => value.trimEnd().split("\n").map((line) => `   ${printable(line)}`).join("\n");

main().catch((error: unknown) => {
  if (error instanceof Stopped) say("\nStopped.");
  else process.stderr.write(`\n${error instanceof Error ? printable(error.message) : "Something went wrong."}\n`);
  process.exitCode = 1;
});
