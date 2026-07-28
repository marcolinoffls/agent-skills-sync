/**
 * What it does: Syntax-checks JavaScript and validates public text as UTF-8 without BOM or mojibake.
 * Where used: Local verification and the cross-platform CI workflow.
 * Connections: package.json and src/*.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

import path from "node:path";
import { readFile, readdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDirectory = path.join(repositoryRoot, "src");
const files = (await readdir(sourceDirectory))
  .filter((name) => name.endsWith(".js"))
  .sort((left, right) => left.localeCompare(right, "en"));

for (const file of files) {
  // Using execFile avoids shell parsing and gives every platform the same argument boundaries.
  execFileSync(process.execPath, ["--check", path.join(sourceDirectory, file)], {
    stdio: "inherit",
    windowsHide: true
  });
}

const listedFiles = execFileSync(
  "git",
  ["-C", repositoryRoot, "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
  { encoding: "utf8", windowsHide: true }
).split("\0").filter(Boolean);
const textFilePattern = /(?:^|\/)(?:\.editorconfig|\.gitattributes|\.gitignore)$|\.(?:js|mjs|json|md|ya?ml)$/iu;
const decoder = new TextDecoder("utf-8", { fatal: true });
const mojibakePattern = /(?:\u00c3[\u0080-\u00bf]|\u00c2[\u0080-\u00bf]|\u00e2(?:\u20ac|\u2122|\u0153|\u20ac\u0153|\u20ac\u201c|\u20ac\u201d|\u20ac\u00a6)|\u00f0\u0178|\ufffd)/u;
let checkedTextFiles = 0;

for (const relativePath of listedFiles) {
  const portablePath = relativePath.replace(/\\/gu, "/");
  if (!textFilePattern.test(portablePath)) continue;
  const bytes = await readFile(path.join(repositoryRoot, relativePath));
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    throw new Error(`UTF-8 BOM is not allowed: ${portablePath}`);
  }
  const text = decoder.decode(bytes);
  if (mojibakePattern.test(text)) throw new Error(`Possible mojibake detected: ${portablePath}`);
  checkedTextFiles += 1;
}

console.log(`Checks passed for ${files.length} source module(s) and ${checkedTextFiles} UTF-8 text file(s).`);
