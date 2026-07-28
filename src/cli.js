#!/usr/bin/env node
/**
 * What it does: Implements the passive-install, preview-first command-line interface.
 * Where used: The `agent-skills-sync` executable declared in package.json.
 * Connections: config.js, planner.js, apply.js, updater.js, agents.js, onboarding.js, and lock.js.
 * Tables: None.
 * Date: 2026-07-27.
 */

import os from "node:os";
import path from "node:path";
import process from "node:process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { applyPlan } from "./apply.js";
import { discoverAgents } from "./agents.js";
import {
  initializeFiles,
  createDefaultConfig,
  loadConfig,
  loadState,
  saveConfig,
  saveState,
  validateConfig,
  validateSlug
} from "./config.js";
import { AgentSkillsSyncError, ConflictError, ValidationError } from "./errors.js";
import { withLock } from "./lock.js";
import {
  addOnboardingSource,
  buildOnboardingPlan,
  inspectOnboardingConfiguration,
  managedOnboardingSourcePath,
  ONBOARDING_SOURCE_ID,
  refreshManagedOnboardingSource,
  renderOnboarding
} from "./onboarding.js";
import { resolveAppPaths } from "./paths.js";
import { buildPlan, serializePlan } from "./planner.js";
import { updateSources } from "./updater.js";
import { pathExists } from "./fs-utils.js";

const HELP_TEXT = `agent-skills-sync

Usage:
  agent-skills-sync init [--home <path>] [--config <file>]
  agent-skills-sync add source <id> <path> [--type <type>] [--prefix <prefix>]
      [--include <glob>...]
  agent-skills-sync add agent <id> <root> [--skills-path <relative-path>]
      [--format skill-directory|flat-markdown]
  agent-skills-sync remove source|agent <id>
  agent-skills-sync set-prefix <origin> <prefix>
  agent-skills-sync plan|sync|doctor|list [--json]
  agent-skills-sync update [source-id] [--json]
  agent-skills-sync onboarding [prompt] [--format prompt|markdown|json]
  agent-skills-sync onboarding plan|status [--json]
  agent-skills-sync onboarding apply --yes [--json]

Source types: auto, native-skill, multi-skill, markdown-profile, skills-lock

Installation never runs init, update, or sync. Review plan before sync.`;

function extractGlobalOptions(argumentsList) {
  const remaining = [];
  const options = { json: false, homeDirectory: os.homedir(), configPath: undefined };
  for (let index = 0; index < argumentsList.length; index += 1) {
    const argument = argumentsList[index];
    if (argument === "--json") {
      options.json = true;
    } else if (argument === "--home" || argument === "--config") {
      const value = argumentsList[index + 1];
      if (!value) throw new ValidationError(`${argument} requires a path.`);
      if (argument === "--home") options.homeDirectory = path.resolve(value);
      else options.configPath = path.resolve(value);
      index += 1;
    } else {
      remaining.push(argument);
    }
  }
  return { options, remaining };
}

function consumeOptions(argumentsList, definitions) {
  const positionals = [];
  const values = {};
  for (let index = 0; index < argumentsList.length; index += 1) {
    const argument = argumentsList[index];
    if (!argument.startsWith("--")) {
      positionals.push(argument);
      continue;
    }
    const equalsIndex = argument.indexOf("=");
    const optionName = equalsIndex === -1 ? argument : argument.slice(0, equalsIndex);
    const definition = definitions[optionName];
    if (!definition) throw new ValidationError(`Unknown option: ${optionName}.`);
    const inlineValue = equalsIndex === -1 ? undefined : argument.slice(equalsIndex + 1);
    if (definition.boolean) {
      if (inlineValue !== undefined) throw new ValidationError(`${optionName} does not accept a value.`);
      if (values[definition.name] !== undefined) throw new ValidationError(`${argument} may be provided only once.`);
      values[definition.name] = true;
      continue;
    }
    const value = inlineValue ?? argumentsList[index + 1];
    if (value === undefined || value === "" || (inlineValue === undefined && value.startsWith("--"))) {
      throw new ValidationError(`${optionName} requires a value. Use ${optionName}=<value> when the value begins with --.`);
    }
    if (inlineValue === undefined) index += 1;
    if (definition.multiple) {
      values[definition.name] ??= [];
      values[definition.name].push(value);
    } else {
      if (values[definition.name] !== undefined) throw new ValidationError(`${argument} may be provided only once.`);
      values[definition.name] = value;
    }
  }
  return { positionals, values };
}

