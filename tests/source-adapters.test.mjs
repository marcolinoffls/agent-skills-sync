/**
 * What it does: Verifies native, multi-skill, and explicit Markdown-profile source adaptation.
 * Where used: The zero-dependency Node.js test suite.
 * Connections: Exercises src/sources.js with isolated source repository fixtures.
 * Tables: Not applicable.
 * Date: 26/07/2026
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { scanSource, scanSources } from "../src/sources.js";

function createTemporaryDirectory(testContext, prefix) {
  const directoryPath = mkdtempSync(join(tmpdir(), prefix));
  testContext.after(() => rmSync(directoryPath, { recursive: true, force: true }));
  return directoryPath;
}

function writeSkill(directoryPath, name, body = "# Skill\n") {
  mkdirSync(directoryPath, { recursive: true });
  writeFileSync(
    join(directoryPath, "SKILL.md"),
    `---\nname: ${name}\ndescription: Fixture ${name}\n---\n\n${body}`,
    "utf8",
  );
}

test("auto scanning recognizes one SKILL.md at the source root", async (testContext) => {
  const sourcePath = createTemporaryDirectory(testContext, "agent-skills-sync-native-");
  writeSkill(sourcePath, "reviewer");

  const units = await scanSource({
    id: "native",
    path: sourcePath,
    type: "auto",
    prefix: "team",
    includes: [],
  });

  assert.equal(units.length, 1);
  assert.equal(units[0].kind, "directory");
  assert.equal(units[0].outputName, "team-reviewer");
  assert.equal(units[0].sourcePath, sourcePath);
});

test("multi-skill scanning returns every nested SKILL.md boundary", async (testContext) => {
  const sourcePath = createTemporaryDirectory(testContext, "agent-skills-sync-multi-");
  writeSkill(join(sourcePath, "skills", "alpha"), "alpha");
  writeSkill(join(sourcePath, "skills", "beta"), "beta");
  writeFileSync(join(sourcePath, "README.md"), "# Repository documentation\n", "utf8");

  const units = await scanSource({
    id: "multi",
    path: sourcePath,
    type: "multi-skill",
    prefix: "pack",
    includes: [],
  });

  assert.deepEqual(units.map(({ outputName }) => outputName), ["pack-alpha", "pack-beta"]);
});

test("Markdown profiles require selected files while repository documents stay ignored", async (testContext) => {
  const sourcePath = createTemporaryDirectory(testContext, "agent-skills-sync-profiles-");
  const profilesPath = join(sourcePath, "profiles");
  mkdirSync(profilesPath, { recursive: true });
  writeFileSync(join(sourcePath, "README.md"), "# Root readme\n", "utf8");
  writeFileSync(join(profilesPath, "README.md"), "# Profile readme\n", "utf8");
  writeFileSync(join(profilesPath, "CHANGELOG-notes.md"), "# Changes\n", "utf8");
  writeFileSync(
    join(profilesPath, "Revisão Clínica.md"),
    "---\ndescription: Reviews clinical content.\n---\n\n# Profile instructions\n",
    "utf8",
  );

  const units = await scanSource({
    id: "profiles",
    path: sourcePath,
    type: "markdown-profile",
    prefix: "agency",
    includes: ["profiles/**/*.md"],
  });

  assert.equal(units.length, 1);
  assert.equal(units[0].outputName, "agency-profiles-revisao-clinica");
  assert.match(units[0].generatedContent, /^---\nname: agency-profiles-revisao-clinica\n/u);
  assert.match(units[0].generatedContent, /# Profile instructions/u);
  assert.doesNotMatch(units[0].generatedContent, /Root readme|Profile readme|Changes/u);
});

test("two sources cannot produce the same managed output name", async (testContext) => {
  const firstSourcePath = createTemporaryDirectory(testContext, "agent-skills-sync-collision-a-");
  const secondSourcePath = createTemporaryDirectory(testContext, "agent-skills-sync-collision-b-");
  writeSkill(firstSourcePath, "shared");
  writeSkill(secondSourcePath, "shared");

  const sources = [firstSourcePath, secondSourcePath].map((sourcePath, index) => ({
    id: `source-${index + 1}`,
    path: sourcePath,
    type: "native-skill",
    prefix: "same",
    includes: [],
  }));

  await assert.rejects(scanSources(sources), { code: "ERR_CONFLICT" });
});

test("skills-lock sources derive repository prefixes and honor explicit overrides", async (testContext) => {
  const sourcePath = createTemporaryDirectory(testContext, "agent-skills-sync-lock-source-");
  writeSkill(join(sourcePath, "skills", "reviewer"), "reviewer");
  writeSkill(join(sourcePath, "skills", "writer"), "writer");
  writeFileSync(
    join(sourcePath, ".skill-lock.json"),
    `${JSON.stringify({
      version: 3,
      skills: {
        reviewer: { source: "example/quality-agents" },
        writer: { source: "example/content-agents" },
      },
    }, null, 2)}\n`,
    "utf8",
  );

  const units = await scanSource({
    id: "installed",
    path: sourcePath,
    type: "skills-lock",
    prefix: "unused",
    includes: [],
  }, {
    prefixes: { "example/quality-agents": "qa" },
  });

  assert.deepEqual(units.map(({ outputName }) => outputName), ["qa-reviewer", "content-agents-writer"]);
});
