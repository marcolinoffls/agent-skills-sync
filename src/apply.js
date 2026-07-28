/**
 * What it does: Applies a conflict-free plan with staged writes, rollback, and ownership-state updates.
 * Where used: The sync command and integration tests.
 * Connections: planner.js, sources.js, hash.js, config.js, and path-safety.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

import path from "node:path";
import { randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { IGNORED_DIRECTORY_NAMES, MANAGER_ID, STATE_SCHEMA_VERSION } from "./constants.js";
import { ConflictError, TransactionError } from "./errors.js";
import { hashFile, hashTree, listTreeFiles } from "./hash.js";
import { pathExists } from "./fs-utils.js";
import { assertNoSymlinkPath } from "./path-safety.js";
import { rewriteSkillName } from "./sources.js";

function pathKey(value) {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

async function copySkillDirectory(sourcePath, destinationPath, outputName) {
  await mkdir(destinationPath, { recursive: false });
  const entries = await listTreeFiles(sourcePath, {
    ignoredDirectoryNames: IGNORED_DIRECTORY_NAMES,
    includeDirectories: true
  });
  for (const entry of entries) {
    const destinationFile = path.join(destinationPath, ...entry.relativePath.split("/"));
    if (entry.kind === "directory") {
      await mkdir(destinationFile, { recursive: true });
      continue;
    }
    await mkdir(path.dirname(destinationFile), { recursive: true });
    await copyFile(entry.absolutePath, destinationFile);
  }
  const skillFile = path.join(destinationPath, "SKILL.md");
  const rewritten = rewriteSkillName(await readFile(skillFile, "utf8"), outputName);
  await writeFile(skillFile, rewritten, "utf8");
}

async function renderedSkillMarkdown(unit) {
  if (unit.kind === "profile") return unit.generatedContent;
  return rewriteSkillName(await readFile(path.join(unit.sourcePath, "SKILL.md"), "utf8"), unit.outputName);
}

async function materialize(desiredItem, stagedPath) {
  if (desiredItem.expectedKind === "file") {
    await writeFile(stagedPath, await renderedSkillMarkdown(desiredItem.unit), { encoding: "utf8", flag: "wx" });
    return hashFile(stagedPath);
  }
  if (desiredItem.unit.kind === "profile") {
    await mkdir(stagedPath, { recursive: false });
    await writeFile(path.join(stagedPath, "SKILL.md"), desiredItem.unit.generatedContent, "utf8");
  } else {
    await copySkillDirectory(desiredItem.unit.sourcePath, stagedPath, desiredItem.unit.outputName);
  }
  return hashTree(stagedPath);
}

async function verifyPlacedRecord(record) {
  const status = await lstat(record.destination);
  if (status.isSymbolicLink()) throw new Error("Placed destination became a symbolic link.");
  if (record.expectedKind === "directory" && !status.isDirectory()) {
    throw new Error("Placed destination changed type.");
  }
  if (record.expectedKind === "file" && !status.isFile()) {
    throw new Error("Placed destination changed type.");
  }
  const currentHash = record.expectedKind === "directory"
    ? await hashTree(record.destination)
    : await hashFile(record.destination);
  if (currentHash !== record.placedHash) throw new Error("Placed destination changed during rollback.");
}

async function rollbackRecords(records, operations = { rename, rm }) {
  const failures = [];
  for (const record of [...records].reverse()) {
    try {
      if (record.placed && (await pathExists(record.destination))) {
        await verifyPlacedRecord(record);
        await operations.rm(record.destination, { recursive: true, force: true });
      }
    } catch {
      failures.push({ destination: record.destination, step: "remove-replacement" });
      continue;
    }
    try {
      if (record.movedOriginal && (await pathExists(record.backup))) {
        if (await pathExists(record.destination)) {
          throw new Error("Destination is occupied during rollback.");
        }
        await operations.rename(record.backup, record.destination);
      }
    } catch {
      failures.push({ destination: record.destination, step: "restore-original" });
    }
  }
  return failures;
}

async function verifyBeforeMutation(action, desiredItem) {
  if (action.type === "create") {
    if (await pathExists(action.destination)) {
      throw new ConflictError("A destination appeared after the plan was built.", { destination: action.destination });
    }
    return;
  }
  if (!(await pathExists(action.destination))) {
    throw new ConflictError("A managed destination disappeared after the plan was built.", { destination: action.destination });
  }
  const status = await lstat(action.destination);
  if (status.isSymbolicLink()) {
    throw new ConflictError("A managed destination became a symbolic link after planning.", { destination: action.destination });
  }
  const expectedKind = desiredItem?.expectedKind ?? action.expectedKind;
  if ((expectedKind === "directory" && !status.isDirectory()) || (expectedKind === "file" && !status.isFile())) {
    throw new ConflictError("A managed destination changed type after planning.", { destination: action.destination });
  }
  const expectedHash = desiredItem?.existing.hash ?? action.expectedHash;
  const currentHash = expectedKind === "directory"
    ? await hashTree(action.destination)
    : await hashFile(action.destination);
  if (currentHash !== expectedHash) {
    throw new ConflictError("A managed destination changed after planning.", { destination: action.destination });
  }
}

export async function applyPlan({ plan, state, saveState, rollbackOperations }) {
  if (plan.conflicts.length > 0) {
    throw new ConflictError("Synchronization refused because the plan contains conflicts.", {
      conflicts: plan.conflicts.length
    });
  }

  const actionable = plan.actions.filter(({ type }) => ["create", "update", "remove"].includes(type));
  const forgotten = plan.actions.filter(({ type }) => type === "forget");
  const desiredByDestination = new Map(plan.desired.map((item) => [pathKey(item.destination), item]));
  const transactionRoots = new Map();
  const createdSkillsRoots = new Set();
  const staged = new Map();
  const records = [];

  async function transactionRootFor(skillsRoot, agentRoot) {
    const key = pathKey(skillsRoot);
    if (transactionRoots.has(key)) return transactionRoots.get(key);
    await assertNoSymlinkPath(agentRoot, skillsRoot);
    const skillsRootExisted = await pathExists(skillsRoot);
    await mkdir(skillsRoot, { recursive: true });
    if (!skillsRootExisted) createdSkillsRoots.add(skillsRoot);
    const transactionRoot = path.join(skillsRoot, `.agent-skills-sync-txn-${randomUUID()}`);
    await mkdir(transactionRoot, { recursive: false });
    transactionRoots.set(key, transactionRoot);
    return transactionRoot;
  }

  try {
    // Prepare every replacement before the first destination is moved.
    let stageIndex = 0;
    for (const action of actionable.filter(({ type }) => type !== "remove")) {
      const desiredItem = desiredByDestination.get(pathKey(action.destination));
      const transactionRoot = await transactionRootFor(desiredItem.agent.destination, desiredItem.agent.root);
      const stagedPath = path.join(transactionRoot, `stage-${stageIndex}`);
      stageIndex += 1;
      const installedHash = await materialize(desiredItem, stagedPath);
      staged.set(pathKey(action.destination), { stagedPath, installedHash, transactionRoot });
    }

    let backupIndex = 0;
    for (const action of actionable) {
      const desiredItem = desiredByDestination.get(pathKey(action.destination));
      await verifyBeforeMutation(action, desiredItem);
      const skillsRoot = desiredItem?.agent.destination ?? action.skillsRoot ?? path.dirname(action.destination);
      const agentRoot = desiredItem?.agent.root ?? action.agentRoot ?? skillsRoot;
      const transactionRoot = await transactionRootFor(skillsRoot, agentRoot);
      const record = {
        destination: action.destination,
        backup: path.join(transactionRoot, `backup-${backupIndex}`),
        transactionRoot,
        expectedKind: desiredItem?.expectedKind ?? action.expectedKind,
        placedHash: staged.get(pathKey(action.destination))?.installedHash,
        movedOriginal: false,
        placed: false
      };
      backupIndex += 1;
      records.push(record);
      if (action.type !== "create") {
        await rename(action.destination, record.backup);
        record.movedOriginal = true;
      }
      if (action.type !== "remove") {
        await rename(staged.get(pathKey(action.destination)).stagedPath, action.destination);
        record.placed = true;
      }
    }

    const nextEntries = new Map(state.entries.map((entry) => [pathKey(entry.destination), { ...entry }]));
    for (const action of [...actionable, ...forgotten]) {
      if (["remove", "forget"].includes(action.type)) nextEntries.delete(pathKey(action.destination));
    }
    for (const desiredItem of plan.desired) {
      const key = pathKey(desiredItem.destination);
      const stagedItem = staged.get(key);
      const installedHash = stagedItem?.installedHash ?? desiredItem.existing.hash;
      nextEntries.set(key, {
        owner: MANAGER_ID,
        agentId: desiredItem.agent.id,
        agentRoot: desiredItem.agent.root,
        skillsRoot: desiredItem.agent.destination,
        destination: desiredItem.destination,
        format: desiredItem.agent.format,
        outputName: desiredItem.unit.outputName,
        sourceId: desiredItem.unit.sourceId,
        sourceHash: desiredItem.unit.sourceHash,
        installedHash
      });
    }
    const nextState = {
      version: STATE_SCHEMA_VERSION,
      entries: [...nextEntries.values()].sort((left, right) => left.destination.localeCompare(right.destination, "en"))
    };
    const stateChanged = JSON.stringify(nextState) !== JSON.stringify(state);
    if (stateChanged) await saveState(nextState);

    const cleanupWarnings = [];
    for (const transactionRoot of transactionRoots.values()) {
      try {
        await rm(transactionRoot, { recursive: true, force: true });
      } catch {
        cleanupWarnings.push(transactionRoot);
      }
    }
    return { applied: actionable.length, forgotten: forgotten.length, stateChanged, state: nextState, cleanupWarnings };
  } catch (error) {
    const rollbackFailures = await rollbackRecords(records, rollbackOperations);
    if (rollbackFailures.length > 0) {
      // Transaction roots retain original backups when automatic recovery cannot finish safely.
      throw new TransactionError(
        "Automatic rollback could not complete. Recovery data was preserved in the transaction directory.",
        {
          failures: rollbackFailures,
          transactionRoots: [...transactionRoots.values()]
        },
        error
      );
    }
    for (const transactionRoot of transactionRoots.values()) {
      await rm(transactionRoot, { recursive: true, force: true }).catch(() => undefined);
    }
    for (const skillsRoot of createdSkillsRoots) {
      // A newly created root is removed only when rollback left it empty.
      await rm(skillsRoot, { recursive: false }).catch(() => undefined);
    }
    throw error;
  }
}
