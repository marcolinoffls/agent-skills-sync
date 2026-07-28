/**
 * What it does: Verifies the documented CLI workflow from passive initialization through idempotent sync.
 * Where used: The zero-dependency Node.js test suite and cross-platform CI.
 * Connections: Exercises src/cli.js, config/state persistence, planning, and application together.
 * Tables: Not applicable.
 * Date: 2026-07-27.
 */

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cliPath = fileURLToPath(new URL("../src/cli.js", import.meta.url));

function runCli(argumentsList) {
  return spawnSync(process.execPath, [cliPath, ...argumentsList], {
    cwd: dirname(cliPath),
    encoding: "utf8",
    windowsHide: true,
  });
}

test("CLI installation workflow stays passive until sync and becomes idempotent", (testContext) => {
  const homeDirectory = mkdtempSync(join(tmpdir(), "agent-skills-sync-cli-"));
  testContext.after(() => rmSync(homeDirectory, { recursive: true, force: true }));
  const sourcePath = join(homeDirectory, "source");
  const agentRoot = join(homeDirectory, "agent");
  const skillsRoot = join(agentRoot, "skills");
  mkdirSync(sourcePath, { recursive: true });
  mkdirSync(agentRoot, { recursive: true });
  writeFileSync(join(sourcePath, "SKILL.md"), "---\nname: reviewer\n---\n\n# Reviewer\n", "utf8");

  const initialized = runCli(["init", "--home", homeDirectory, "--json"]);
  assert.equal(initialized.status, 0, initialized.stderr);
  assert.equal(existsSync(skillsRoot), false);

  const sourceAdded = runCli([
    "add", "source", "pack", sourcePath,
    "--type", "native-skill",
    "--prefix", "pack",
    "--home", homeDirectory,
  ]);
  assert.equal(sourceAdded.status, 0, sourceAdded.stderr);
  const agentAdded = runCli(["add", "agent", "example", agentRoot, "--home", homeDirectory]);
  assert.equal(agentAdded.status, 0, agentAdded.stderr);
  assert.equal(existsSync(skillsRoot), false);

  const preview = runCli(["plan", "--home", homeDirectory, "--json"]);
  assert.equal(preview.status, 0, preview.stderr);
  assert.deepEqual(JSON.parse(preview.stdout).actions.map(({ type }) => type), ["create"]);
  assert.equal(existsSync(skillsRoot), false);

  const synchronized = runCli(["sync", "--home", homeDirectory, "--json"]);
  assert.equal(synchronized.status, 0, synchronized.stderr);
  assert.match(readFileSync(join(skillsRoot, "pack-reviewer", "SKILL.md"), "utf8"), /^---\nname: pack-reviewer/u);

  const secondPreview = runCli(["plan", "--home", homeDirectory, "--json"]);
  assert.equal(secondPreview.status, 0, secondPreview.stderr);
  assert.deepEqual(JSON.parse(secondPreview.stdout).actions, []);
  const state = JSON.parse(readFileSync(join(homeDirectory, ".agent-skills-sync", "state.json"), "utf8"));
  assert.equal(state.entries[0].agentRoot, agentRoot);

  const executionMarker = join(homeDirectory, "source-script-ran.txt");
  mkdirSync(join(sourcePath, "scripts"), { recursive: true });
  writeFileSync(
    join(sourcePath, "scripts", "update.mjs"),
    `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(executionMarker)}, "ran");\n`,
    "utf8",
  );
  const updatePreview = runCli(["update", "pack", "--home", homeDirectory, "--json"]);
  assert.equal(updatePreview.status, 0, updatePreview.stderr);
  assert.equal(JSON.parse(updatePreview.stdout).updates[0].status, "selected");
  assert.equal(existsSync(executionMarker), false);
});

test("CLI runs when npm reaches it through a package link or junction", (testContext) => {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), "agent-skills-sync-cli-link-"));
  testContext.after(() => rmSync(temporaryDirectory, { recursive: true, force: true }));
  const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
  const linkedPackage = join(temporaryDirectory, "agent-skills-sync");
  symlinkSync(repositoryRoot, linkedPackage, process.platform === "win32" ? "junction" : "dir");

  const result = spawnSync(process.execPath, [join(linkedPackage, "src", "cli.js"), "--help"], {
    encoding: "utf8",
    windowsHide: true,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Installation never runs init, update, or sync/u);
});

test("onboarding generates portable guidance without creating local metadata", (testContext) => {
  const homeDirectory = mkdtempSync(join(tmpdir(), "agent-skills-sync-onboarding-"));
  testContext.after(() => rmSync(homeDirectory, { recursive: true, force: true }));

  // Usa uma home vazia para provar que gerar o prompt não inicializa nem varre o ambiente do usuário.
  const promptResult = runCli(["onboarding", "--home", homeDirectory]);
  assert.equal(promptResult.status, 0, promptResult.stderr);
  assert.match(promptResult.stdout, /\$agent-skills-sync-onboarding/u);
  assert.match(promptResult.stdout, /explicit user approval before running sync/u);
  assert.equal(existsSync(join(homeDirectory, ".agent-skills-sync")), false);

  // O formato estruturado permite que wrappers confirmem as travas antes de delegar a um agente.
  const jsonResult = runCli(["onboarding", "--format", "json", "--home", homeDirectory]);
  assert.equal(jsonResult.status, 0, jsonResult.stderr);
  const onboarding = JSON.parse(jsonResult.stdout);
  assert.equal(onboarding.writesOnGeneration, false);
  assert.equal(onboarding.requiresApprovalBeforeSync, true);
  assert.equal(existsSync(join(homeDirectory, ".agent-skills-sync")), false);
});

