/**
 * What it does: Rejects traversal and symbolic-link escapes before a destination is mutated.
 * Where used: Agent discovery, planning, and transactional application.
 * Connections: errors.js, agents.js, planner.js, and apply.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

import path from "node:path";
import { lstat, realpath } from "node:fs/promises";
import { ValidationError } from "./errors.js";

export function isPathInside(parentPath, candidatePath, { allowEqual = false } = {}) {
  const parent = path.resolve(parentPath);
  const candidate = path.resolve(candidatePath);
  const relative = path.relative(parent, candidate);

  if (relative === "") {
    return allowEqual;
  }

  return !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}

export function assertSafeSegment(value, label = "path segment") {
  if (typeof value !== "string" || value.length === 0 || value === "." || value === "..") {
    throw new ValidationError(`${label} must be a non-empty path segment.`);
  }

  // Separators and control bytes would let an identifier address another folder.
  if (value.includes("/") || value.includes("\\") || /[\u0000-\u001f]/u.test(value)) {
    throw new ValidationError(`${label} must not contain path separators or control characters.`);
  }

  return value;
}

export function resolveInside(parentPath, relativePath, label = "path") {
  if (typeof relativePath !== "string" || path.isAbsolute(relativePath)) {
    throw new ValidationError(`${label} must be relative.`);
  }

  const resolved = path.resolve(parentPath, relativePath);
  if (!isPathInside(parentPath, resolved)) {
    throw new ValidationError(`${label} escapes its allowed root.`, {
      parentPath,
      relativePath
    });
  }

  return resolved;
}

export async function assertNoSymlinkPath(rootPath, candidatePath) {
  const root = path.resolve(rootPath);
  const candidate = path.resolve(candidatePath);

  if (!isPathInside(root, candidate, { allowEqual: true })) {
    throw new ValidationError("Destination path escapes its agent skills root.", {
      rootPath: root,
      candidatePath: candidate
    });
  }

  try {
    const rootStatus = await lstat(root);
    if (rootStatus.isSymbolicLink()) {
      throw new ValidationError("Managed roots must not be symbolic links.", { path: root });
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const relativeParts = path.relative(root, candidate).split(path.sep).filter(Boolean);
  let currentPath = root;

  for (const part of relativeParts) {
    currentPath = path.join(currentPath, part);
    let stats;
    try {
      stats = await lstat(currentPath);
    } catch (error) {
      if (error?.code === "ENOENT") {
        break;
      }
      throw error;
    }

    if (stats.isSymbolicLink()) {
      throw new ValidationError("Symbolic links are not allowed in managed destination paths.", {
        path: currentPath
      });
    }
  }

  // Existing roots are resolved once to catch an indirect link in their parent chain.
  try {
    const [realRoot, realCandidate] = await Promise.all([realpath(root), realpath(candidate)]);
    if (!isPathInside(realRoot, realCandidate, { allowEqual: true })) {
      throw new ValidationError("Destination resolves outside its agent skills root.", {
        rootPath: realRoot,
        candidatePath: realCandidate
      });
    }
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }
}
