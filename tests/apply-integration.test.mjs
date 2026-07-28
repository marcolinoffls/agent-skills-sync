/**
 * What it does: Verifies end-to-end synchronization, repeatability, updates, and managed-only removal.
 * Where used: The zero-dependency Node.js test suite.
 * Connections: Exercises src/planner.js and src/apply.js against real temporary filesystems.
 * Tables: Not applicable.
 * Date: 26/07/2026
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { applyPlan } from "../src/apply.js";
import { buildPlan } from "../src/planner.js";

function createTemporaryDirectory(testContext, prefix) {
  const directoryPath = mkdtempSync(join(tmpdir(), prefix));
  testContext.after(() => rmSync(directoryPath, { recursive: true, force: true }));
  return directoryPath;
}

function createSyncScenario(testContext, { format = "skill-directory" } = {}) {
  const homeDirectory = createTemporaryDirectory(testContext, "agent-skills-sync-apply-");
  const sourcePath = join(homeDirectory, "source");
  const scriptsPath = join(sourcePath, "scripts");
  const agentRoot = join(homeDirectory, "agent");
  const skillsRoot = join(agentRoot, "skills");
  mkdirSync(scriptsPath, { recursive: true });
  mkdirSync(agentRoot, { recursive: true });
  writeFileSync(
    join(sourcePath, "SKILL.md"),
    "---\nname: reviewer\ndescription: Reviews content.\n---\n\n# Reviewer\n",
    "utf8",
  );
  writeFileSync(join(scriptsPath, "check.mjs"), "export const value = 1;\n", "utf8");

  return {
    homeDirectory,
    sourcePath,
    scriptsPath,
    skillsRoot,
    destination: join(skillsRoot, format === "flat-markdown" ? "pack-reviewer.md" : "pack-reviewer"),
    config: {
      version: 1,
      discovery: { enabled: false },
      prefixes: {},
      sources: [{
        id: "source",
        path: sourcePath,
        type: "native-skill",
        prefix: "pack",
        includes: [],
      }],
      agents: [{ id: "agent", root: agentRoot, skillsPath: "skills", format }],
    },
  };
}

async function synchronize(scenario, state, config = scenario.config) {
  const plan = await buildPlan({ config, state, homeDirectory: scenario.homeDirectory });
  let savedState;
  const result = await applyPlan({
    plan,
    state,
    saveState: async (nextState) => {
      savedState = nextState;
    },
  });
  return { plan, result, state: savedState ?? result.state };
}

test("sync is idempotent and updates when an auxiliary script changes", async (testContext) => {
  const scenario = createSyncScenario(testContext);
  const emptyState = { version: 1, entries: [] };

  const firstSync = await synchronize(scenario, emptyState);
  assert.equal(firstSync.result.applied, 1);
  assert.match(readFileSync(join(scenario.destination, "SKILL.md"), "utf8"), /^---\nname: pack-reviewer\n/u);
  assert.equal(readFileSync(join(scenario.destination, "scripts", "check.mjs"), "utf8"), "export const value = 1;\n");

  const secondSync = await synchronize(scenario, firstSync.state);
  assert.deepEqual(secondSync.plan.actions, []);
  assert.equal(secondSync.result.applied, 0);
  assert.equal(secondSync.result.stateChanged, false);
  assert.deepEqual(secondSync.state, firstSync.state);

  writeFileSync(join(scenario.scriptsPath, "check.mjs"), "export const value = 2;\n", "utf8");
  const updateSync = await synchronize(scenario, secondSync.state);
  assert.equal(updateSync.plan.actions[0].type, "update");
  assert.equal(updateSync.result.applied, 1);
  assert.equal(readFileSync(join(scenario.destination, "scripts", "check.mjs"), "utf8"), "export const value = 2;\n");

  const finalPlan = await buildPlan({
    config: scenario.config,
    state: updateSync.state,
    homeDirectory: scenario.homeDirectory,
  });
  assert.deepEqual(finalPlan.actions, []);
});

test("source metadata and dependency directories are not copied", async (testContext) => {
  const scenario = createSyncScenario(testContext);
  mkdirSync(join(scenario.sourcePath, ".git", "objects"), { recursive: true });
  mkdirSync(join(scenario.sourcePath, "node_modules", "dependency"), { recursive: true });
  writeFileSync(join(scenario.sourcePath, ".git", "config"), "source metadata\n", "utf8");
  writeFileSync(join(scenario.sourcePath, "node_modules", "dependency", "index.js"), "ignored\n", "utf8");

  await synchronize(scenario, { version: 1, entries: [] });

  assert.equal(existsSync(join(scenario.destination, ".git")), false);
  assert.equal(existsSync(join(scenario.destination, "node_modules")), false);
});

test("sync refuses a manual collision without calling state persistence", async (testContext) => {
  const scenario = createSyncScenario(testContext);
  mkdirSync(scenario.destination, { recursive: true });
  const manualFile = join(scenario.destination, "manual.txt");
  writeFileSync(manualFile, "manual content\n", "utf8");
  const state = { version: 1, entries: [] };
  const plan = await buildPlan({ config: scenario.config, state, homeDirectory: scenario.homeDirectory });
  let persistenceCalled = false;

  await assert.rejects(
    applyPlan({
      plan,
      state,
      saveState: async () => {
        persistenceCalled = true;
      },
    }),
    { code: "ERR_CONFLICT" },
  );
  assert.equal(persistenceCalled, false);
  assert.equal(readFileSync(manualFile, "utf8"), "manual content\n");
});

test("removing a source deletes only its unchanged managed destination", async (testContext) => {
  const scenario = createSyncScenario(testContext);
  const firstSync = await synchronize(scenario, { version: 1, entries: [] });
  const manualNeighbor = join(scenario.skillsRoot, "manual-neighbor");
  mkdirSync(manualNeighbor, { recursive: true });
  writeFileSync(join(manualNeighbor, "SKILL.md"), "# Manual\n", "utf8");
  const configWithoutSource = { ...scenario.config, sources: [], agents: [] };

  const removalSync = await synchronize(scenario, firstSync.state, configWithoutSource);

  assert.equal(removalSync.plan.actions.length, 1);
  assert.equal(removalSync.plan.actions[0].type, "remove");
  assert.equal(removalSync.result.applied, 1);
  assert.equal(existsSync(scenario.destination), false);
  assert.equal(readFileSync(join(manualNeighbor, "SKILL.md"), "utf8"), "# Manual\n");
  assert.deepEqual(removalSync.state.entries, []);
});

test("flat Markdown destinations materialize as one idempotent rewritten file", async (testContext) => {
  const scenario = createSyncScenario(testContext, { format: "flat-markdown" });
  const firstSync = await synchronize(scenario, { version: 1, entries: [] });

  assert.equal(firstSync.result.applied, 1);
  assert.equal(firstSync.state.entries[0].format, "flat-markdown");
  assert.match(readFileSync(scenario.destination, "utf8"), /^---\nname: pack-reviewer\n/u);

  const secondPlan = await buildPlan({
    config: scenario.config,
    state: firstSync.state,
    homeDirectory: scenario.homeDirectory,
  });
  assert.deepEqual(secondPlan.actions, []);
});

test("a state persistence failure rolls an update back to its previous files", async (testContext) => {
  const scenario = createSyncScenario(testContext);
  const firstSync = await synchronize(scenario, { version: 1, entries: [] });
  const installedScript = join(scenario.destination, "scripts", "check.mjs");
  writeFileSync(join(scenario.scriptsPath, "check.mjs"), "export const value = 2;\n", "utf8");
  const updatePlan = await buildPlan({
    config: scenario.config,
    state: firstSync.state,
    homeDirectory: scenario.homeDirectory,
  });

  await assert.rejects(
    applyPlan({
      plan: updatePlan,
      state: firstSync.state,
      saveState: async () => {
        throw new Error("simulated state persistence failure");
      },
    }),
    /simulated state persistence failure/,
  );

  assert.equal(readFileSync(installedScript, "utf8"), "export const value = 1;\n");
  assert.deepEqual(
    readdirSync(scenario.skillsRoot).filter((name) => name.startsWith(".agent-skills-sync-txn-")),
    [],
  );
  const retryPlan = await buildPlan({
    config: scenario.config,
    state: firstSync.state,
    homeDirectory: scenario.homeDirectory,
  });
  assert.equal(retryPlan.actions[0].type, "update");
});

test("an incomplete rollback preserves the original backup for manual recovery", async (testContext) => {
  const scenario = createSyncScenario(testContext);
  const firstSync = await synchronize(scenario, { version: 1, entries: [] });
  writeFileSync(join(scenario.scriptsPath, "check.mjs"), "export const value = 2;\n", "utf8");
  const updatePlan = await buildPlan({
    config: scenario.config,
    state: firstSync.state,
    homeDirectory: scenario.homeDirectory,
  });

  await assert.rejects(
    applyPlan({
      plan: updatePlan,
      state: firstSync.state,
      saveState: async () => {
        throw new Error("simulated state persistence failure");
      },
      rollbackOperations: {
        rm,
        rename: async (sourcePath, destinationPath) => {
          if (sourcePath.includes("backup-")) throw new Error("simulated restore failure");
          await rename(sourcePath, destinationPath);
        },
      },
    }),
    { code: "ERR_ROLLBACK_INCOMPLETE" },
  );

  const transactionDirectories = readdirSync(scenario.skillsRoot)
    .filter((name) => name.startsWith(".agent-skills-sync-txn-"));
  assert.equal(transactionDirectories.length, 1);
  const preservedBackup = join(scenario.skillsRoot, transactionDirectories[0], "backup-0");
  assert.equal(
    readFileSync(join(preservedBackup, "scripts", "check.mjs"), "utf8"),
    "export const value = 1;\n",
  );
});

test("sync rechecks managed content immediately before applying a reviewed update", async (testContext) => {
  const scenario = createSyncScenario(testContext);
  const firstSync = await synchronize(scenario, { version: 1, entries: [] });
  writeFileSync(join(scenario.scriptsPath, "check.mjs"), "export const value = 2;\n", "utf8");
  const updatePlan = await buildPlan({
    config: scenario.config,
    state: firstSync.state,
    homeDirectory: scenario.homeDirectory,
  });
  const installedScript = join(scenario.destination, "scripts", "check.mjs");
  writeFileSync(installedScript, "manual change after planning\n", "utf8");
  let persistenceCalled = false;

  await assert.rejects(
    applyPlan({
      plan: updatePlan,
      state: firstSync.state,
      saveState: async () => {
        persistenceCalled = true;
      },
    }),
    { code: "ERR_CONFLICT" },
  );

  assert.equal(persistenceCalled, false);
  assert.equal(readFileSync(installedScript, "utf8"), "manual change after planning\n");
});
