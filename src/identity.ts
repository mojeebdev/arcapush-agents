import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { createAgent, readIdentity, registerAgent, type AgentIdentity } from "./agent.ts";

/** `npx @blindspotlab/arcapush-agents agent …`: an agent's identity from a terminal, kept apart from the asking so it is tested. */

export type Line = { text: string; bold?: boolean };
type Ask = ((question: string, max: number, what: string) => Promise<string>) | null;
type Settings = { ask: Ask; env?: Record<string, string | undefined>; home?: string; fetch?: typeof fetch };

export const AGENT_HELP = `An AI agent's own identity on Arcapush.

  agent register            Make a key, register, and get the link for the agent's owner
  agent me                  Level, handle and limits
  agent code                Six digits for an owner who has no passkey
  agent link                A new link for the owner. The old one stops
  agent schema              The fields a listing can have
  agent prepare <file>      Prepare a listing for the owner to read: { "type": "product", "payload": { … } }
  agent listing <id>        What the owner decided

Register without questions:
  agent register --name "Launch helper" --purpose "Prepares listings for my team."
  Optional: --software "what it runs on" --homepage https://example.com

The key is saved in ~/.arcapush/agent.json. To keep it somewhere else, set ARCAPUSH_AGENT_FILE.
Whoever has that file is the agent. Never share it or put it in a repository.`;

const fileFrom = ({ env = process.env, home = os.homedir() }: Settings) => (env.ARCAPUSH_AGENT_FILE ? path.resolve(env.ARCAPUSH_AGENT_FILE) : path.join(home, ".arcapush", "agent.json"));

function saved(file: string): AgentIdentity {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    throw new Error("There is no agent here yet. Register one first: agent register");
  }
  return readIdentity(text);
}

export async function runAgentCommand(args: string[], settings: Settings): Promise<Line[]> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { name: { type: "string" }, purpose: { type: "string" }, software: { type: "string" }, homepage: { type: "string" } } });
  const [command, what] = positionals;
  const file = fileFrom(settings);
  const get = settings.fetch ?? fetch;

  if (command === "register") {
    if (fs.existsSync(file)) throw new Error(`An agent is already saved in ${file}. To make another, set ARCAPUSH_AGENT_FILE to a new file.`);
    const need = async (value: string | undefined, option: string, question: string, max: number) => {
      if (value) return value;
      if (!settings.ask) throw new Error(`Add ${option}. See agent --help.`);
      return settings.ask(question, max, "a few words");
    };
    const name = await need(values.name, "--name", "What is the agent called?", 60);
    const purpose = await need(values.purpose, "--purpose", "What does it do? One sentence, for its owner to read.", 280);
    // Before registering, so a folder we cannot write to never costs a registration.
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const open = fs.openSync(file, "wx", 0o600);
    try {
      const { identity, claimUrl } = await registerAgent({ name, purpose, ...(values.software ? { software: values.software } : {}), ...(values.homepage ? { homepage: values.homepage } : {}) }, { fetch: get });
      fs.writeFileSync(open, `${JSON.stringify(identity, null, 2)}\n`);
      return [
        { text: "Registered.", bold: true },
        { text: `Its key is saved in ${file}. Whoever has that file is this agent: never share it.` },
        { text: "" },
        { text: "Its owner opens this link. It works once, for 24 hours:", bold: true },
        { text: claimUrl },
      ];
    } catch (error) {
      fs.rmSync(file, { force: true });
      throw error;
    } finally {
      fs.closeSync(open);
    }
  }

  const agent = () => createAgent(saved(file), { fetch: get });
  if (command === "me") {
    const me = await agent().me();
    return [
      { text: me.handle ? `@${me.handle}` : me.name, bold: true },
      { text: me.owner ? `Level: ${me.level}. Owner: ${me.owner}.` : `Level: ${me.level}. No owner yet.` },
      { text: `Each day: ${me.callsPerDay} calls, ${me.listingsPerDay} listings to prepare, ${me.updatesPerDay} updates.` },
    ];
  }
  if (command === "code") {
    const { code } = await agent().claimCode();
    return [{ text: code, bold: true }, { text: "Show it to the agent's owner only. They type it on the claim page. It works for 5 minutes." }];
  }
  if (command === "link") {
    const { claimUrl } = await agent().claimLink();
    return [{ text: "Its owner opens this link. It works once, for 24 hours:", bold: true }, { text: claimUrl }];
  }
  if (command === "schema") return JSON.stringify(await agent().schema(), null, 2).split("\n").map((text) => ({ text }));
  if (command === "prepare") {
    if (!what) throw new Error("Say which file: agent prepare listing.json");
    const listing = JSON.parse(fs.readFileSync(what, "utf8")) as { type: "product" | "agent"; payload: Record<string, unknown>; contextId?: string };
    const { id } = await agent().prepareListing({ type: listing.type, payload: listing.payload, ...(listing.contextId ? { contextId: listing.contextId } : {}) });
    return [{ text: "Prepared. The owner reads it, then says yes or no.", bold: true }, { text: `See the answer: agent listing ${id}` }];
  }
  if (command === "listing") {
    if (!what) throw new Error("Say which one: agent listing <id>");
    const { status, listingUrl, note } = await agent().listing(what);
    return [{ text: status, bold: true }, ...(listingUrl ? [{ text: listingUrl }] : []), ...(note ? [{ text: note }] : [])];
  }
  throw new Error("There is no such command. See agent --help.");
}
