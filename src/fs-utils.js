/**
 * What it does: Provides portable, atomic JSON writes and guarded filesystem helpers.
 * Where used: Configuration, state, source scanning, and transactional synchronization.
 * Connections: config.js, hash.js, sources.js, lock.js, and apply.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

import path from "node:path";
import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";

const DEFAULT_FILE_SYSTEM = { mkdir, open, rename, rm, stat };

async function pathExistsWith(fileSystem, filePath) {
  try {
    await fileSystem.stat(filePath);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

export async function pathExists(filePath) {
  return pathExistsWith(DEFAULT_FILE_SYSTEM, filePath);
}
export async function readJson(filePath) {
  const text = await readFile(filePath, "utf8");
  return JSON.parse(text);
}

export async function writeJsonAtomic(
  filePath,
  value,
  { fileSystem = DEFAULT_FILE_SYSTEM, createId = randomUUID } = {}
) {
  const parentDirectory = path.dirname(filePath);
  await fileSystem.mkdir(parentDirectory, { recursive: true });
  const temporaryPath = path.join(
    parentDirectory,
    `.${path.basename(filePath)}.${process.pid}.${createId()}.tmp`
  );
  const handle = await fileSystem.open(temporaryPath, "wx", 0o600);

  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }

  try {
    await fileSystem.rename(temporaryPath, filePath);
    return { cleanupWarnings: [] };
  } catch (error) {
    // Windows does not replace an existing file with rename, so retain a recoverable backup.
    if (error?.code !== "EEXIST" && error?.code !== "EPERM") {
      await fileSystem.rm(temporaryPath, { force: true });
      throw error;
    }

    const backupPath = `${filePath}.${createId()}.backup`;
    let originalMoved = false;
    try {
      if (await pathExistsWith(fileSystem, filePath)) {
        await fileSystem.rename(filePath, backupPath);
        originalMoved = true;
      }
      await fileSystem.rename(temporaryPath, filePath);
    } catch (replacementError) {
      let restoreError;
      if (originalMoved && !(await pathExistsWith(fileSystem, filePath))) {
        try {
          await fileSystem.rename(backupPath, filePath);
        } catch (errorDuringRestore) {
          restoreError = errorDuringRestore;
        }
      }
      await fileSystem.rm(temporaryPath, { force: true }).catch(() => undefined);
      if (restoreError) {
        throw new Error("Atomic JSON replacement failed and its original backup could not be restored.", {
          cause: replacementError
        });
      }
      throw replacementError;
    }

    const cleanupWarnings = [];
    if (originalMoved) {
      // Once the new file is installed, backup cleanup is not allowed to report a false write failure.
      await fileSystem.rm(backupPath, { force: true }).catch(() => cleanupWarnings.push(backupPath));
    }
    return { cleanupWarnings };
  }
}