function print(value, json) {
  if (json) console.log(JSON.stringify(value, null, 2));
  else if (typeof value === "string") console.log(value);
  else console.log(JSON.stringify(value, null, 2));
}

function humanPlan(serialized) {
  const lines = [
    `Agents: ${serialized.agents.filter(({ available }) => available).length} available`,
    `Skills: ${serialized.skills.length}`,
    `Changes: ${serialized.changes}`,
    `Conflicts: ${serialized.conflicts}`
  ];
  for (const action of serialized.actions) {
    lines.push(`- ${action.type.toUpperCase()} ${action.outputName ?? ""} -> ${action.destination}${action.reason ? ` (${action.reason})` : ""}`);
  }
  if (serialized.actions.length === 0) lines.push("Everything is already synchronized.");
  return lines.join("\n");
}

async function loadRuntime(appPaths, homeDirectory) {
  const [config, state] = await Promise.all([
    loadConfig(appPaths, { homeDirectory }),
    loadState(appPaths)
  ]);
  return { config, state };
}

async function commandInit(appPaths, options) {
  const created = await withLock(appPaths.lockPath, () => initializeFiles(appPaths));
  print(options.json ? { created } : created.length ? `Initialized ${created.length} local metadata file(s).` : "Already initialized.", options.json);
}

async function commandAdd(appPaths, homeDirectory, argumentsList, options) {
  const kind = argumentsList[0];
  await withLock(appPaths.lockPath, async () => {
    const config = await loadConfig(appPaths, { homeDirectory });
    if (kind === "source") {
      const parsed = consumeOptions(argumentsList.slice(1), {
        "--type": { name: "type" },
        "--prefix": { name: "prefix" },
        "--include": { name: "includes", multiple: true }
      });
      if (parsed.positionals.length !== 2) throw new ValidationError("add source requires <id> and <path>.");
      const [id, sourcePath] = parsed.positionals;
      if (config.sources.some((source) => source.id === id)) throw new ConflictError(`Source ${id} already exists.`);
      config.sources.push({
        id,
        path: sourcePath,
        type: parsed.values.type ?? "auto",
        prefix: parsed.values.prefix ?? id,
        includes: parsed.values.includes ?? []
      });
    } else if (kind === "agent") {
      const parsed = consumeOptions(argumentsList.slice(1), {
        "--skills-path": { name: "skillsPath" },
        "--format": { name: "format" }
      });
      if (parsed.positionals.length !== 2) throw new ValidationError("add agent requires <id> and <root>.");
      const [id, root] = parsed.positionals;
      if (config.agents.some((agent) => agent.id === id)) throw new ConflictError(`Agent ${id} already exists.`);
      config.agents.push({
        id,
        root,
        skillsPath: parsed.values.skillsPath ?? "skills",
        format: parsed.values.format ?? "skill-directory"
      });
    } else {
      throw new ValidationError("add requires source or agent.");
    }
    const validated = validateConfig(config, { homeDirectory });
    await saveConfig(appPaths, validated);
  });
  print(options.json ? { added: kind } : `${kind} added. Run plan before sync.`, options.json);
}

async function commandRemove(appPaths, homeDirectory, argumentsList, options) {
  const [kind, id, ...extra] = argumentsList;
  if (!['source', 'agent'].includes(kind) || !id || extra.length) throw new ValidationError("remove requires source|agent <id>.");
  await withLock(appPaths.lockPath, async () => {
    const config = await loadConfig(appPaths, { homeDirectory });
    const collection = kind === "source" ? config.sources : config.agents;
    const index = collection.findIndex((entry) => entry.id === id);
    if (index === -1) throw new ValidationError(`Unknown ${kind}: ${id}.`);
    collection.splice(index, 1);
    await saveConfig(appPaths, config);
  });
  print(options.json ? { removed: kind, id } : `${kind} removed from configuration. Run plan to review cleanup.`, options.json);
}

