/**
 * What it does: Creates, validates, loads, and atomically updates local user configuration and state.
 * Where used: Every CLI command and the public library API.
 * Connections: constants.js, paths.js, path-safety.js, and fs-utils.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

import path from "node:path";
import os from "node:os";
import { mkdir } from "node:fs/promises";
import {
  CONFIG_SCHEMA_VERSION,
  SOURCE_TYPES,
  STATE_SCHEMA_VERSION
} from "./constants.js";
import { ValidationError } from "./errors.js";
import { assertSafeSegment, resolveInside } from "./path-safety.js";
import { pathExists, readJson, writeJsonAtomic } from "./fs-utils.js";

export function createDefaultConfig() {
  return {
    version: CONFIG_SCHEMA_VERSION,
    discovery: { enabled: true },
    prefixes: {},
    sources: [],
    agents: []
  };
}

export function createDefaultState() {
  return { version: STATE_SCHEMA_VERSION, entries: [] };
}

export function expandHomePath(value, homeDirectory = os.homedir()) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new ValidationError("A filesystem path must be a non-empty string.");
  }
  if (value === "~") return path.resolve(homeDirectory);
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.resolve(homeDirectory, value.slice(2));
  }
  return path.resolve(value);
}

export function validateSlug(value, label = "identifier") {
  assertSafeSegment(value, label);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value)) {
    throw new ValidationError(`${label} must use lowercase letters, numbers, and single hyphens.`);
  }
  return value;
}

function validateSource(source, homeDirectory) {
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new ValidationError("Each source must be an object.");
  }
  const id = validateSlug(source.id, "source id");
  if (!SOURCE_TYPES.includes(source.type ?? "auto")) {
    throw new ValidationError(`Source ${id} has an unsupported type.`);
  }
  const type = source.type ?? "auto";
  const prefix = source.prefix === undefined ? id : validateSlug(source.prefix, `source ${id} prefix`);
  const includes = source.includes ?? [];
  if (!Array.isArray(includes) || includes.some((item) => typeof item !== "string" || item.trim() === "")) {
    throw new ValidationError(`Source ${id} includes must be non-empty strings.`);
  }
  if (type === "markdown-profile" && includes.length === 0) {
    throw new ValidationError(`Markdown profile source ${id} requires at least one explicit include.`);
  }
  for (const include of includes) {
    if (path.isAbsolute(include) || include.split(/[\\/]/u).includes("..")) {
      throw new ValidationError(`Source ${id} include must stay inside its source directory.`);
    }
  }
  if (source.updater !== undefined) {
    throw new ValidationError(
      `Source ${id} must be refreshed outside this tool; executable updater commands are not supported.`
    );
  }
  return {
    id,
    path: expandHomePath(source.path, homeDirectory),
    type,
    prefix,
    includes: [...includes]
  };
}

function validateAgent(agent, homeDirectory) {
  if (!agent || typeof agent !== "object" || Array.isArray(agent)) {
    throw new ValidationError("Each agent must be an object.");
  }
  const id = validateSlug(agent.id, "agent id");
  const root = expandHomePath(agent.root, homeDirectory);
  const skillsPath = agent.skillsPath ?? "skills";
  const format = agent.format ?? "skill-directory";
  if (!["skill-directory", "flat-markdown"].includes(format)) {
    throw new ValidationError(`Agent ${id} has an unsupported destination format.`);
  }
  resolveInside(root, skillsPath, `Agent ${id} skills path`);
  return { id, root, skillsPath, format };
}

export function validateConfig(rawConfig, { homeDirectory = os.homedir() } = {}) {
  if (!rawConfig || typeof rawConfig !== "object" || Array.isArray(rawConfig)) {
    throw new ValidationError("Configuration must be a JSON object.");
  }
  if (rawConfig.version !== CONFIG_SCHEMA_VERSION) {
    throw new ValidationError(`Unsupported configuration version: ${rawConfig.version}.`);
  }
  const rawSources = rawConfig.sources ?? [];
  const rawAgents = rawConfig.agents ?? [];
  if (!Array.isArray(rawSources) || !Array.isArray(rawAgents)) {
    throw new ValidationError("Configuration sources and agents must be arrays.");
  }
  const sources = rawSources.map((source) => validateSource(source, homeDirectory));
  const agents = rawAgents.map((agent) => validateAgent(agent, homeDirectory));
  const duplicateSource = sources.find((item, index) => sources.findIndex(({ id }) => id === item.id) !== index);
  const duplicateAgent = agents.find((item, index) => agents.findIndex(({ id }) => id === item.id) !== index);
  if (duplicateSource) throw new ValidationError(`Duplicate source id: ${duplicateSource.id}.`);
  if (duplicateAgent) throw new ValidationError(`Duplicate agent id: ${duplicateAgent.id}.`);

  const prefixes = rawConfig.prefixes ?? {};
  if (!prefixes || typeof prefixes !== "object" || Array.isArray(prefixes)) {
    throw new ValidationError("Configuration prefixes must be an object.");
  }
  const validatedPrefixes = {};
  for (const [origin, prefix] of Object.entries(prefixes)) {
    if (origin.trim() === "" || /[\u0000-\u001f]/u.test(origin)) {
      throw new ValidationError("Prefix origin keys must be non-empty printable strings.");
    }
    validatedPrefixes[origin] = validateSlug(prefix, `prefix for ${origin}`);
  }

  return {
    version: CONFIG_SCHEMA_VERSION,
    discovery: { enabled: rawConfig.discovery?.enabled !== false },
    prefixes: validatedPrefixes,
    sources,
    agents
  };
}

export function validateState(rawState) {
  if (!rawState || rawState.version !== STATE_SCHEMA_VERSION || !Array.isArray(rawState.entries)) {
    throw new ValidationError("State file has an unsupported or invalid schema.");
  }
  return {
    version: STATE_SCHEMA_VERSION,
    entries: rawState.entries.map((entry) => ({ ...entry }))
  };
}

export async function initializeFiles(appPaths) {
  await mkdir(appPaths.appDirectory, { recursive: true });
  const created = [];
  if (!(await pathExists(appPaths.configPath))) {
    await writeJsonAtomic(appPaths.configPath, createDefaultConfig());
    created.push(appPaths.configPath);
  }
  if (!(await pathExists(appPaths.statePath))) {
    await writeJsonAtomic(appPaths.statePath, createDefaultState());
    created.push(appPaths.statePath);
  }
  return created;
}

export async function loadConfig(appPaths, options = {}) {
  if (!(await pathExists(appPaths.configPath))) {
    throw new ValidationError("Configuration not found. Run `agent-skills-sync init` first.");
  }
  return validateConfig(await readJson(appPaths.configPath), options);
}

export async function loadState(appPaths) {
  if (!(await pathExists(appPaths.statePath))) return createDefaultState();
  return validateState(await readJson(appPaths.statePath));
}

export async function saveConfig(appPaths, config) {
  await writeJsonAtomic(appPaths.configPath, config);
}

export async function saveState(appPaths, state) {
  await writeJsonAtomic(appPaths.statePath, state);
}
