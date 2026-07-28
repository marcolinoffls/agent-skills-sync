/**
 * What it does: Scans the current Git worktree and every reachable Git object for private data before publication.
 * Where used: Release checks and local `node scripts/privacy-scan.mjs` runs.
 * Connections: Uses only Node.js built-ins and the local Git executable.
 * Tables: Not applicable.
 * Date: 26/07/2026
 */

import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const MAX_GIT_OUTPUT_BYTES = 512 * 1024 * 1024;
const SAFE_EMAIL_DOMAINS = new Set(["example.com", "example.org", "example.net", "example.invalid"]);
const SAFE_EMAIL_ADDRESSES = new Set(["support@github.com"]);
const SAFE_USER_NAMES = new Set(["user", "username", "example", "demo", "test", "runner", "runneradmin"]);

const SECRET_RULES = [
  {
    id: "private-key",
    message: "Private key material detected.",
    pattern: /-----BEGIN\s+(?:RSA\s+|EC\s+|DSA\s+|OPENSSH\s+|PGP\s+)?PRIVATE KEY-----/g,
  },
  {
    id: "github-token",
    message: "GitHub token-shaped value detected.",
    pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  },
  {
    id: "gitlab-token",
    message: "GitLab token-shaped value detected.",
    pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: "aws-access-key",
    message: "AWS access key-shaped value detected.",
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    id: "slack-token",
    message: "Slack token-shaped value detected.",
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g,
  },
  {
    id: "credential-assignment",
    message: "Credential-like assignment detected.",
    pattern: /\b(?:api[_-]?key|client[_-]?secret|secret|access[_-]?token|refresh[_-]?token|password|passwd|service[_-]?role(?:[_-]?key)?)\b\s*[:=]\s*["'`]?([^\s"'`,;]{8,})/gi,
    valueGroup: 1,
  },
];

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})\b/gi;
const WINDOWS_USER_PATH_PATTERN = /\b[A-Za-z]:[\\/]+Users[\\/]+([^\\/\s"'`<>]+)/gi;
const UNIX_USER_PATH_PATTERN = /(?:^|[\s"'`(])\/(?:Users|home)\/([^/\s"'`<>]+)/gim;
const IPV4_PATTERN = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g;
const INTERNAL_HOST_PATTERNS = [
  /\b[a-z0-9][a-z0-9-]*[-.](?:internal|private|prod|production|staging)[-.][a-z0-9][a-z0-9-]*\b/gi,
  /\b[a-z0-9-]+\.(?:internal|local|lan|corp)\b/gi,
];

function runGit(repositoryRoot, argumentsList, options = {}) {
  const result = spawnSync("git", ["-C", repositoryRoot, ...argumentsList], {
    encoding: options.binary ? null : "utf8",
    input: options.input,
    maxBuffer: MAX_GIT_OUTPUT_BYTES,
    windowsHide: true,
  });

  // Git diagnostics may themselves contain private paths, so operational errors never echo stderr.
  if (result.error || result.status !== 0) {
    throw new Error(`Git command failed: git ${argumentsList[0]}.`);
  }

  return result.stdout;
}

function isPlaceholder(value) {
  const normalizedValue = value.trim().replace(/^["'`]|["'`]$/g, "").toLowerCase();

  // Documentation placeholders must remain usable without weakening checks for real test-mode credentials.
  return (
    normalizedValue.length === 0 ||
    /^<[^>]+>$/.test(normalizedValue) ||
    /^\$\{[^}]+}$/.test(normalizedValue) ||
    /^(?:process|deno)\.env\b/.test(normalizedValue) ||
    /^(?:your|replace|redacted|placeholder|example|sample|dummy|fake|not[-_]?real)(?:[-_].*)?$/.test(normalizedValue) ||
    /^(?:x+|\*+)$/.test(normalizedValue)
  );
}

function isSafeEmail(emailAddress, domain) {
  const normalizedAddress = emailAddress.toLowerCase();
  return normalizedAddress.includes("noreply")
    || SAFE_EMAIL_ADDRESSES.has(normalizedAddress)
    || SAFE_EMAIL_DOMAINS.has(domain.toLowerCase());
}

function isSafeUserName(userName) {
  const normalizedUserName = userName.toLowerCase().replace(/[<>%{}$]/g, "");
  return SAFE_USER_NAMES.has(normalizedUserName) || isPlaceholder(userName);
}

function isSafeIpAddress(ipAddress) {
  const octets = ipAddress.split(".").map(Number);

  // Loopback, bind-all, broadcast, and RFC documentation ranges do not identify private infrastructure.
  return (
    octets[0] === 127 ||
    ipAddress === "0.0.0.0" ||
    ipAddress === "255.255.255.255" ||
    (octets[0] === 192 && octets[1] === 0 && octets[2] === 2) ||
    (octets[0] === 198 && octets[1] === 51 && octets[2] === 100) ||
    (octets[0] === 203 && octets[1] === 0 && octets[2] === 113)
  );
}

function lineNumberAt(text, characterIndex) {
  let lineNumber = 1;
  for (let index = 0; index < characterIndex; index += 1) {
    if (text.charCodeAt(index) === 10) lineNumber += 1;
  }
  return lineNumber;
}

function addFinding(findings, findingKeys, finding) {
  const findingKey = `${finding.category}\0${finding.location}\0${finding.line ?? 0}\0${finding.message}`;
  if (findingKeys.has(findingKey)) return;
  findingKeys.add(findingKey);
  findings.push(finding);
}

function scanText(text, location, findings, findingKeys) {
  for (const rule of SECRET_RULES) {
    rule.pattern.lastIndex = 0;
    for (const match of text.matchAll(rule.pattern)) {
      const candidateValue = rule.valueGroup ? match[rule.valueGroup] : "";
      if (rule.valueGroup && isPlaceholder(candidateValue)) continue;
      addFinding(findings, findingKeys, {
        category: "secret",
        location,
        line: lineNumberAt(text, match.index),
        message: rule.message,
      });
    }
  }

  EMAIL_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(EMAIL_PATTERN)) {
    if (isSafeEmail(match[0], match[1])) continue;
    addFinding(findings, findingKeys, {
      category: "email",
      location,
      line: lineNumberAt(text, match.index),
      message: "Non-noreply email address detected.",
    });
  }

  for (const pattern of [WINDOWS_USER_PATH_PATTERN, UNIX_USER_PATH_PATTERN]) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      if (isSafeUserName(match[1])) continue;
      addFinding(findings, findingKeys, {
        category: "user-path",
        location,
        line: lineNumberAt(text, match.index),
        message: "Absolute user-specific path detected.",
      });
    }
  }

  IPV4_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(IPV4_PATTERN)) {
    if (isSafeIpAddress(match[0])) continue;
    addFinding(findings, findingKeys, {
      category: "ip-address",
      location,
      line: lineNumberAt(text, match.index),
      message: "Non-documentation IP address detected.",
    });
  }

  // Generic environment markers and role-number-region shapes catch private hosts without publishing local names.
  for (const pattern of INTERNAL_HOST_PATTERNS) {
    pattern.lastIndex = 0;
    for (const match of text.matchAll(pattern)) {
      addFinding(findings, findingKeys, {
        category: "internal-host",
        location,
        line: lineNumberAt(text, match.index),
        message: "Internal host-shaped name detected.",
      });
    }
  }
}

function scanBuffer(buffer, location, findings, findingKeys) {
  // Binary files are skipped because decoding arbitrary bytes creates noisy credential false positives.
  if (buffer.subarray(0, 8192).includes(0)) return;
  scanText(buffer.toString("utf8"), location, findings, findingKeys);
}

function scanWorktree(repositoryRoot, findings, findingKeys) {
  const listedFiles = runGit(repositoryRoot, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]);
  const relativePaths = listedFiles.split("\0").filter(Boolean).sort();
  const rootPrefix = `${resolve(repositoryRoot)}${sep}`;

  for (const relativePath of relativePaths) {
    const absolutePath = resolve(repositoryRoot, relativePath);

    // A listed path must stay below the repository root; otherwise reading it could leak an unrelated file.
    if (absolutePath !== resolve(repositoryRoot) && !absolutePath.startsWith(rootPrefix)) {
      addFinding(findings, findingKeys, {
        category: "path-traversal",
        location: "worktree entry",
        message: "Worktree path escapes the repository root.",
      });
      continue;
    }

    let fileStatus;
    try {
      fileStatus = lstatSync(absolutePath);
    } catch {
      continue;
    }

    // Reading the link text instead of its target prevents the scanner from leaving repository scope.
    const content = fileStatus.isSymbolicLink()
      ? Buffer.from(readlinkSync(absolutePath), "utf8")
      : fileStatus.isFile()
        ? readFileSync(absolutePath)
        : null;
    if (content) scanBuffer(content, `worktree:${relativePath}`, findings, findingKeys);
  }
}