async function commandSetPrefix(appPaths, homeDirectory, argumentsList, options) {
  if (argumentsList.length !== 2) throw new ValidationError("set-prefix requires <origin> <prefix>.");
  const [origin, prefix] = argumentsList;
  validateSlug(prefix, "prefix");
  await withLock(appPaths.lockPath, async () => {
    const config = await loadConfig(appPaths, { homeDirectory });
    config.prefixes[origin] = prefix;
    await saveConfig(appPaths, validateConfig(config, { homeDirectory }));
  });
  print(options.json ? { origin, prefix } : `Prefix set for ${origin}. Run plan before sync.`, options.json);
}

async function createPlan(appPaths, homeDirectory) {
  const { config, state } = await loadRuntime(appPaths, homeDirectory);
  const plan = await buildPlan({ config, state, homeDirectory });
  return { config, state, plan };
}

async function commandPlan(appPaths, homeDirectory, options) {
  const { plan } = await createPlan(appPaths, homeDirectory);
  const serialized = serializePlan(plan);
  print(options.json ? serialized : humanPlan(serialized), options.json);
  if (plan.conflicts.length) process.exitCode = 2;
}

async function commandSync(appPaths, homeDirectory, options) {
  const result = await withLock(appPaths.lockPath, async () => {
    const { state, plan } = await createPlan(appPaths, homeDirectory);
    const applied = await applyPlan({
      plan,
      state,
      saveState: (nextState) => saveState(appPaths, nextState)
    });
    return { plan: serializePlan(plan), ...applied };
  });
  print(options.json ? result : `Applied ${result.applied} filesystem change(s); forgot ${result.forgotten} missing entry or entries.`, options.json);
}

async function commandUpdate(appPaths, homeDirectory, argumentsList, options) {
  if (argumentsList.length > 1) throw new ValidationError("update accepts at most one source id.");
  const result = await withLock(appPaths.lockPath, async () => {
    const { config } = await loadRuntime(appPaths, homeDirectory);
    const updates = await updateSources(config.sources, argumentsList[0]);
    const { plan } = await createPlan(appPaths, homeDirectory);
    return { updates, plan: serializePlan(plan) };
  });
  print(
    options.json
      ? result
      : `${result.updates.length} local source(s) selected.\n${humanPlan(result.plan)}\nReview this plan; update never fetches, executes source code, or runs sync.`,
    options.json
  );
  if (result.plan.conflicts) process.exitCode = 2;
}

async function commandDoctor(appPaths, homeDirectory, options) {
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  const { plan } = await createPlan(appPaths, homeDirectory);
  const result = {
    ok: nodeMajor >= 22 && plan.conflicts.length === 0,
    node: process.versions.node,
    availableAgents: plan.agents.filter(({ available }) => available).length,
    unavailableAgents: plan.unavailableAgents.map(({ id }) => id),
    skills: plan.units.length,
    conflicts: plan.conflicts.length
  };
  print(options.json ? result : [
    `Node.js: ${result.node} (${nodeMajor >= 22 ? "supported" : "unsupported"})`,
    `Agents: ${result.availableAgents} available, ${result.unavailableAgents.length} unavailable`,
    `Skills: ${result.skills}`,
    `Conflicts: ${result.conflicts}`,
    result.ok ? "Doctor passed." : "Doctor found issues; do not sync yet."
  ].join("\n"), options.json);
  if (!result.ok) process.exitCode = 2;
}

async function commandList(appPaths, homeDirectory, options) {
  const { config, state } = await loadRuntime(appPaths, homeDirectory);
  const agents = await discoverAgents({
    homeDirectory,
    configuredAgents: config.agents,
    discoveryEnabled: config.discovery.enabled
  });
  const result = {
    sources: config.sources,
    agents,
    managedEntries: state.entries.length,
    prefixes: config.prefixes
  };
  print(result, options.json);
}

