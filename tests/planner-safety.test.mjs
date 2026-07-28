/**
 * What it does: Verifies deterministic planning and ownership safeguards before synchronization writes.
 * Where used: The zero-dependency Node.js test suite.
 * Connections: Exercises src/planner.js with src/sources.js and src/hash.js fixtures.
 * Tables: Not applicable.
 * Date: 26/07/2026
 */

import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { MANAGER_ID } from "../src/constants.js";
import { hashTree } from "../src/hash.js";
import { buildPlan } from "../src/planner.js";
import { scanSource } from "../src/sources.js";

function createTemporaryDirectory(testContext, prefix) {
  const directoryPath = mkdtempSync(join(tmpdir(), prefix));
  testContext.after(() => rmSync(directoryPath, { recursive: true, force: true }));
  return directoryPath;
}

async function createPlanningScenario(testContext) {
  const homeDirectory = createTemporaryDirectory(testContext, "agent-skills-sync-plan-");
  const sourcePath = join(homeDirectory, "source");
  const agentRoot = join(homeDirectory, "agent");
  const skillsRoot = join(agentRoot, "skills");
  const scriptsPath = join(sourcePath, "scripts");
  mkdirSync(scriptsPath, { recursive: true });
  mkdirSync(skillsRoot, { recursive: true });
  writeFileSync(
    join(sourcePath, "SKILL.md"),
    "---\nname: reviewer\ndescription: Reviews content.\n---\n\n# Reviewer\n",
    "utf8",
  );
  writeFileSync(join(scriptsPath, "check.mjs"), "export const value = 1;\n", "utf8");

  const source = {
    id: "source",
    path: sourcePath,
    type: "native-skill",
    prefix: "pack",
    includes: [],
  };
  const agent = { id: "agent", root: agentRoot, skillsPath: "skills", format: "skill-directory" };
  const config = {
    version: 1,
    discovery: { enabled: false },
    prefixes: {},
    sources: [source],
    agents: [agent],
  };
  const [unit] = await scanSource(source);
  const destination = join(skillsRoot, unit.outputName);
  return { homeDirectory, sourcePath, scriptsPath, skillsRoot, config, unit, destination };
}

function createOwnedEntry(scenario, installedHash) {
  return {
    owner: MANAGER_ID,
    agentId: "agent",
    agentRoot: join(scenario.skillsRoot, ".."),
    skillsRoot: scenario.skillsRoot,
    destination: scenario.destination,
    format: "skill-directory",
    outputName: scenario.unit.outputName,
    sourceId: scenario.unit.sourceId,
    sourceHash: scenario.unit.sourceHash,
    installedHash,
  };
}

test("an unowned manual skill becomes a conflict and remains untouched", async (testContext) => {
  const scenario = await createPlanningScenario(testContext);
  mkdirSync(scenario.destination, { recursive: true });
  const manualFile = join(scenario.destination, "manual.txt");
  writeFileSync(manualFile, "keep this manual skill\n", "utf8");

  const plan = await buildPlan({
    config: scenario.config,
    state: { version: 1, entries: [] },
    homeDirectory: scenario.homeDirectory,
  });

  assert.equal(plan.actions.length, 1);
  assert.equal(plan.actions[0].type, "conflict");
  assert.equal(plan.actions[0].reason, "unowned-existing-entry");
  assert.equal(readFileSync(manualFile, "utf8"), "keep this manual skill\n");
});

test("an unchanged managed skill is idempotent and a source script change plans one update", async (testContext) => {
  const scenario = await createPlanningScenario(testContext);
  cpSync(scenario.sourcePath, scenario.destination, { recursive: true });
  const installedHash = await hashTree(scenario.destination);
  const state = { version: 1, entries: [createOwnedEntry(scenario, installedHash)] };

  const unchangedPlan = await buildPlan({
    config: scenario.config,
    state,
    homeDirectory: scenario.homeDirectory,
  });
  assert.deepEqual(unchangedPlan.actions, []);
  assert.equal(unchangedPlan.changes, 0);

  writeFileSync(join(scenario.scriptsPath, "check.mjs"), "export const value = 2;\n", "utf8");
  const changedPlan = await buildPlan({
    config: scenario.config,
    state,
    homeDirectory: scenario.homeDirectory,
  });
  assert.equal(changedPlan.actions.length, 1);
  assert.equal(changedPlan.actions[0].type, "update");
});