function scanCommitMetadata(repositoryRoot, findings, findingKeys) {
  const logOutput = runGit(repositoryRoot, ["log", "--all", "--format=%H%x1f%ae%x1f%ce%x1f%B%x1e"]);

  for (const record of logOutput.split("\x1e").filter(Boolean)) {
    const [rawCommitHash, authorEmail = "", committerEmail = "", ...messageParts] = record.split("\x1f");
    const commitHash = rawCommitHash.trim().slice(0, 12);

    for (const [role, emailAddress] of [["author", authorEmail], ["committer", committerEmail]]) {
      const match = emailAddress.trim().match(/^.+@(.+)$/);
      if (!match || isSafeEmail(emailAddress.trim(), match[1])) continue;
      addFinding(findings, findingKeys, {
        category: "email",
        location: `history:${commitHash}:${role}`,
        message: `Non-noreply ${role} email detected.`,
      });
    }

    scanText(messageParts.join("\x1f"), `history:${commitHash}:message`, findings, findingKeys);
  }
}

function scanRefs(repositoryRoot, findings, findingKeys) {
  const refs = runGit(repositoryRoot, ["for-each-ref", "--format=%(refname)"]).split(/\r?\n/).filter(Boolean);
  refs.forEach((refName, index) => scanText(refName, `git-ref:${index + 1}`, findings, findingKeys));
}

