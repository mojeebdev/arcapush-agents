// Refuses a release that does not match its version, changelog or lockfile, or that npm already has.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const { name, version, private: hidden } = JSON.parse(fs.readFileSync("package.json", "utf8"));
const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
const problems = [];
if (hidden) problems.push('package.json still says "private": true. Remove it when you want this public.');
if (!/^\d+\.\d+\.\d+$/.test(version)) problems.push(`${version} is not a plain version.`);
if (lock.version !== version) problems.push("package-lock.json has another version. Run npm install.");
if (!fs.readFileSync("CHANGELOG.md", "utf8").includes(`## ${version}\n`)) problems.push(`CHANGELOG.md has no section for ${version}.`);
const answer = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2f")}`);
if (answer.status !== 404 && !answer.ok) problems.push(`npm answered ${answer.status}.`);
else if (answer.ok && Object.hasOwn((await answer.json()).versions ?? {}, version)) problems.push(`npm already has ${version}.`);
const packed = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { encoding: "utf8" }));
const files = (Array.isArray(packed) ? packed[0] : Object.values(packed)[0]).files.map((file) => file.path);
const extra = files.filter((file) => !/^(dist\/[\w-]+\.(js|d\.ts)|LICENSE|README\.md|SECURITY\.md|package\.json)$/.test(file));
if (extra.length) problems.push(`These files should not be released: ${extra.join(", ")}`);
if (!files.includes("dist/cli.js")) problems.push("Build it first: npm run build.");
if (problems.length) {
  console.error(problems.map((problem) => `- ${problem}`).join("\n"));
  process.exit(1);
}
console.log(`${name} ${version} is ready: ${files.length} files.`);
