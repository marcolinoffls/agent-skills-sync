/**
 * What it does: Verifies privacy scanning across worktrees, Git metadata, refs, and historical blobs.
 * Where used: The zero-dependency Node.js test suite.
 * Connections: Executes scripts/privacy-scan.mjs against isolated temporary Git repositories.
 * Tables: Not applicable.
 * Date: 26/07/2026
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const scannerPath = fileURLToPath(new URL("../scripts/privacy-scan.mjs", import.meta.url));

function run(command, argumentsList, workingDirectory, environment = process.env) {
  return spawnSync(command, argumentsList, {
    cwd: workingDirectory,
    encoding: "utf8",
    env: environment,
    windowsHide: true,
  });
}

function runGit(repositoryPath, ...argumentsList) {
  const result = run("git", argumentsList, repositoryPath);
  assert.equal(result.status, 0, `git ${argumentsList[0]} failed without exposing its stderr`);
  return result.stdout;
}

function createRepository(testContext) {
  const repositoryPath = mkdtempSync(join(tmpdir(), "agent-skills-sync-privacy-"));
  testContext.after(() => rmSync(repositoryPath, { recursive: true, force: true }));
  runGit(repositoryPath, "init", "--quiet");
  runGit(repositoryPath, "config", "user.name", "Privacy Test");
  runGit(repositoryPath, "config", "user.email", "41898282+privacy-test@users.noreply.github.com");
  return repositoryPath;
}

function commitAll(repositoryPath, message = "test fixture") {
  runGit(repositoryPath, "add", "--all");
  runGit(repositoryPath, "commit", "--quiet", "-m", message);
}

function runScanner(repositoryPath) {
  return run(process.execPath, [scannerPath, "--repo", repositoryPath], dirname(scannerPath));
}

test("safe documentation placeholders pass", (testContext) => {
  const repositoryPath = createRepository(testContext);
  const safeDocument = [
    "API_KEY=<your-api-key>",
    "ACCESS_TOKEN=${TOKEN}",
    String.raw`windows=C:\Users\USERNAME\project`,
    "email=test@example.com",
    "github_automation=support@github.com",
    "unix=/home/user/project",
    "documentation_ip=203.0.113.10",
    "loopback=127.0.0.1",
    "This private repository documents private security controls without naming a host.",
    "",
  ].join("\n");
  writeFileSync(join(repositoryPath, "safe.txt"), safeDocument, "utf8");
  commitAll(repositoryPath);

  const result = runScanner(repositoryPath);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Privacy scan passed/);
});

test("worktree secrets fail without printing the matched value", (testContext) => {
  const repositoryPath = createRepository(testContext);
  const secretValue = ["ghp", "_", "A".repeat(36)].join("");
  const privateUserPath = ["C:", "\\", "Users", "\\", "named-person", "\\", "project"].join("");
  const untrustedGithubEmail = ["named-person", "github.com"].join("@");
  // Building the fixture key in parts keeps this test source from resembling a committed credential assignment.
  writeFileSync(
    join(repositoryPath, "candidate.env"),
    ["ACCESS", "_TOKEN=", secretValue, "\npath=", privateUserPath, "\nemail=", untrustedGithubEmail, "\n"].join(""),
    "utf8",
  );

  const result = runScanner(repositoryPath);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\[secret]/);
  assert.match(result.stderr, /\[user-path]/);
  assert.match(result.stderr, /\[email]/);
  assert.doesNotMatch(result.stderr, new RegExp(secretValue));
  assert.doesNotMatch(result.stderr, new RegExp(privateUserPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(result.stderr, new RegExp(untrustedGithubEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("unknown options are rejected without echoing their values", () => {
  const accidentalValue = ["ghp", "_", "B".repeat(36)].join("");
  const result = run(process.execPath, [scannerPath, `--token=${accidentalValue}`], dirname(scannerPath));

  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown option provided/);
  assert.doesNotMatch(result.stderr, new RegExp(accidentalValue));
});

test("reachable commit metadata, refs, and removed blobs remain auditable", (testContext) => {
  const repositoryPath = createRepository(testContext);
  const privateEmail = ["person", "private.invalid"].join("@");
  const internalIp = ["10", "23", "45", "67"].join(".");
  const internalHost = ["service", ".private", ".zone"].join("");
  writeFileSync(join(repositoryPath, "historical.txt"), `endpoint=${internalIp}\n`, "utf8");

  runGit(repositoryPath, "add", "--all");
  const commitEnvironment = {
    ...process.env,
    GIT_AUTHOR_NAME: "Private Author",
    GIT_AUTHOR_EMAIL: privateEmail,
    GIT_COMMITTER_NAME: "Private Committer",
    GIT_COMMITTER_EMAIL: privateEmail,
  };
  const commitResult = run("git", ["commit", "--quiet", "-m", "historical fixture"], repositoryPath, commitEnvironment);
  assert.equal(commitResult.status, 0, "fixture commit failed without exposing its stderr");
  runGit(repositoryPath, "branch", `private/${internalHost}`);
  rmSync(join(repositoryPath, "historical.txt"));
  commitAll(repositoryPath, "remove historical fixture");

  const result = runScanner(repositoryPath);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /history:.*:author/);
  assert.match(result.stderr, /history:.*:committer/);
  assert.match(result.stderr, /\[ip-address]/);
  assert.match(result.stderr, /\[internal-host]/);
  assert.doesNotMatch(result.stderr, new RegExp(privateEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(result.stderr, new RegExp(internalIp.replaceAll(".", "\\.")));
});
