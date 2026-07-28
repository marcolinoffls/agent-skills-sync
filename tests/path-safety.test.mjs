/**
 * What it does: Verifies traversal, symbolic-link, and Unicode path protections.
 * Where used: The zero-dependency Node.js test suite.
 * Connections: Exercises src/path-safety.js with isolated temporary directories.
 * Tables: Not applicable.
 * Date: 26/07/2026
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  assertNoSymlinkPath,
  assertSafeSegment,
  isPathInside,
  resolveInside,
} from "../src/path-safety.js";

function createTemporaryDirectory(testContext, prefix) {
  const directoryPath = mkdtempSync(join(tmpdir(), prefix));
  testContext.after(() => rmSync(directoryPath, { recursive: true, force: true }));
  return directoryPath;
}

test("relative traversal and unsafe segments are rejected", () => {
  const rootPath = join(tmpdir(), "agent-skills-sync-root");
  assert.throws(() => resolveInside(rootPath, "../outside"), { code: "ERR_VALIDATION" });
  assert.throws(() => assertSafeSegment("nested/skill"), { code: "ERR_VALIDATION" });
  assert.throws(() => assertSafeSegment(".."), { code: "ERR_VALIDATION" });
});

test("Unicode skill names remain inside their destination", () => {
  const rootPath = join(tmpdir(), "agent-skills-sync-unicode");
  const skillName = assertSafeSegment("ação-clínica");
  const resolvedPath = resolveInside(rootPath, skillName);

  assert.equal(isPathInside(rootPath, resolvedPath), true);
  assert.equal(resolvedPath.endsWith(skillName), true);
});

test("a symbolic link cannot redirect a managed destination outside its root", async (testContext) => {
  const temporaryRoot = createTemporaryDirectory(testContext, "agent-skills-sync-link-");
  const skillsRoot = join(temporaryRoot, "skills");
  const externalRoot = createTemporaryDirectory(testContext, "agent-skills-sync-external-");
  const linkedPath = join(skillsRoot, "redirected");
  mkdirSync(skillsRoot, { recursive: true });

  // Junctions avoid elevated Windows symlink privileges while exercising the same escape protection.
  symlinkSync(externalRoot, linkedPath, process.platform === "win32" ? "junction" : "dir");

  await assert.rejects(assertNoSymlinkPath(skillsRoot, join(linkedPath, "skill")), {
    code: "ERR_VALIDATION",
  });
});

test("a symbolic-link managed root is rejected even when its child remains inside the resolved target", async (testContext) => {
  const temporaryRoot = createTemporaryDirectory(testContext, "agent-skills-sync-root-link-");
  const externalRoot = createTemporaryDirectory(testContext, "agent-skills-sync-root-target-");
  const linkedRoot = join(temporaryRoot, "agent-root");
  symlinkSync(externalRoot, linkedRoot, process.platform === "win32" ? "junction" : "dir");

  await assert.rejects(assertNoSymlinkPath(linkedRoot, join(linkedRoot, "skills")), {
    code: "ERR_VALIDATION",
  });
});
