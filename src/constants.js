/**
 * What it does: Defines stable schema versions, filenames, and supported adapter identifiers.
 * Where used: Every CLI and library module that reads configuration or state.
 * Connections: config.js, paths.js, sources.js, agents.js, and apply.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

export const CONFIG_DIRECTORY_NAME = ".agent-skills-sync";
export const CONFIG_FILE_NAME = "config.json";
export const STATE_FILE_NAME = "state.json";
export const LOCK_FILE_NAME = ".lock";
export const CONFIG_SCHEMA_VERSION = 1;
export const STATE_SCHEMA_VERSION = 1;
export const MANAGER_ID = "agent-skills-sync";

export const SOURCE_TYPES = Object.freeze([
  "auto",
  "native-skill",
  "multi-skill",
  "markdown-profile",
  "skills-lock"
]);

export const IGNORED_DIRECTORY_NAMES = Object.freeze([
  ".git",
  ".hg",
  ".svn",
  "node_modules"
]);

export const IGNORED_MARKDOWN_BASENAMES = Object.freeze([
  "readme.md",
  "changelog.md",
  "contributing.md",
  "license.md",
  "security.md"
]);
