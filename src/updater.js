/**
 * What it does: Selects local sources for a fresh plan without executing repository-provided code.
 * Where used: The update command after users refresh a source with their trusted package or VCS tool.
 * Connections: config.js, errors.js, planner.js, and cli.js.
 * Tables: None.
 * Date: 2026-07-26.
 */

import { ValidationError } from "./errors.js";

export async function updateSources(sources, sourceId) {
  const selected = sourceId ? sources.filter(({ id }) => id === sourceId) : sources;
  if (sourceId && selected.length === 0) throw new ValidationError(`Unknown source: ${sourceId}.`);
  // Source acquisition stays outside the trust boundary; this command only rebuilds a safe plan.
  return selected.map((source) => ({
    sourceId: source.id,
    status: "selected",
    reason: "external-refresh-required"
  }));
}
