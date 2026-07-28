/**
 * What it does: Builds a deterministic, read-only synchronization plan from sources, agents, and ownership state.
 * Where used: plan, sync, update, doctor, and integration tests.
 * Connections: agents.js, sources.js, hash.js, path-safety.js, and constants.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

import path from "node:path";
import { lstat } from "node:fs/promises";
import { MANAGER_ID } from "./constants.js";
import { ValidationError } from "./errors.js";
import { hashFile, hashTree } from "./hash.js";
import { pathExists } from "./fs-utils.js";
import { assertNoSymlinkPath, isPathInside } from "./path-safety.js";
import { discoverAgents } from "./agents.js";
import { scanSources } from "./sources.js";
import { validateSlug } from "./config.js";

function normalizedPathKey(value) {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function destinationFor(agent, outputName) {
  return agent.format === "flat-markdown"
    ? path.join(agent.destination, `${outputName}.md`)
    : path.join(agent.destination, outputName);
}

async function inspectDestination(destination, expectedKind) {
  if (!(await pathExists(destination))) return { exists: false };
  const status = await lstat(destination);
  if (status.isSymbolicLink()) return { exists: true, conflict: "symbolic-link" };
  if (expectedKind === "directory" && !status.isDirectory()) return { exists: true, conflict: "wrong-kind" };
  if (expectedKind === "file" && !status.isFile()) return { exists: true, conflict: "wrong-kind" };
  return {
    exists: true,
    hash: expectedKind === "directory" ? await hashTree(destination) : await hashFile(destination)
  };
}

function validateOwnedEntry(entry) {
  if (!entry || entry.owner !== MANAGER_ID) {
    throw new ValidationError("State contains an entry without the expected owner identifier.");
  }
  const requiredStrings = [
    "agentId",
    "agentRoot",
    "skillsRoot",
    "destination",
    "format",
    "outputName",
    "sourceId",
    "sourceHash",
    "installedHash"
  ];
  for (const field of requiredStrings) {
    if (typeof entry[field] !== "string" || entry[field] === "") {
      throw new ValidationError(`State entry field ${field} is invalid.`);
    }
  }
  const skillsRoot = path.resolve(entry.skillsRoot);
  const agentRoot = path.resolve(entry.agentRoot);
  const destination = path.resolve(entry.destination);
  if (!isPathInside(agentRoot, skillsRoot) || !isPathInside(skillsRoot, destination)) {
    throw new ValidationError("State entry paths escape their recorded agent root.");
  }
  if (normalizedPathKey(path.dirname(destination)) !== normalizedPathKey(skillsRoot)) {
    throw new ValidationError("State entry destination is not a direct child of its skills root.");
  }
  if (!["skill-directory", "flat-markdown"].includes(entry.format)) {
    throw new ValidationError("State entry has an unsupported destination format.");
  }
  validateSlug(entry.outputName, "state output name");
  const expectedBasename = entry.format === "flat-markdown"
    ? `${entry.outputName}.md`
    : entry.outputName;
  if (path.basename(destination) !== expectedBasename) {
    throw new ValidationError("State entry destination does not match its managed output name.");
  }
  return { ...entry, agentRoot, skillsRoot, destination };
}

function actionSort(left, right) {
  return left.destination.localeCompare(right.destination, "en") || left.type.localeCompare(right.type, "en");
}

export async function buildPlan({ config, state, homeDirectory }) {
  const [units, agents] = await Promise.all([
    scanSources(config.sources, { prefixes: config.prefixes }),
    discoverAgents({
      homeDirectory,
      configuredAgents: config.agents,
      discoveryEnabled: config.discovery.enabled
    })
  ]);
  const availableAgents = agents.filter((agent) => agent.available);
  const unavailableAgents = agents.filter((agent) => !agent.available);
  const unavailableAgentIds = new Set(unavailableAgents.map(({ id }) => id));
  const ownedEntries = state.entries.map(validateOwnedEntry);
  const ownedByDestination = new Map();
  for (const entry of ownedEntries) {
    const key = normalizedPathKey(entry.destination);
    if (ownedByDestination.has(key)) {
      throw new ValidationError("State contains duplicate managed destinations.");
    }
    ownedByDestination.set(key, entry);
  }

  const actions = [];
  const desired = [];
  const desiredDestinations = new Set();

  for (const agent of availableAgents) {
    for (const unit of units) {
      const destination = destinationFor(agent, unit.outputName);
      const key = normalizedPathKey(destination);
      if (desiredDestinations.has(key)) {
        throw new ValidationError("Two agents resolve to the same managed destination.", { destination });
      }
      desiredDestinations.add(key);
      const expectedKind = agent.format === "flat-markdown" ? "file" : "directory";
      await assertNoSymlinkPath(agent.root, destination);
      const existing = await inspectDestination(destination, expectedKind);
      const ownedEntry = ownedByDestination.get(key);
      const desiredItem = { agent, unit, destination, expectedKind, existing, ownedEntry };
      desired.push(desiredItem);

      if (!existing.exists) {
        actions.push({ type: "create", destination, agentId: agent.id, sourceId: unit.sourceId, outputName: unit.outputName });
        continue;
      }
      if (!ownedEntry) {
        actions.push({ type: "conflict", reason: "unowned-existing-entry", destination, agentId: agent.id, outputName: unit.outputName });
        continue;
      }
      if (existing.conflict) {
        actions.push({ type: "conflict", reason: existing.conflict, destination, agentId: agent.id, outputName: unit.outputName });
        continue;
      }
      if (existing.hash !== ownedEntry.installedHash) {
        actions.push({ type: "conflict", reason: "managed-entry-modified-locally", destination, agentId: agent.id, outputName: unit.outputName });
        continue;
      }
      if (ownedEntry.sourceHash !== unit.sourceHash || ownedEntry.format !== agent.format) {
        actions.push({ type: "update", destination, agentId: agent.id, sourceId: unit.sourceId, outputName: unit.outputName });
      }
    }
  }

  for (const entry of ownedEntries) {
    const key = normalizedPathKey(entry.destination);
    if (desiredDestinations.has(key)) continue;
    if (unavailableAgentIds.has(entry.agentId)) {
      actions.push({ type: "defer", reason: "agent-root-unavailable", destination: entry.destination, agentId: entry.agentId, outputName: entry.outputName });
      continue;
    }
    if (!(await pathExists(entry.agentRoot))) {
      actions.push({ type: "defer", reason: "agent-root-unavailable", destination: entry.destination, agentId: entry.agentId, outputName: entry.outputName });
      continue;
    }
    await assertNoSymlinkPath(entry.agentRoot, entry.destination);
    const expectedKind = entry.format === "flat-markdown" ? "file" : "directory";
    const existing = await inspectDestination(entry.destination, expectedKind);
    if (!existing.exists) {
      actions.push({ type: "forget", destination: entry.destination, agentId: entry.agentId, outputName: entry.outputName });
    } else if (existing.conflict || existing.hash !== entry.installedHash) {
      actions.push({
        type: "conflict",
        reason: existing.conflict ?? "managed-entry-modified-locally",
        destination: entry.destination,
        agentId: entry.agentId,
        outputName: entry.outputName
      });
    } else {
      actions.push({ type: "remove", destination: entry.destination, agentId: entry.agentId, agentRoot: entry.agentRoot, skillsRoot: entry.skillsRoot, outputName: entry.outputName, expectedHash: existing.hash, expectedKind });
    }
  }

  actions.sort(actionSort);
  desired.sort((left, right) => left.destination.localeCompare(right.destination, "en"));
  return {
    version: 1,
    agents,
    unavailableAgents,
    units,
    desired,
    actions,
    conflicts: actions.filter(({ type }) => type === "conflict"),
    changes: actions.filter(({ type }) => !["conflict", "defer"].includes(type)).length
  };
}

export function serializePlan(plan) {
  return {
    version: plan.version,
    agents: plan.agents.map(({ id, destination, format, origin, available }) => ({
      id,
      destination,
      format,
      origin,
      available
    })),
    skills: plan.units.map(({ sourceId, origin, outputName, kind, sourceHash }) => ({
      sourceId,
      origin,
      outputName,
      kind,
      sourceHash
    })),
    actions: plan.actions,
    conflicts: plan.conflicts.length,
    changes: plan.changes
  };
}
