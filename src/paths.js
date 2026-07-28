/**
 * What it does: Resolves stable configuration, state, and lock paths below a selected home directory.
 * Where used: CLI bootstrap and tests that inject a disposable home directory.
 * Connections: constants.js and config.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

import path from "node:path";
import os from "node:os";
import {
  CONFIG_DIRECTORY_NAME,
  CONFIG_FILE_NAME,
  LOCK_FILE_NAME,
  STATE_FILE_NAME
} from "./constants.js";

export function resolveAppPaths({ homeDirectory = os.homedir(), configPath } = {}) {
  const appDirectory = configPath
    ? path.dirname(path.resolve(configPath))
    : path.join(path.resolve(homeDirectory), CONFIG_DIRECTORY_NAME);

  return Object.freeze({
    appDirectory,
    configPath: configPath
      ? path.resolve(configPath)
      : path.join(appDirectory, CONFIG_FILE_NAME),
    statePath: path.join(appDirectory, STATE_FILE_NAME),
    lockPath: path.join(appDirectory, LOCK_FILE_NAME)
  });
}
