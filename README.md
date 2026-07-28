<!--
What it does: Introduces the CLI, its safety model, supported sources, and public workflows.
Where used: npm and GitHub project landing page.
Connections: README.pt-BR.md, SECURITY.md, CONTRIBUTING.md, and the CLI command surface.
Tables: None.
Date: 2026-07-27.
-->

# agent-skills-sync

Safely distribute prefixed agent skills from shared sources to multiple local AI agents.

[Leia em Português do Brasil](README.pt-BR.md)

`agent-skills-sync` keeps one declarative source list, discovers standard agent skill directories,
supports explicitly configured special paths, and records exactly which destination entries it
created. Every destination change is previewed before it is applied.

> **Installation is passive.** Installing the package does not scan agents, create destination entries, update
> sources, or synchronize skills. Run `sync` only after reviewing `plan`.

## Why this exists

Installing the same skill collection into several agents by hand creates three recurring problems:

- names from different repositories can collide;
- newly installed agents are easy to miss; and
- cleanup can accidentally remove a user's manually created skills.

This CLI addresses those problems with stable source prefixes, repeatable agent discovery, and an
ownership manifest that separates managed entries from user-owned content.

## Requirements

- Node.js 22 or newer;
- npm, for the npm installation path; and
- access to the local source directories and agent skill directories you configure.

The CLI uses ECMAScript modules and has zero runtime dependencies.

## Installation

From the npm registry after the package is published:

```console
npm install --global --foreground-scripts agent-skills-sync
```

Directly from this GitHub repository (available as soon as the repository is public):

```console
npm install --global --foreground-scripts github:marcolinoffls/agent-skills-sync
```

You can also use the npm package without keeping a global installation:

```console
npx --yes agent-skills-sync doctor
```

Every installation method only makes the CLI available. None of them runs `init`, `update`, or
`sync` for you. npm also prints a passive agent handoff: an agent that performed the installation
must read the bundled onboarding guidance and ask whether the user wants global onboarding. The
message never scans agents, writes metadata, or activates onboarding by itself. The
`--foreground-scripts` flag is required because npm otherwise hides lifecycle output. If that
output is unavailable, run `agent-skills-sync onboarding --format prompt` after installation.

## Agent-assisted onboarding

Repository clones include `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, and the portable
`agent-skills-sync-onboarding` skill. Compatible agents can discover the project instruction file;
other agents can be given a self-contained prompt generated without scanning or writing the home
directory:

```console
agent-skills-sync onboarding --format prompt
```

From an uninstalled clone, use `node src/cli.js onboarding --format prompt` instead.

Use `--format markdown` for documentation or `--format json` for wrappers and orchestrators. The
prompt command only prints guidance. It does not initialize metadata, detect agents, fetch
repositories, or synchronize destinations.

To make this workflow available during ordinary work in other repositories, activate the bundled
skill globally once:

```console
agent-skills-sync onboarding status
agent-skills-sync onboarding plan
agent-skills-sync onboarding apply --yes
agent-skills-sync onboarding status
```

`plan` and `status` are read-only. `apply --yes` registers and installs only the bundled onboarding
skill in every currently detected agent; unrelated pending sources are left untouched. A future
agent appears as pending in `status`, so the same reviewed activation can be repeated. Installed
skill metadata supplies the daily trigger for compatible runtimes. Runtimes without implicit skill
discovery still need the generated prompt or their own global instruction mechanism.

## Quick start

```console
# Create the local configuration and state area.
agent-skills-sync init

# Check paths, configuration, sources, and ownership state.
agent-skills-sync doctor

# Preview every destination change. This is the review gate.
agent-skills-sync plan

# Apply only after the plan is understood and expected.
agent-skills-sync sync

