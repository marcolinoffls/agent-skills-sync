/**
 * What it does: Serializes local mutations with an exclusive, process-owned lock file.
 * Where used: init, configuration changes, update, and sync.
 * Connections: paths.js, errors.js, and cli.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

import { mkdir, open, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { LockError } from "./errors.js";

export async function acquireLock(lockPath) {
  await mkdir(path.dirname(lockPath), { recursive: true });
  let handle;
  try {
    handle = await open(lockPath, "wx", 0o600);
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    let owner = "unknown";
    try {
      owner = (await readFile(lockPath, "utf8")).trim() || "unknown";
    } catch {
      // The owner is diagnostic only; lock acquisition must still fail closed.
    }
    throw new LockError("Another agent-skills-sync operation is already active.", { owner });
  }
  await handle.writeFile(`${process.pid}\n`, "utf8");
  await handle.sync();

  let released = false;
  return async function releaseLock() {
    if (released) return;
    released = true;
    await handle.close();
    await rm(lockPath, { force: true });
  };
}

export async function withLock(lockPath, operation) {
  const release = await acquireLock(lockPath);
  try {
    return await operation();
  } finally {
    await release();
  }
}
