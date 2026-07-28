/**
 * What it does: Discovers known, generic, and explicitly configured local agent destinations.
 * Where used: Planning, doctor diagnostics, list output, and tests.
 * Connections: config.js, fs-utils.js, and path-safety.js.
 * Tables: BUILT_IN_AGENT_ADAPTERS documents portable destination conventions.
 * Date: 2026-07-26.
 */

import path from "node:path";
import { lstat, readdir, realpath } from "node:fs/promises";
import { resolveInside } from "./path-safety.js";

export const BUILT_IN_AGENT_ADAPTERS = Object.freeze([
  { id: "claude", root: ".claude", skillsPath: "skills" },
  { id: "codex", root: ".codex", skillsPath: "skills" },
  { id: "cursor", root: ".cursor", skillsPath: "skills" },
  { id: "gemini", root: ".gemini", skillsPath: "skills" },
  { id: "copilot", root: ".copilot", skillsPath: "skills" },
  { id: "cline", root: ".cline", skillsPath: "skills" },
  { id: "roo", root: ".roo", skillsPath: "skills" },
  { id: "continue", root: ".continue", skillsPath: "skills" },
  { id: "goose", root: ".config/goose", skillsPath: "skills" },
  { id: "opencode", root: ".config/opencode", skillsPath: "skills" },
  { id: "pi", root: ".pi", skillsPath: "agent/skills" },
  { id: "grok", root: ".grok", skillsPath: "skills" },
  { id: "kimi-code", root: ".kimi-code", skillsPath: "skills" },
  { id: "kiro", root: ".kiro", skillsPath: "skills" },
  { id: "qwen", root: ".qwen", skillsPath: "skills" },
  { id: "amp", root: ".config/amp", skillsPath: "skills" },
  { id: "zed", root: ".config/zed", skillsPath: "skills" }
]);

const GENERIC_DISCOVERY_EXCLUDED_ROOTS = new Set([
  ".agent-skills-sync",
  ".agents",
  ".cache",
  ".config",
  ".git",
  ".gnupg",
  ".local",
  ".npm",
  ".ssh"
]);

function destinationKey(destinationPath) {
  const normalized = path.resolve(destinationPath);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

async function canonicalDestinationKey(destinationPath) {
  try {
    const canonical = await realpath(destinationPath);
    return destinationKey(canonical);
  } catch (error) {
    if (!["ENOENT", "EACCES", "EPERM"].includes(error?.code)) throw error;
    return destinationKey(destinationPath);
  }
}

async function probeDirectory(directoryPath) {
  try {
    const status = await lstat(directoryPath);
    return {
      available: status.isDirectory() && !status.isSymbolicLink(),
      reason: status.isSymbolicLink() ? "symbolic-link-root" : status.isDirectory() ? undefined : "not-a-directory"
    };
  } catch (error) {
    if (error?.code === "ENOENT") return { available: false, reason: "missing-root" };
    if (["EACCES", "EPERM"].includes(error?.code)) return { available: false, reason: "inaccessible-root" };
    throw error;
  }
}

async function makeAgent({ id, root, skillsPath, format = "skill-directory", origin }) {
  const resolvedRoot = path.resolve(root);
  const destination = resolveInside(resolvedRoot, skillsPath, `Agent ${id} skills path`);
  return { id, root: resolvedRoot, skillsPath, destination, format, origin };
}

async function discoverGenericHiddenAgents(homeDirectory) {
  const discovered = [];
  let entries = [];
  try {
    entries = await readdir(homeDirectory, { withFileTypes: true });
  } catch (error) {
    if (["ENOENT", "EACCES", "EPERM"].includes(error?.code)) return discovered;
    throw error;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(".") || GENERIC_DISCOVERY_EXCLUDED_ROOTS.has(entry.name)) continue;
    const root = path.join(homeDirectory, entry.name);
    const skillsPath = path.join(root, "skills");
    const skillsProbe = await probeDirectory(skillsPath);
    if (!skillsProbe.available) continue;
    const detectedName = entry.name.slice(1).toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "");
    if (!detectedName) continue;
    discovered.push(await makeAgent({
      id: `detected-${detectedName}`,
      root,
      skillsPath: "skills",
      origin: "detected"
    }));
  }
  return discovered;
}

export async function discoverAgents({
  homeDirectory,
  configuredAgents = [],
  discoveryEnabled = true,
  registry = BUILT_IN_AGENT_ADAPTERS
}) {
  const candidates = [];

  for (const agent of configuredAgents) {
    // Explicit entries remain previewable, but a missing root is marked unavailable and never created.
    const rootProbe = await probeDirectory(agent.root);
    candidates.push({
      ...(await makeAgent({ ...agent, origin: "configured" })),
      ...rootProbe
    });
  }

  if (discoveryEnabled) {
    for (const adapter of registry) {
      const root = path.resolve(homeDirectory, adapter.root);
      const rootProbe = await probeDirectory(root);
      if (!rootProbe.available) continue;
      candidates.push({
        ...(await makeAgent({ ...adapter, root, origin: "registry" })),
        available: true
      });
    }
    candidates.push(...(await discoverGenericHiddenAgents(homeDirectory)).map((agent) => ({
      ...agent,
      available: true
    })));
  }

  const unique = new Map();
  for (const candidate of candidates) {
    const key = await canonicalDestinationKey(candidate.destination);
    // Explicit configuration wins over discovery for the same real destination.
    if (!unique.has(key) || candidate.origin === "configured") unique.set(key, candidate);
  }
  return [...unique.values()].sort((left, right) => left.id.localeCompare(right.id, "en"));
}