test("global onboarding plans, requires approval, activates, and detects a later agent", (testContext) => {
  const homeDirectory = mkdtempSync(join(tmpdir(), "agent-skills-sync-global-onboarding-"));
  testContext.after(() => rmSync(homeDirectory, { recursive: true, force: true }));
  const codexRoot = join(homeDirectory, ".codex");
  mkdirSync(codexRoot, { recursive: true });

  // O plano precisa detectar o agente sem criar configuração ou a pasta de skills.
  const preview = runCli(["onboarding", "plan", "--home", homeDirectory, "--json"]);
  assert.equal(preview.status, 0, preview.stderr);
  assert.deepEqual(JSON.parse(preview.stdout).actions.map(({ type }) => type), ["create"]);
  assert.equal(existsSync(join(homeDirectory, ".agent-skills-sync")), false);
  assert.equal(existsSync(join(codexRoot, "skills")), false);

  // A ausência de --yes prova que um agente não consegue ativar globalmente por acidente.
  const refused = runCli(["onboarding", "apply", "--home", homeDirectory]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /requires --yes/u);
  assert.equal(existsSync(join(homeDirectory, ".agent-skills-sync")), false);

  const activated = runCli(["onboarding", "apply", "--yes", "--home", homeDirectory, "--json"]);
  assert.equal(activated.status, 0, activated.stderr);
  const installedSkill = join(codexRoot, "skills", "agent-skills-sync-onboarding", "SKILL.md");
  assert.match(readFileSync(installedSkill, "utf8"), /^---\nname: agent-skills-sync-onboarding/u);
  const config = JSON.parse(readFileSync(join(homeDirectory, ".agent-skills-sync", "config.json"), "utf8"));
  assert.equal(config.sources.some(({ id }) => id === "agent-skills-sync-onboarding"), true);
  const configuredOnboarding = config.sources.find(({ id }) => id === "agent-skills-sync-onboarding");
  assert.equal(configuredOnboarding.path, join(homeDirectory, ".agent-skills-sync", "built-ins", "agent-skills-sync-onboarding"));
  assert.equal(existsSync(join(configuredOnboarding.path, "SKILL.md")), true);

  const activeStatus = runCli(["onboarding", "status", "--home", homeDirectory, "--json"]);
  assert.equal(activeStatus.status, 0, activeStatus.stderr);
  assert.equal(JSON.parse(activeStatus.stdout).active, true);

  // Um agente instalado no futuro reaparece como pendência sem receber arquivos durante `status`.
  const geminiRoot = join(homeDirectory, ".gemini");
  mkdirSync(geminiRoot, { recursive: true });
  const futureStatus = runCli(["onboarding", "status", "--home", homeDirectory, "--json"]);
  const futureResult = JSON.parse(futureStatus.stdout);
  assert.equal(futureResult.active, false);
  assert.deepEqual(futureResult.pendingAgents, ["gemini"]);
  assert.equal(existsSync(join(geminiRoot, "skills")), false);

  const futureActivation = runCli(["onboarding", "apply", "--yes", "--home", homeDirectory, "--json"]);
  assert.equal(futureActivation.status, 0, futureActivation.stderr);
  assert.equal(existsSync(join(geminiRoot, "skills", "agent-skills-sync-onboarding", "SKILL.md")), true);
  const finalStatus = runCli(["onboarding", "status", "--home", homeDirectory, "--json"]);
  assert.equal(JSON.parse(finalStatus.stdout).active, true);
});

test("global onboarding apply does not synchronize unrelated pending sources", (testContext) => {
  const homeDirectory = mkdtempSync(join(tmpdir(), "agent-skills-sync-isolated-onboarding-"));
  testContext.after(() => rmSync(homeDirectory, { recursive: true, force: true }));
  const codexRoot = join(homeDirectory, ".codex");
  const unrelatedSource = join(homeDirectory, "unrelated-source");
  mkdirSync(codexRoot, { recursive: true });
  mkdirSync(unrelatedSource, { recursive: true });
  writeFileSync(join(unrelatedSource, "SKILL.md"), "---\nname: unrelated\n---\n\n# Unrelated\n", "utf8");

  assert.equal(runCli(["init", "--home", homeDirectory]).status, 0);
  assert.equal(runCli([
    "add", "source", "other-pack", unrelatedSource,
    "--type", "native-skill", "--prefix", "other", "--home", homeDirectory
  ]).status, 0);

  // A ativação isolada pode gravar o onboarding, mas não a skill comum que ainda aguarda o `sync` geral.
  const activated = runCli(["onboarding", "apply", "--yes", "--home", homeDirectory, "--json"]);
  assert.equal(activated.status, 0, activated.stderr);
  assert.equal(existsSync(join(codexRoot, "skills", "agent-skills-sync-onboarding", "SKILL.md")), true);
  assert.equal(existsSync(join(codexRoot, "skills", "other-unrelated")), false);

  const regularPlan = runCli(["plan", "--home", homeDirectory, "--json"]);
  const unrelatedAction = JSON.parse(regularPlan.stdout).actions.find(({ outputName }) => outputName === "other-unrelated");
  assert.equal(unrelatedAction.type, "create");
});
