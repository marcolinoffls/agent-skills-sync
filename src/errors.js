/**
 * What it does: Provides typed, sanitized failures for validation, conflicts, locks, and updates.
 * Where used: Core modules and the CLI error boundary.
 * Connections: Every module may throw one of these errors; cli.js formats them.
 * Tables: None.
 * Date: 2026-07-26.
 */

export class AgentSkillsSyncError extends Error {
  constructor(message, { code = "ERR_AGENT_SKILLS_SYNC", details, cause } = {}) {
    super(message, { cause });
    this.name = this.constructor.name;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AgentSkillsSyncError {
  constructor(message, details) {
    super(message, { code: "ERR_VALIDATION", details });
  }
}

export class ConflictError extends AgentSkillsSyncError {
  constructor(message, details) {
    super(message, { code: "ERR_CONFLICT", details });
  }
}

export class LockError extends AgentSkillsSyncError {
  constructor(message, details) {
    super(message, { code: "ERR_LOCKED", details });
  }
}

export class TransactionError extends AgentSkillsSyncError {
  constructor(message, details, cause) {
    super(message, { code: "ERR_ROLLBACK_INCOMPLETE", details, cause });
  }
}
