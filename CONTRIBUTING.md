<!--
What it does: Defines the public contribution workflow and quality expectations.
Where used: Contributors preparing issues and pull requests.
Connections: CI, SECURITY.md, README.md, and README.pt-BR.md.
Tables: None.
Date: 2026-07-26.
-->

# Contributing

Thank you for helping improve `agent-skills-sync`. The project favors small, understandable
changes and a zero-runtime-dependency CLI.

## Before you start

- Use a public issue for bugs and feature proposals that do not contain sensitive information.
- Use a private GitHub Security Advisory for vulnerabilities; follow [SECURITY.md](SECURITY.md).
- Keep pull requests focused on one problem.
- Do not include private paths, credentials, repository names, customer data, or copied skill
  content in fixtures, screenshots, logs, commits, or issue text.

## Local setup

Requirements:

- Node.js 22 or newer;
- npm bundled with a supported Node.js release; and
- Git.

```console
git clone https://github.com/marcolinoffls/agent-skills-sync.git
cd agent-skills-sync
npm ci
npm test
npm run privacy --if-present
```

The CI matrix runs on Windows, Ubuntu, and macOS with Node.js 22 and 24. A pull request should pass
the same tests on every matrix entry.

## Development principles

- Keep runtime dependencies at zero. If a dependency is proposed, explain why the Node.js
  standard library cannot reasonably solve the problem.
- Preserve the preview-first contract: installation is passive, `plan` is read-only, and `sync`
  is the explicit apply step.
- Never delete or overwrite an entry unless the ownership manifest proves the tool created it.
- Treat repositories and Markdown files as untrusted data. Do not execute source-provided code.
- Require explicit includes for markdown-profile sources.
- Keep path logic cross-platform. Test path separators, home expansion, links, and special agent
  destinations on all supported operating systems.
- Use clear English for code, workflow names, comments, and user-facing CLI output.
- Keep the English and Brazilian Portuguese READMEs equivalent when behavior changes.

## Tests

Add or update tests for every behavior change. At minimum, cover the happy path, an invalid input,
and the safety boundary involved. File-system tests should use disposable temporary directories;
they must never read or modify a contributor's real agent directories.

Run before opening a pull request:

```console
npm test
npm run privacy --if-present
```

If package metadata changes, also inspect the publish payload:

```console
npm pack --dry-run
```

## Documentation

Examples must use placeholders such as `<owner>/<repo>` and synthetic paths. Never paste a real
home directory, infrastructure address, email address, token, or organization-internal name.

When a command changes, update its description in both READMEs and avoid documenting flags that
the CLI does not implement.

## Pull requests

Before submitting:

1. Rebase or merge the current default branch without rewriting published history.
2. Review `git status`, the complete diff, and the files included in the commit.
3. Confirm tests and the privacy check pass.
4. Confirm UTF-8 text is preserved and no replacement characters or mojibake were introduced.
5. Explain the user-visible behavior, safety impact, and verification performed.

By contributing, you agree that your contribution is licensed under the repository's MIT License.
