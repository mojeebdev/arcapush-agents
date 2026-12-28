import fs from "node:fs";
import path from "node:path";
import type { Answer } from "./answers.ts";
import { factsReader, type Facts } from "./facts.ts";

/** What the setup command decides and writes, kept apart from the asking so each part is tested. */

export type AI = "none" | "claude" | "openai" | "other";
export type Choices = { listing: string; name: string; contact: string; answers: Answer[]; ai: AI };
export type Project = { kind: "next"; appDir: string; typescript: boolean; install: string } | { kind: "other"; install: string };
export type Plan = { file: string; content: string; steps: Array<{ title: string; code: string }> };

const PACKAGE = "@blindspotlab/arcapush-agents";
export const KEY_NAMES: Record<"claude" | "openai", string> = { claude: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" };

/** "product/slug" or "agent/slug" from a pasted listing link, or null. */
export function listingFrom(input: string): string | null {
  const value = input.trim();
  const SLUG = "[A-Za-z0-9][A-Za-z0-9._-]{0,119}";
  if (new RegExp(`^(product|agent)/${SLUG}$`).test(value)) return value;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  const at = url.pathname.replace(/\/+$/, "").replace(/\.md$/, "");
  const host = url.hostname.replace(/^www\./, "");
  const product = host === "arcapush.com" ? new RegExp(`^/startup/[^/]+/(${SLUG})$`).exec(at) : null;
  if (product) return `product/${product[1]}`;
  const agent = host === "agents.arcapush.com" ? new RegExp(`^/(${SLUG})$`).exec(at) : host === "arcapush.com" ? new RegExp(`^/agents/(${SLUG})$`).exec(at) : null;
  return agent ? `agent/${agent[1]}` : null;
}

export function readListing(listing: string, base: string, get: typeof fetch): Promise<Facts | null> {
  return factsReader(listing, base, get, Date.now)();
}

/** Listing text comes from the internet: control codes in it could rewrite what the terminal shows. */
export const printable = (value: string): string => value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ");

export function findProject(root: string): Project | null {
  const has = (name: string) => fs.existsSync(path.join(root, name));
  if (!has("package.json")) return null;
  const about = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  const install = has("pnpm-lock.yaml") ? "pnpm add" : has("yarn.lock") ? "yarn add" : has("bun.lock") || has("bun.lockb") ? "bun add" : "npm install";
  const appDir = has("app") ? "app" : has("src/app") ? "src/app" : null;
  if ((about.dependencies?.next ?? about.devDependencies?.next) && appDir) return { kind: "next", appDir, typescript: has("tsconfig.json"), install };
  return { kind: "other", install };
}

/** The one file setup adds. */
export const fileFor = (project: Project): string => (project.kind === "next" ? `${project.appDir}/api/helper/route.${project.typescript ? "ts" : "js"}` : "arcapush-helper.mjs");

export function makePlan(project: Project, choices: Choices): Plan {
  // JSON strings are valid JavaScript strings, so nothing typed or read can end one early and become code.
  const text = (value: string) => JSON.stringify(value);
  const ai = {
    none: [],
    claude: [`  ai: claude({ apiKey: process.env.${KEY_NAMES.claude} }),`],
    openai: [`  ai: openai({ apiKey: process.env.${KEY_NAMES.openai} }),`],
    other: ["  // Call your own AI here and return its answer as text. Keep its key in your server's secrets.", "  // ai: async ({ instructions, question, signal }) => { ... },"],
  }[choices.ai];
  const helper = [
    `import { createHelper } from "${PACKAGE}/server";`,
    ...(choices.ai === "claude" || choices.ai === "openai" ? [`import { ${choices.ai} } from "${PACKAGE}/ai";`] : []),
    "",
    "// The Arcapush Helper. This file runs on your server only.",
    `${project.kind === "next" ? "export const { GET, POST }" : "export const helper"} = createHelper({`,
    `  listing: ${text(choices.listing)},`,
    `  name: ${text(choices.name)},`,
    `  contact: ${text(choices.contact)},`,
    `  color: "#14231f", // Your own colour goes here.`,
    ...(choices.answers.length ? ["  // Your own answers come before the listing's. Add as many as you like.", "  answers: [", ...choices.answers.map(({ question, answer }) => `    { question: ${text(question)}, answer: ${text(answer)} },`), "  ],"] : []),
    ...ai,
    "});",
    "",
  ].join("\n");

  const secret = choices.ai === "claude" || choices.ai === "openai" ? [{ title: "Add your AI key to your server's secrets. For your own computer, .env.local, which must never be shared", code: `${KEY_NAMES[choices.ai]}=your-key` }] : [];
  const install = { title: "Install it", code: `${project.install} ${PACKAGE}` };
  if (project.kind === "next") {
    return {
      file: fileFor(project),
      content: helper,
      steps: [install, ...secret, { title: `Place it once, inside <body> in ${project.appDir}/layout.${project.typescript ? "tsx" : "jsx"}`, code: `import { Helper } from "${PACKAGE}/react";\n\n<Helper />` }],
    };
  }
  return {
    file: fileFor(project),
    content: helper,
    steps: [
      install,
      ...secret,
      { title: "Send requests for /api/helper to it, in your server. It takes a Request and returns a Response", code: 'import { helper } from "./arcapush-helper.mjs";\n\nrequest.method === "POST" ? helper.POST(request) : helper.GET(request)' },
      { title: "Place it on your page, before </body>", code: '<arcapush-helper endpoint="/api/helper"></arcapush-helper>\n<script src="/api/helper?file=widget.js" defer></script>' },
    ],
  };
}

/** Writes the one new file. Never replaces a file, and never follows a link out of the project. */
export function writePlan(root: string, plan: Plan): void {
  const base = fs.realpathSync(root);
  const target = path.join(base, plan.file);
  let folder = path.dirname(target);
  while (!fs.existsSync(folder)) folder = path.dirname(folder);
  const real = fs.realpathSync(folder);
  if (real !== base && !real.startsWith(base + path.sep)) throw new Error(`${plan.file} leads outside this project, so nothing was written.`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, plan.content, { flag: "wx" });
}