async function loadOptionalOnboardingRuntime(appPaths, homeDirectory) {
  const config = await pathExists(appPaths.configPath)
    ? await loadConfig(appPaths, { homeDirectory })
    : createDefaultConfig();
  return { config, state: await loadState(appPaths) };
}

function onboardingStatusResult(config, plan, expectedSourcePath) {
  const serialized = serializePlan(plan);
  const configuration = inspectOnboardingConfiguration(config, expectedSourcePath);
  const pendingActions = serialized.actions;
  const detectedAgents = serialized.agents.filter(({ available }) => available).length;
  return {
    active: configuration.configured && detectedAgents > 0 && pendingActions.length === 0 && serialized.conflicts === 0,
    configured: configuration.configured,
    sourceConflict: configuration.conflict,
    detectedAgents,
    unavailableAgents: plan.unavailableAgents.map(({ id }) => id),
    pendingAgents: [...new Set(pendingActions.map(({ agentId }) => agentId))],
    conflicts: serialized.conflicts,
    plan: serialized
  };
}

async function commandOnboarding(appPaths, argumentsList, options) {
  const [requestedAction, ...actionArguments] = argumentsList;
  const action = requestedAction && !requestedAction.startsWith("--") ? requestedAction : "prompt";
  const rawOptions = action === "prompt" ? (action === requestedAction ? actionArguments : argumentsList) : actionArguments;

  if (action === "prompt") {
    const parsed = consumeOptions(rawOptions, { "--format": { name: "format" } });
    if (parsed.positionals.length > 0) throw new ValidationError("onboarding prompt accepts only --format.");
    // `--json` equivale ao formato JSON apenas no gerador de prompt, que permanece totalmente passivo.
    const format = options.json ? "json" : (parsed.values.format ?? "prompt");
    console.log(renderOnboarding(format));
    return;
  }

  if (!["plan", "status", "apply"].includes(action)) {
    throw new ValidationError("onboarding requires prompt, plan, status, or apply.");
  }
  const parsed = consumeOptions(rawOptions, { "--yes": { name: "approved", boolean: true } });
  if (parsed.positionals.length > 0) throw new ValidationError(`onboarding ${action} received unexpected arguments.`);
  if (action !== "apply" && parsed.values.approved) throw new ValidationError(`onboarding ${action} does not accept --yes.`);

  if (action === "apply") {
    // Exige confirmação na própria linha de comando para impedir ativação global acidental por um agente.
    if (!parsed.values.approved) throw new ValidationError("onboarding apply requires --yes after the plan is reviewed.");
    const result = await withLock(appPaths.lockPath, async () => {
      await initializeFiles(appPaths);
      const { config, state } = await loadOptionalOnboardingRuntime(appPaths, options.homeDirectory);
      const managedSourcePath = managedOnboardingSourcePath(appPaths.appDirectory);
      // Verifica a reserva do identificador antes de atualizar a cópia interna gerenciada.
      if (inspectOnboardingConfiguration(config, managedSourcePath).conflict) {
        throw new ConflictError(`Source id ${ONBOARDING_SOURCE_ID} is already used by another configuration.`);
      }
      const stableSourcePath = await refreshManagedOnboardingSource(appPaths.appDirectory);
      const sourceChange = addOnboardingSource(config, stableSourcePath);
      const plan = await buildOnboardingPlan({
        config: sourceChange.config,
        state,
        homeDirectory: options.homeDirectory,
        sourcePath: stableSourcePath
      });
      if (plan.conflicts.length > 0) {
        throw new ConflictError("Onboarding activation refused because the isolated plan contains conflicts.");
      }
      // Salva a fonte antes da cópia para que uma falha posterior permaneça visível e recuperável no próximo plano.
      if (sourceChange.changed) await saveConfig(appPaths, validateConfig(sourceChange.config, { homeDirectory: options.homeDirectory }));
      const applied = await applyPlan({
        plan,
        state,
        saveState: (nextState) => saveState(appPaths, nextState)
      });
      return { configured: true, sourceId: ONBOARDING_SOURCE_ID, plan: serializePlan(plan), ...applied };
    });
    print(options.json ? result : `Global onboarding activated with ${result.applied} filesystem change(s).`, options.json);
    return;
  }

  const { config, state } = await loadOptionalOnboardingRuntime(appPaths, options.homeDirectory);
  const configuredSourcePath = managedOnboardingSourcePath(appPaths.appDirectory);
  const sourceInspection = inspectOnboardingConfiguration(config, configuredSourcePath);
  if (sourceInspection.conflict) {
    throw new ConflictError(`Source id ${ONBOARDING_SOURCE_ID} is already used by another configuration.`);
  }
  const planSourcePath = sourceInspection.configured
    ? configuredSourcePath
    : undefined;
  const plan = await buildOnboardingPlan({
    config,
    state,
    homeDirectory: options.homeDirectory,
    ...(planSourcePath ? { sourcePath: planSourcePath } : {})
  });
  if (action === "plan") {
    const serialized = serializePlan(plan);
    print(options.json ? serialized : `${humanPlan(serialized)}\nReview this isolated plan, then run onboarding apply --yes.`, options.json);
    if (plan.conflicts.length > 0) process.exitCode = 2;
    return;
  }
  const status = onboardingStatusResult(config, plan, configuredSourcePath);
  print(options.json ? status : [
    `Global onboarding: ${status.active ? "active" : "attention required"}`,
    `Configured: ${status.configured ? "yes" : "no"}`,
    `Agents: ${status.detectedAgents} detected, ${status.pendingAgents.length} pending`,
    `Conflicts: ${status.conflicts}`
  ].join("\n"), options.json);
  if (status.conflicts > 0) process.exitCode = 2;
}

