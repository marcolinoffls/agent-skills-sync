/**
 * What it does: Adapts native skills, multi-skill trees, Markdown profiles, and npx-skills lock stores.
 * Where used: Planning, doctor diagnostics, updates, and source adapter tests.
 * Connections: config.js, constants.js, hash.js, and path-safety.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

import path from "node:path";
import { lstat, readFile, readdir } from "node:fs/promises";
import { IGNORED_DIRECTORY_NAMES } from "./constants.js";
import { ConflictError, ValidationError } from "./errors.js";
import { hashText, hashTree, listTreeFiles } from "./hash.js";
import { pathExists, readJson } from "./fs-utils.js";
import { isPathInside } from "./path-safety.js";
import { validateSlug } from "./config.js";

const FRONTMATTER_PATTERN = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/u;
const DOCUMENT_MARKDOWN_PATTERN = /^(?:readme|changelog|contributing|license|security)(?:[._-].*)?\.md$/iu;

export function parseSkillMarkdown(text) {
  const frontmatterMatch = text.match(FRONTMATTER_PATTERN);
  if (!frontmatterMatch) return { name: undefined, description: undefined, body: text };
  const metadata = {};
  for (const line of frontmatterMatch[1].split(/\r?\n/u)) {
    const match = line.match(/^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/u);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    metadata[match[1].toLowerCase()] = value;
  }
  return {
    name: metadata.name || undefined,
    description: metadata.description || undefined,
    body: text.slice(frontmatterMatch[0].length)
  };
}

export function rewriteSkillName(text, outputName) {
  validateSlug(outputName, "managed skill name");
  const frontmatterMatch = text.match(FRONTMATTER_PATTERN);
  if (!frontmatterMatch) {
    return `---\nname: ${outputName}\n---\n\n${text}`;
  }
  const lines = frontmatterMatch[1].split(/\r?\n/u);
  const nameIndex = lines.findIndex((line) => /^name\s*:/iu.test(line));
  if (nameIndex === -1) lines.unshift(`name: ${outputName}`);
  else lines[nameIndex] = `name: ${outputName}`;
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const replacement = `---${newline}${lines.join(newline)}${newline}---${newline}`;
  return `${replacement}${text.slice(frontmatterMatch[0].length)}`;
}

function slugify(value, label) {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  if (!slug) throw new ValidationError(`${label} cannot be converted to a portable name.`);
  return validateSlug(slug, label);
}

function prefixedName(prefix, skillName) {
  const safePrefix = validateSlug(prefix, "source prefix");
  const safeName = validateSlug(skillName, "skill name");
  return safeName === safePrefix || safeName.startsWith(`${safePrefix}-`)
    ? safeName
    : `${safePrefix}-${safeName}`;
}

function includePatternToRegExp(pattern) {
  const portablePattern = pattern.replace(/\\/gu, "/");
  let expression = "^";
  for (let index = 0; index < portablePattern.length; index += 1) {
    const character = portablePattern[index];
    if (character === "*") {
      if (portablePattern[index + 1] === "*") {
        index += 1;
        if (portablePattern[index + 1] === "/") {
          index += 1;
          expression += "(?:.*/)?";
        } else {
          expression += ".*";
        }
      } else {
        expression += "[^/]*";
      }
    } else if (character === "?") {
      expression += "[^/]";
    } else {
      expression += character.replace(/[|\\{}()[\]^$+?.]/gu, "\\$&");
    }
  }
  return new RegExp(`${expression}$`, "u");
}

async function findSkillDirectories(rootDirectory) {
  const directories = [];

  async function visit(directory, isRoot = false) {
    const skillFile = path.join(directory, "SKILL.md");
    if (await pathExists(skillFile)) {
      const status = await lstat(skillFile);
      if (!status.isFile() || status.isSymbolicLink()) {
        throw new ValidationError("SKILL.md must be a regular file.", { directory });
      }
      directories.push(directory);
      if (!isRoot) return;
    }
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || IGNORED_DIRECTORY_NAMES.includes(entry.name)) continue;
      await visit(path.join(directory, entry.name), false);
    }
  }

  await visit(rootDirectory, true);
  return directories;
}

async function directoryUnit(source, skillDirectory, { origin = source.id, prefix = source.prefix } = {}) {
  if (!isPathInside(source.path, skillDirectory, { allowEqual: true })) {
    throw new ValidationError("Skill directory escapes its configured source.");
  }
  const text = await readFile(path.join(skillDirectory, "SKILL.md"), "utf8");
  const parsed = parseSkillMarkdown(text);
  const fallbackName = slugify(path.basename(skillDirectory), "skill directory name");
  const skillName = parsed.name ? validateSlug(parsed.name, "SKILL.md name") : fallbackName;
  const outputName = prefixedName(prefix, skillName);
  const treeHash = await hashTree(skillDirectory, { ignoredDirectoryNames: IGNORED_DIRECTORY_NAMES });
  return {
    sourceId: source.id,
    origin,
    name: skillName,
    outputName,
    kind: "directory",
    sourcePath: skillDirectory,
    sourceHash: hashText(`directory\0${treeHash}\0${outputName}`)
  };
}