function parseReachableObjects(repositoryRoot) {
  const objectLines = runGit(repositoryRoot, ["rev-list", "--objects", "--all"]).split(/\r?\n/).filter(Boolean);
  const objectsById = new Map();

  for (const line of objectLines) {
    const separatorIndex = line.indexOf(" ");
    const objectId = separatorIndex === -1 ? line : line.slice(0, separatorIndex);
    const objectPath = separatorIndex === -1 ? "" : line.slice(separatorIndex + 1);
    if (!objectsById.has(objectId)) objectsById.set(objectId, objectPath);
  }

  return [...objectsById].map(([objectId, objectPath]) => ({ objectId, objectPath }));
}

function scanReachableBlobs(repositoryRoot, findings, findingKeys) {
  const reachableObjects = parseReachableObjects(repositoryRoot);
  if (reachableObjects.length === 0) return;

  const batchInput = `${reachableObjects.map(({ objectId }) => objectId).join("\n")}\n`;
  const batchOutput = runGit(repositoryRoot, ["cat-file", "--batch"], { binary: true, input: batchInput });
  let outputOffset = 0;

  for (const reachableObject of reachableObjects) {
    const headerEnd = batchOutput.indexOf(10, outputOffset);
    if (headerEnd === -1) throw new Error("Git returned an incomplete object stream.");
    const header = batchOutput.subarray(outputOffset, headerEnd).toString("utf8");
    outputOffset = headerEnd + 1;

    if (header.endsWith(" missing")) continue;
    const [, objectType, objectSizeText] = header.split(" ");
    const objectSize = Number(objectSizeText);
    if (!Number.isSafeInteger(objectSize) || objectSize < 0 || outputOffset + objectSize > batchOutput.length) {
      throw new Error("Git returned an invalid object stream.");
    }

    const objectContent = batchOutput.subarray(outputOffset, outputOffset + objectSize);
    outputOffset += objectSize + 1;
    if (objectType !== "blob") continue;

    const safeObjectPath = reachableObject.objectPath || "unnamed-blob";
    scanBuffer(objectContent, `git-blob:${safeObjectPath}`, findings, findingKeys);
  }
}

export function scanRepository(repositoryPath = process.cwd()) {
  const requestedRoot = resolve(repositoryPath);
  const repositoryRoot = resolve(runGit(requestedRoot, ["rev-parse", "--show-toplevel"]).trim());
  const findings = [];
  const findingKeys = new Set();

  scanWorktree(repositoryRoot, findings, findingKeys);
  scanCommitMetadata(repositoryRoot, findings, findingKeys);
  scanRefs(repositoryRoot, findings, findingKeys);
  scanReachableBlobs(repositoryRoot, findings, findingKeys);

  return { repositoryRoot, findings };
}

function parseArguments(argumentsList) {
  let repositoryPath = process.cwd();

  for (let index = 0; index < argumentsList.length; index += 1) {
    const argument = argumentsList[index];
    if (argument === "--repo") {
      if (!argumentsList[index + 1]) throw new Error("The --repo option requires a path.");
      repositoryPath = argumentsList[index + 1];
      index += 1;
      continue;
    }
    if (argument === "--help" || argument === "-h") return { help: true, repositoryPath };
    // Unknown arguments are not echoed because operators sometimes paste credential-bearing values by mistake.
    throw new Error("Unknown option provided.");
  }

  return { help: false, repositoryPath };
}

function printFindings(findings) {
  console.error(`Privacy scan failed with ${findings.length} potential issue(s).`);
  for (const finding of findings) {
    const lineSuffix = finding.line ? `:${finding.line}` : "";
    console.error(`- [${finding.category}] ${finding.location}${lineSuffix} - ${finding.message}`);
  }
  console.error("No matched secret values were printed. Review each location locally.");
}

function runCli() {
  try {
    const options = parseArguments(process.argv.slice(2));
    if (options.help) {
      console.log("Usage: node scripts/privacy-scan.mjs [--repo <path>]");
      return;
    }

    const result = scanRepository(options.repositoryPath);
    if (result.findings.length > 0) {
      printFindings(result.findings);
      process.exitCode = 1;
      return;
    }
    console.log("Privacy scan passed: no private data patterns were found.");
  } catch (error) {
    console.error(`Privacy scan could not complete: ${error.message}`);
    process.exitCode = 2;
  }
}

const isMainModule = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) runCli();
