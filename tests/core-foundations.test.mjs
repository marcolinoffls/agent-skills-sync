/**
 * What it does: Verifies agent discovery, complete-tree hashing, configuration boundaries, and operation locks.
 * Where used: The zero-dependency Node.js test suite.
 * Connections: Exercises src/agents.js, src/config.js, src/hash.js, and src/lock.js.
 * Tables: Not applicable.
 * Date: 26/07/2026
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { discoverAgents } from "../src/agents.js";
import { createDefaultConfig, validateConfig } from "../src/config.js";
import { hashTree } from "../src/hash.js";
import { writeJsonAtomic } from "../src/fs-utils.js";
import { acquireLock } from "../src/lock.js";

function createTemporaryDirectory(testContext, prefix) {
  const directoryPath = mkdtempSync(join(tmpdir(), prefix));
  testContext.after(() => rmSync(directoryPath, { recursive: true, force: true }));
  return directoryPath;
}

test("discovery includes an empty generic skills directory", async (testContext) => {
  const homeDirectory = createTemporaryDirectory(testContext, "agent-skills-sync-agents-");
  const skillsDirectory = join(homeDirectory, ".future-agent", "skills");
  mkdirSync(skillsDirectory, { recursive: true });

  const agents = await discoverAgents({ homeDirectory, registry: [] });

  assert.equal(agents.length, 1);
  assert.equal(agents[0].destination, skillsDirectory);
  assert.equal(agents[0].origin, "detected");
});

test("generic discovery never adopts the canonical .agents skill store", async (testContext) => {
  const homeDirectory = createTemporaryDirectory(testContext, "agent-skills-sync-canonical-");
  mkdirSync(join(homeDirectory, ".agents", "skills"), { recursive: true });
  mkdirSync(join(homeDirectory, ".future-agent", "skills"), { recursive: true });

  const agents = await discoverAgents({ homeDirectory, registry: [] });

  assert.deepEqual(agents.map(({ id }) => id), ["detected-future-agent"]);
});

test("a known agent root is previewed without creating its missing skills directory", async (testContext) => {
  const homeDirectory = createTemporaryDirectory(testContext, "agent-skills-sync-known-agent-");
  const agentRoot = join(homeDirectory, ".known-agent");
  const expectedDestination = join(agentRoot, "skills");
  mkdirSync(agentRoot, { recursive: true });

  const agents = await discoverAgents({
    homeDirectory,
    registry: [{ id: "known-agent", root: ".known-agent", skillsPath: "skills" }],
  });

  assert.equal(agents.length, 1);
  assert.equal(agents[0].destination, expectedDestination);
  assert.equal(agents[0].available, true);
  assert.equal(existsSync(expectedDestination), false);
});

test("markdown profile configuration requires a safe explicit include", () => {
  const baseConfig = createDefaultConfig();
  const profileSource = {
    id: "profiles",
    path: ".",
    type: "markdown-profile",
    prefix: "profile",
  };

  assert.throws(
    () => validateConfig({ ...baseConfig, sources: [profileSource] }),
    { code: "ERR_VALIDATION" },
  );
  assert.throws(
    () => validateConfig({ ...baseConfig, sources: [{ ...profileSource, includes: ["../README.md"] }] }),
    { code: "ERR_VALIDATION" },
  );
  assert.throws(
    () => validateConfig({
      ...baseConfig,
      sources: [{ ...profileSource, includes: ["profiles/reviewer.md"], updater: { executable: "node" } }],
    }),
    { code: "ERR_VALIDATION" },
  );

  const validated = validateConfig({
    ...baseConfig,
    sources: [{ ...profileSource, includes: ["profiles/reviewer.md"] }],
  });
  assert.deepEqual(validated.sources[0].includes, ["profiles/reviewer.md"]);
});

test("tree hashes change when a referenced script changes and support accented names", async (testContext) => {
  const skillDirectory = createTemporaryDirectory(testContext, "agent-skills-sync-hash-");
  const scriptDirectory = join(skillDirectory, "scripts");
  mkdirSync(scriptDirectory, { recursive: true });
  writeFileSync(join(skillDirectory, "SKILL.md"), "# Ação clínica\n", "utf8");
  writeFileSync(join(scriptDirectory, "ação.mjs"), "export const value = 1;\n", "utf8");
  const originalHash = await hashTree(skillDirectory);

  writeFileSync(join(scriptDirectory, "ação.mjs"), "export const value = 2;\n", "utf8");
  const changedHash = await hashTree(skillDirectory);

  assert.notEqual(changedHash, originalHash);
  assert.equal(await hashTree(skillDirectory), changedHash);
});

test("ownership hashes include dependency, VCS, and empty directories", async (testContext) => {
  const skillDirectory = createTemporaryDirectory(testContext, "agent-skills-sync-hash-hidden-");
  writeFileSync(join(skillDirectory, "SKILL.md"), "# Managed\n", "utf8");
  const originalHash = await hashTree(skillDirectory);

  mkdirSync(join(skillDirectory, "node_modules", "manual-package"), { recursive: true });
  writeFileSync(join(skillDirectory, "node_modules", "manual-package", "note.txt"), "local\n", "utf8");
  assert.notEqual(await hashTree(skillDirectory), originalHash);

  const hashWithDependency = await hashTree(skillDirectory);
  mkdirSync(join(skillDirectory, ".git", "empty-local-directory"), { recursive: true });
  assert.notEqual(await hashTree(skillDirectory), hashWithDependency);
});

test("tree hashing cannot confuse file bytes with another tree entry", async (testContext) => {
  const firstTree = createTemporaryDirectory(testContext, "agent-skills-sync-hash-framing-a-");
  const secondTree = createTemporaryDirectory(testContext, "agent-skills-sync-hash-framing-b-");
  writeFileSync(join(firstTree, "a"), Buffer.from("x\0file\0b\0y", "utf8"));
  writeFileSync(join(secondTree, "a"), "x", "utf8");
  writeFileSync(join(secondTree, "b"), "y", "utf8");

  assert.notEqual(await hashTree(firstTree), await hashTree(secondTree));
});

test("atomic JSON writes stay committed when only stale-backup cleanup fails", async (testContext) => {
  const directoryPath = createTemporaryDirectory(testContext, "agent-skills-sync-atomic-state-");
  const statePath = join(directoryPath, "state.json");
  writeFileSync(statePath, "{\"version\":1}\n", "utf8");
  let renameCalls = 0;
  const identifiers = ["temporary-id", "backup-id"];

  const result = await writeJsonAtomic(statePath, { version: 2 }, {
    createId: () => identifiers.shift(),
    fileSystem: {
      mkdir,
      open,
      stat,
      rename: async (sourcePath, destinationPath) => {
        renameCalls += 1;
        if (renameCalls === 1) {
          const windowsReplacementError = new Error("simulated Windows replacement behavior");
          windowsReplacementError.code = "EPERM";
          throw windowsReplacementError;
        }
        await rename(sourcePath, destinationPath);
      },
      rm: async (targetPath, options) => {
        if (targetPath.endsWith(".backup")) throw new Error("simulated backup cleanup failure");
        await rm(targetPath, options);
      },
    },
  });

  assert.deepEqual(JSON.parse(readFileSync(statePath, "utf8")), { version: 2 });
  assert.equal(result.cleanupWarnings.length, 1);
  assert.deepEqual(
    JSON.parse(readFileSync(`${statePath}.backup-id.backup`, "utf8")),
    { version: 1 },
  );
});

test("source hashing rejects a symbolic link to an external directory", async (testContext) => {
  const skillDirectory = createTemporaryDirectory(testContext, "agent-skills-sync-hash-link-");
  const externalDirectory = createTemporaryDirectory(testContext, "agent-skills-sync-hash-external-");
  const linkedDirectory = join(skillDirectory, "linked");
  writeFileSync(join(externalDirectory, "private.txt"), "outside\n", "utf8");

  // Junctions provide a privilege-free Windows equivalent for the external-link fixture.
  symlinkSync(externalDirectory, linkedDirectory, process.platform === "win32" ? "junction" : "dir");

  await assert.rejects(hashTree(skillDirectory), { code: "ERR_VALIDATION" });
});

test("an active lock rejects a concurrent owner and becomes reusable after release", async (testContext) => {
  const applicationDirectory = createTemporaryDirectory(testContext, "agent-skills-sync-lock-");
  const lockPath = join(applicationDirectory, ".lock");
  const releaseFirstLock = await acquireLock(lockPath);

  await assert.rejects(acquireLock(lockPath), { code: "ERR_LOCKED" });
  await releaseFirstLock();

  const releaseSecondLock = await acquireLock(lockPath);
  await releaseSecondLock();
  await releaseSecondLock();
});
