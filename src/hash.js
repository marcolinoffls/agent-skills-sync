/**
 * What it does: Computes deterministic SHA-256 hashes for files, text, and complete directory trees.
 * Where used: Source change detection, ownership verification, planning, and tests.
 * Connections: constants.js, planner.js, sources.js, and apply.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

import path from "node:path";
import { createHash } from "node:crypto";
import { lstat, readFile, readdir, readlink } from "node:fs/promises";
import { ValidationError } from "./errors.js";

export function hashText(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export async function hashFile(filePath) {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

export async function listTreeFiles(
  rootDirectory,
  { rejectSymlinks = true, ignoredDirectoryNames = [], includeDirectories = false } = {}
) {
  const files = [];
  const ignoredDirectories = new Set(ignoredDirectoryNames);

  async function visit(currentDirectory, relativeDirectory = "") {
    const entries = await readdir(currentDirectory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, "en"));
    for (const entry of entries) {
      if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
      const absolutePath = path.join(currentDirectory, entry.name);
      const relativePath = path.posix.join(relativeDirectory.split(path.sep).join("/"), entry.name);
      const status = await lstat(absolutePath);
      if (status.isSymbolicLink()) {
        if (rejectSymlinks) {
          throw new ValidationError("Source trees must not contain symbolic links.", { relativePath });
        }
        files.push({ absolutePath, relativePath, kind: "link", target: await readlink(absolutePath) });
      } else if (status.isDirectory()) {
        if (includeDirectories) {
          files.push({ absolutePath, relativePath, kind: "directory" });
        }
        await visit(absolutePath, path.join(relativeDirectory, entry.name));
      } else if (status.isFile()) {
        files.push({ absolutePath, relativePath, kind: "file" });
      }
    }
  }

  await visit(path.resolve(rootDirectory));
  return files;
}

function updateLengthPrefixed(digest, value) {
  const content = Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8");
  digest.update(`${content.length}:`, "ascii");
  digest.update(content);
}

export async function hashTree(rootDirectory, options = {}) {
  const digest = createHash("sha256");
  digest.update("agent-skills-sync-tree-v2\0", "utf8");
  const entries = await listTreeFiles(rootDirectory, { ...options, includeDirectories: true });
  for (const entry of entries) {
    // Length prefixes make every tree representation unambiguous even when file bytes contain NULs.
    updateLengthPrefixed(digest, entry.kind);
    updateLengthPrefixed(digest, entry.relativePath);
    if (entry.kind === "link") updateLengthPrefixed(digest, entry.target);
    else if (entry.kind === "file") updateLengthPrefixed(digest, await readFile(entry.absolutePath));
    else updateLengthPrefixed(digest, Buffer.alloc(0));
  }
  return digest.digest("hex");
}