export async function runCli(rawArguments = process.argv.slice(2)) {
  const { options, remaining } = extractGlobalOptions(rawArguments);
  const [command, ...argumentsList] = remaining;
  if (!command || ["help", "--help", "-h"].includes(command)) {
    console.log(HELP_TEXT);
    return;
  }
  // Prompt, plano e status funcionam sem configuração; apenas `apply --yes` cria metadados e destinos.
  if (command === "onboarding") {
    const appPaths = resolveAppPaths({ homeDirectory: options.homeDirectory, configPath: options.configPath });
    await commandOnboarding(appPaths, argumentsList, options);
    return;
  }
  const appPaths = resolveAppPaths({ homeDirectory: options.homeDirectory, configPath: options.configPath });
  if (command === "init") await commandInit(appPaths, options);
  else if (command === "add") await commandAdd(appPaths, options.homeDirectory, argumentsList, options);
  else if (command === "remove") await commandRemove(appPaths, options.homeDirectory, argumentsList, options);
  else if (command === "set-prefix") await commandSetPrefix(appPaths, options.homeDirectory, argumentsList, options);
  else if (command === "plan") await commandPlan(appPaths, options.homeDirectory, options);
  else if (command === "sync") await commandSync(appPaths, options.homeDirectory, options);
  else if (command === "update") await commandUpdate(appPaths, options.homeDirectory, argumentsList, options);
  else if (command === "doctor") await commandDoctor(appPaths, options.homeDirectory, options);
  else if (command === "list") await commandList(appPaths, options.homeDirectory, options);
  else throw new ValidationError(`Unknown command: ${command}.`);
}

async function main() {
  try {
    await runCli();
  } catch (error) {
    const safeError = error instanceof AgentSkillsSyncError
      ? error
      : new AgentSkillsSyncError("Unexpected failure. No destination changes were intentionally continued.");
    if (process.argv.includes("--json")) {
      console.error(JSON.stringify({ error: { code: safeError.code, message: safeError.message } }, null, 2));
    } else {
      console.error(`${safeError.code}: ${safeError.message}`);
    }
    process.exitCode = 1;
  }
}

const isMainModule = process.argv[1]
  && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isMainModule) await main();