test("a locally edited managed skill becomes a conflict", async (testContext) => {
  const scenario = await createPlanningScenario(testContext);
  cpSync(scenario.sourcePath, scenario.destination, { recursive: true });
  const installedHash = await hashTree(scenario.destination);
  const state = { version: 1, entries: [createOwnedEntry(scenario, installedHash)] };
  writeFileSync(join(scenario.destination, "local-note.txt"), "manual edit\n", "utf8");

  const plan = await buildPlan({
    config: scenario.config,
    state,
    homeDirectory: scenario.homeDirectory,
  });

  assert.equal(plan.actions.length, 1);
  assert.equal(plan.actions[0].type, "conflict");
  assert.equal(plan.actions[0].reason, "managed-entry-modified-locally");
});

test("local content under dependency directories blocks both update and removal", async (testContext) => {
  const scenario = await createPlanningScenario(testContext);
  cpSync(scenario.sourcePath, scenario.destination, { recursive: true });
  const installedHash = await hashTree(scenario.destination);
  const state = { version: 1, entries: [createOwnedEntry(scenario, installedHash)] };
  const localDependencyPath = join(scenario.destination, "node_modules", "manual-package");
  mkdirSync(localDependencyPath, { recursive: true });
  writeFileSync(join(localDependencyPath, "note.txt"), "must survive\n", "utf8");

  const updatePlan = await buildPlan({
    config: scenario.config,
    state,
    homeDirectory: scenario.homeDirectory,
  });
  const removalPlan = await buildPlan({
    config: { ...scenario.config, sources: [], agents: [] },
    state,
    homeDirectory: scenario.homeDirectory,
  });

  assert.equal(updatePlan.actions[0].reason, "managed-entry-modified-locally");
  assert.equal(removalPlan.actions[0].reason, "managed-entry-modified-locally");
  assert.equal(readFileSync(join(localDependencyPath, "note.txt"), "utf8"), "must survive\n");
});

test("source removal targets only an unchanged managed entry", async (testContext) => {
  const scenario = await createPlanningScenario(testContext);
  cpSync(scenario.sourcePath, scenario.destination, { recursive: true });
  const installedHash = await hashTree(scenario.destination);
  const manualNeighbor = join(scenario.skillsRoot, "manual-neighbor");
  mkdirSync(manualNeighbor, { recursive: true });
  writeFileSync(join(manualNeighbor, "SKILL.md"), "# Manual neighbor\n", "utf8");
  const state = { version: 1, entries: [createOwnedEntry(scenario, installedHash)] };
  const configWithoutSource = { ...scenario.config, sources: [], agents: [] };

  const plan = await buildPlan({
    config: configWithoutSource,
    state,
    homeDirectory: scenario.homeDirectory,
  });

  assert.deepEqual(plan.actions.map(({ type, destination }) => ({ type, destination })), [
    { type: "remove", destination: scenario.destination },
  ]);
  assert.equal(readFileSync(join(manualNeighbor, "SKILL.md"), "utf8"), "# Manual neighbor\n");
});

test("an unavailable configured agent defers ownership cleanup instead of forgetting it", async (testContext) => {
  const scenario = await createPlanningScenario(testContext);
  cpSync(scenario.sourcePath, scenario.destination, { recursive: true });
  const installedHash = await hashTree(scenario.destination);
  const state = { version: 1, entries: [createOwnedEntry(scenario, installedHash)] };
  rmSync(join(scenario.skillsRoot, ".."), { recursive: true, force: true });

  const plan = await buildPlan({
    config: scenario.config,
    state,
    homeDirectory: scenario.homeDirectory,
  });

  assert.equal(plan.actions.length, 1);
  assert.equal(plan.actions[0].type, "defer");
  assert.equal(plan.actions[0].reason, "agent-root-unavailable");
});