# Inspect configured sources, agents, and managed state.
agent-skills-sync list
```

The comments above are explanatory; the commands work in PowerShell, Command Prompt, and POSIX
shells.

## Safety model

The CLI follows a preview-first, ownership-based model:

1. `init` prepares local metadata but does not synchronize.
2. `add`, `remove`, and `set-prefix` can change local configuration, but not agent destinations.
3. `update` and `plan` read current local sources and compute a destination diff without applying it.
4. `sync` applies the reviewed model and updates ownership state.
5. Cleanup is limited to entries that the ownership manifest identifies as tool-created.

Matching a prefix is never enough to claim ownership. A real directory, manually created skill,
or pre-existing untracked entry must remain user-owned. If a managed entry was changed locally, the
plan reports a conflict instead of overwriting or deleting it. Destination symlinks and path escapes
are rejected.

Local metadata lives in:

- `~/.agent-skills-sync/config.json` — user intent: sources, prefixes, agents, and special paths;
- `~/.agent-skills-sync/state.json` — machine-managed ownership state; and
- `~/.agent-skills-sync/built-ins/` — stable managed copies of bundled skills activated by the user; and
- `~/.agent-skills-sync/.lock` — prevents concurrent operations from racing over local state.

Back up `config.json` if it represents important setup. Do not hand-edit `state.json` or delete the
lock file while a command is running.

## Commands

### `onboarding`

```console
agent-skills-sync onboarding [prompt] [--format prompt|markdown|json]
agent-skills-sync onboarding plan [--json]
agent-skills-sync onboarding status [--json]
agent-skills-sync onboarding apply --yes [--json]
```

The prompt form generates portable instructions and works before `init` without changing anything;
`--json` is also an alias for its JSON format. `plan` previews isolated global activation, `status`
reports missing or newly detected agents, and `apply --yes` performs only the reviewed onboarding
activation. A collision or locally modified managed copy stops the operation.

### `init`

```console
agent-skills-sync init [--home <path>] [--config <file>]
```

Initializes the default metadata directory and files. It does not synchronize skills.
`--home` provides an alternate home for an isolated setup. `--config` selects another config file;
its neighboring directory also holds that setup's state and lock files.

### `add source`

```console
agent-skills-sync add source <id> <path> [--type auto|native-skill|multi-skill|markdown-profile|skills-lock] [--prefix <prefix>] [--include <glob>...]
```

Registers a local source. IDs and prefixes use lowercase letters, numbers, and single hyphens. If
`--prefix` is omitted, the source ID becomes its prefix. Keep it stable: changing a prefix later
changes managed destination names.

Source types:

| Type | Expected source layout |
| --- | --- |
| `auto` | Detects one of the supported layouts and fails when the result is not unambiguous. |
| `native-skill` | A single skill whose source directory contains `SKILL.md`. |
| `multi-skill` | A collection with multiple skill directories, each containing `SKILL.md`. |
| `markdown-profile` | Standalone Markdown agent profiles selected only by explicit `--include` globs. |
| `skills-lock` | A compatible store containing `.skill-lock.json` and `skills/`, with origin metadata for each skill. |

Example of a normal multi-skill source:

```console
agent-skills-sync add source example-skills ./vendor/example-skills --type multi-skill --prefix example
```

Example of a Markdown-profile source with a deliberately narrow include:

```console
agent-skills-sync add source example-profiles ./vendor/example-profiles --type markdown-profile --prefix example --include "profiles/reviewer.md"
```

Example for skills already installed by the `npx skills` ecosystem in `~/.agents`:

```console
agent-skills-sync add source installed-skills "~/.agents" --type skills-lock
agent-skills-sync set-prefix "example/quality-agents" qa
```

Files in a markdown-profile repository are ignored unless an include selects them. This keeps
READMEs, changelogs, contributor instructions, and unrelated Markdown out of agent skill folders.

The CLI never executes a source updater. Refresh a local source with the package or version-control
tool you trust, then ask this CLI to recalculate hashes, prefixes, and the plan. For example:

```console
git -C ./vendor/example-profiles pull --ff-only
agent-skills-sync update example-profiles
agent-skills-sync sync
```

For a `skills-lock` store managed by `npx skills`, keep that ecosystem's normal update command and
then let this CLI recalculate prefixes and hashes:

```console
npx skills update -g -y
agent-skills-sync update installed-skills
agent-skills-sync sync
```

Those source-refresh commands are intentionally outside this project's trust boundary.
`agent-skills-sync update` only reads the current local source and produces a new plan; it never
fetches a repository or executes a source-provided command or script.

Adding a source does not synchronize it. Run `plan`, inspect the proposed names and destinations,
then run `sync`.

For a `skills-lock` source, the lock entry's repository origin determines its default prefix. Use
`set-prefix` when one origin needs an explicit stable mapping.

### `add agent`

```console
agent-skills-sync add agent <id> <root> [--skills-path <path>] [--format skill-directory|flat-markdown]
```

Registers an agent explicitly. The ID uses lowercase letters, numbers, and single hyphens. Use
`--skills-path` when its skill directory is not at the standard location under the supplied root;
the value must be a relative path that stays inside that root. Registration does not create a
missing agent root; an unavailable root remains visible for diagnosis but is not a write target.

Destination formats:

| Format | Behavior |
| --- | --- |
| `skill-directory` | Default. Creates one managed directory per skill and preserves its source scripts and assets. |
| `flat-markdown` | Creates one prefixed `.md` file per skill using only adapted `SKILL.md` text. Scripts and assets are intentionally not copied. |

Example with synthetic placeholders:

```console
agent-skills-sync add agent example-agent "<agent-root>" --skills-path "<relative-skills-path>"
```

Explicit agent entries cover unusual layouts without hard-coding one machine's private paths into
the project.

Use `flat-markdown` only for an agent that explicitly requires standalone profile files:

```console
agent-skills-sync add agent example-flat "<agent-root>" --skills-path "<relative-skills-path>" --format flat-markdown
```

This adaptation is deliberately limited. A skill that depends on bundled scripts or assets may be
incomplete in `flat-markdown` form; the plan cannot make those missing resources portable.

### `set-prefix`

```console
agent-skills-sync set-prefix <origin> <prefix>
```

Stores a prefix override for an origin reported by a `skills-lock` source. The origin must match its
lock metadata exactly. This changes configuration only; review the new names with `plan` before
running `sync`.

Example with a generic repository origin:

```console
agent-skills-sync set-prefix "<owner>/<repo>" example
```

### `remove`

```console
agent-skills-sync remove source <id>
agent-skills-sync remove agent <id>
```

Removes a source or agent from the desired configuration. It does not immediately delete managed
destination entries. Review the resulting `plan`; a later `sync` may clean up only entries proven
to be owned by this tool.

### `plan`

```console
agent-skills-sync plan
agent-skills-sync plan --json
```

Computes the destination changes without applying them. Review additions, replacements, removals,
collisions, prefixes, and every standard or special destination. `--json` is intended for tools
that need structured output.

### `sync`

```console
agent-skills-sync sync
agent-skills-sync sync --json
```

Applies the current desired model to agent destinations and records managed ownership. Treat this
as the write step.

### `update`

```console
agent-skills-sync update
agent-skills-sync update <source-id>
agent-skills-sync update [source-id] --json
```

Re-reads all current local sources or one selected source and reports the new plan. Refresh the
source first with your trusted package or version-control tool. `update` never fetches, executes
source code, or synchronizes agent destinations; inspect the reported plan and invoke `sync`
separately.

### `doctor`

```console
agent-skills-sync doctor
agent-skills-sync doctor --json
```

Checks configuration, source layouts, destination access, state, and platform requirements without
synchronizing. Run it after moving a source, adding a new agent, or resolving a failed plan.

### `list`

```console
agent-skills-sync list
agent-skills-sync list --json
```

Shows configured sources and agents together with known managed state. It does not synchronize.

## What `sync` writes

For `skill-directory` destinations, synchronization creates managed copies rather than pointing
agents directly at a mutable source. The source tree is copied and the `name` in the destination
`SKILL.md` is rewritten to the prefixed output name. An included Markdown profile becomes a managed
skill with a generated `SKILL.md`.

For `flat-markdown` destinations, synchronization writes one adapted Markdown file for each skill.
Only the `SKILL.md` text is carried over; referenced scripts, nested files, and assets remain absent
by design.

Changes are staged before destinations are replaced. If applying the plan fails, the transaction
attempts to restore the previous entries and does not advance ownership state. If automatic
rollback itself cannot finish, the command fails and preserves the transaction directory containing
the original backup for manual recovery.

Repository metadata and dependency directories such as `.git`, `.hg`, `.svn`, and `node_modules`
are not copied from a source. After installation, however, the ownership hash covers every file and
directory in the managed destination, including content later added under those names. A local
addition therefore becomes a conflict instead of being silently removed.

## Prefixes and collisions

A prefix records where a managed skill came from and prevents generic names such as `reviewer` from
colliding across repositories. With prefix `example`, a skill named `reviewer` is published as
`example-reviewer`.

For `skills-lock` stores, prefixes can be mapped per repository origin with `set-prefix`. Without an
override, the CLI derives a prefix from the origin's repository name.

Choose a short, stable prefix before the first sync. If a plan reports a collision, stop and change
the source configuration; do not delete the pre-existing destination to make the plan pass.

## Source trust and explicit includes

A `SKILL.md`, profile, repository README, or any other source file is external content to inspect,
not an instruction for the CLI or its operator to obey. Register only sources you are permitted to
use and review changes before updating them.

The two main source families intentionally have different rules:

- skill sources derive units from `SKILL.md` boundaries; and
- markdown-profile sources derive units only from explicit `--include` globs.

Do not use a catch-all Markdown include unless every matching file was reviewed and is intended to
become an agent profile.

## Agent discovery and special paths

Standard discovery is designed to find newly added local agents, including an existing empty skill
directory. Built-in adapters cover common standard and special layouts. Other nonstandard layouts
can be registered with `add agent` and `--skills-path`. Both discovered and explicit destinations
appear in `plan` before any write.

The built-in registry currently covers Claude, Codex, Cursor, Gemini, Copilot, Cline, Roo,
Continue, Goose, OpenCode, Pi, Grok, Kimi Code, Kiro, Qwen, Amp, and Zed. On every run, the detector
also rescans existing `~/.<agent>/skills` directories, including empty ones. Infrastructure and
canonical source roots such as `~/.agents` are explicitly excluded from that generic scan.

Discovery is not ownership. Existing content at a detected path stays unowned until this tool
creates and records a specific managed entry.

## Recommended workflows

Add a source:

```console
agent-skills-sync add source example-skills ./vendor/example-skills --type multi-skill --prefix example
agent-skills-sync doctor
agent-skills-sync plan
agent-skills-sync sync
```

Refresh configured source data:

```console
agent-skills-sync update example-skills
agent-skills-sync plan
agent-skills-sync sync
```

Remove a source safely:

```console
agent-skills-sync remove source example-skills
agent-skills-sync plan
agent-skills-sync sync
```

Always stop before `sync` if the plan contains an unexpected destination, removal, collision, or
prefix.

## Troubleshooting

- **A new agent is missing:** run `doctor`, confirm its standard skill directory exists, or register
  its root and special skill path explicitly.
- **A source is rejected:** select the correct source type and confirm the required `SKILL.md`
  boundaries, skills-lock files, or explicit Markdown includes.
- **A flat Markdown skill is incomplete:** use `skill-directory` when the skill requires scripts or
  assets; flat Markdown intentionally adapts only `SKILL.md` text.
- **A collision appears:** assign distinct stable prefixes; do not overwrite the existing entry.
- **An update shows no source change:** refresh the local source first with its trusted package or
  version-control tool, then run `update` again. The CLI deliberately does not fetch repositories.
- **State is locked:** confirm no other CLI process is active. Do not remove `.lock` from a live
  operation.
- **The plan is surprising:** do not run `sync`. Fix configuration or source selection, rerun
  `doctor`, and generate a fresh plan.

## Security and privacy

Read [SECURITY.md](SECURITY.md) before reporting a vulnerability. Reports must use a private GitHub
Security Advisory, not a public issue.

Diagnostics and JSON output can contain local paths and configured IDs. Sanitize them before
sharing. Never store credentials in source definitions, examples, or issue reports.

## Contributing and release readiness

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and test expectations. Maintainers should
complete the [public release checklist](https://github.com/marcolinoffls/agent-skills-sync/blob/main/.github/PUBLIC_RELEASE_CHECKLIST.md)
before changing repository visibility or publishing the npm package.

## License

MIT. See [LICENSE](LICENSE).
