/**
 * What it does: Exposes the stable programmatic API without executing the CLI.
 * Where used: Tests and consumers that embed synchronization in another local tool.
 * Connections: All public core modules.
 * Tables: None.
 * Date: 2026-07-27.
 */

export * from "./agents.js";
export * from "./apply.js";
export * from "./config.js";
export * from "./errors.js";
export * from "./hash.js";
export * from "./lock.js";
export * from "./path-safety.js";
export * from "./paths.js";
export * from "./planner.js";
export * from "./onboarding.js";
export * from "./sources.js";
export * from "./updater.js";