async function scanNativeOrMultiSource(source, requestedType) {
  const rootSkillExists = await pathExists(path.join(source.path, "SKILL.md"));
  const allDirectories = await findSkillDirectories(source.path);
  const nestedDirectories = allDirectories.filter((directory) => path.resolve(directory) !== path.resolve(source.path));
  let type = requestedType;
  if (type === "auto") {
    if (rootSkillExists && nestedDirectories.length > 0) {
      throw new ValidationError(`Source ${source.id} is ambiguous: it contains both a root skill and nested skills.`);
    }
    if (rootSkillExists) type = "native-skill";
    else if (nestedDirectories.length > 0) type = "multi-skill";
    else throw new ValidationError(`Source ${source.id} does not contain a supported SKILL.md layout.`);
  }
  if (type === "native-skill" && !rootSkillExists) {
    throw new ValidationError(`Native source ${source.id} must contain SKILL.md at its root.`);
  }
  const directories = type === "native-skill" ? [source.path] : nestedDirectories;
  if (type === "multi-skill" && directories.length === 0) {
    throw new ValidationError(`Multi-skill source ${source.id} contains no nested skills.`);
  }
  return Promise.all(directories.map((directory) => directoryUnit(source, directory)));
}

async function scanMarkdownProfiles(source) {
  const includeMatchers = source.includes.map(includePatternToRegExp);
  const files = await listTreeFiles(source.path, { ignoredDirectoryNames: IGNORED_DIRECTORY_NAMES });
  const selected = files.filter(({ relativePath, kind }) => {
    if (kind !== "file" || !relativePath.toLowerCase().endsWith(".md")) return false;
    if (DOCUMENT_MARKDOWN_PATTERN.test(path.posix.basename(relativePath))) return false;
    return includeMatchers.some((matcher) => matcher.test(relativePath));
  });
  if (selected.length === 0) {
    throw new ValidationError(`Markdown profile source ${source.id} matched no profile files.`);
  }
  return Promise.all(selected.map(async ({ absolutePath, relativePath }) => {
    const original = await readFile(absolutePath, "utf8");
    const parsed = parseSkillMarkdown(original);
    const relativeWithoutExtension = relativePath.replace(/\.md$/iu, "");
    const profileName = slugify(relativeWithoutExtension.replace(/\//gu, "-"), "profile path");
    const outputName = prefixedName(source.prefix, profileName);
    const description = parsed.description || `Adapted profile from ${relativePath}.`;
    const generatedContent = [
      "---",
      `name: ${outputName}`,
      `description: ${JSON.stringify(description)}`,
      "---",
      "",
      parsed.body.replace(/^\s*\r?\n/u, "")
    ].join("\n");
    return {
      sourceId: source.id,
      origin: source.id,
      name: profileName,
      outputName,
      kind: "profile",
      relativePath,
      generatedContent,
      sourceHash: hashText(`profile\0${generatedContent}`)
    };
  }));
}

async function scanSkillsLock(source, prefixMap) {
  const lockPath = path.join(source.path, ".skill-lock.json");
  const canonicalDirectory = path.join(source.path, "skills");
  if (!(await pathExists(lockPath)) || !(await pathExists(canonicalDirectory))) {
    throw new ValidationError(`Skills-lock source ${source.id} requires .skill-lock.json and skills/.`);
  }
  const lock = await readJson(lockPath);
  if (!Number.isInteger(lock.version) || lock.version < 1 || lock.version > 3 || !lock.skills || typeof lock.skills !== "object") {
    throw new ValidationError(`Skills-lock source ${source.id} has an unsupported lock schema.`);
  }
  const entries = Object.entries(lock.skills);
  if (entries.length === 0) throw new ValidationError(`Skills-lock source ${source.id} contains no skills.`);
  const units = [];
  for (const [skillNameFromLock, metadata] of entries.sort(([left], [right]) => left.localeCompare(right, "en"))) {
    validateSlug(skillNameFromLock, "lockfile skill name");
    const origin = metadata?.source;
    if (typeof origin !== "string" || origin.trim() === "") {
      throw new ValidationError(`Lockfile skill ${skillNameFromLock} has no source origin.`);
    }
    const fallbackPrefix = slugify(origin.split("/").filter(Boolean).at(-1) || source.prefix, "repository prefix");
    const prefix = prefixMap[origin] ?? fallbackPrefix;
    const skillDirectory = path.join(canonicalDirectory, skillNameFromLock);
    if (!(await pathExists(path.join(skillDirectory, "SKILL.md")))) {
      throw new ValidationError(`Lockfile skill ${skillNameFromLock} is missing from skills/.`);
    }
    units.push(await directoryUnit(
      { ...source, path: canonicalDirectory },
      skillDirectory,
      { origin, prefix }
    ));
  }
  return units;
}

export async function scanSource(source, { prefixes = {} } = {}) {
  if (!(await pathExists(source.path))) {
    throw new ValidationError(`Source ${source.id} path does not exist.`);
  }
  const status = await lstat(source.path);
  if (!status.isDirectory() || status.isSymbolicLink()) {
    throw new ValidationError(`Source ${source.id} path must be a regular directory.`);
  }
  if (source.type === "markdown-profile") return scanMarkdownProfiles(source);
  if (source.type === "skills-lock") return scanSkillsLock(source, prefixes);
  return scanNativeOrMultiSource(source, source.type);
}

export async function scanSources(sources, options = {}) {
  const units = (await Promise.all(sources.map((source) => scanSource(source, options)))).flat();
  const byOutputName = new Map();
  for (const unit of units) {
    const previous = byOutputName.get(unit.outputName);
    if (previous) {
      throw new ConflictError(`Two source skills map to ${unit.outputName}.`, {
        firstSource: previous.sourceId,
        secondSource: unit.sourceId
      });
    }
    byOutputName.set(unit.outputName, unit);
  }
  return [...byOutputName.values()].sort((left, right) => left.outputName.localeCompare(right.outputName, "en"));
}
