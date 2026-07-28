<!--
What it does: Explains how to report vulnerabilities and the project's security boundaries.
Where used: Public repository security policy and GitHub Security tab.
Connections: Complements the ownership manifest and preview-first CLI workflow.
Tables: None.
Date: 2026-07-26.
-->

# Security policy

## Supported versions

Security fixes are made for the latest published release. If a report also affects an older
release, the maintainers may document a safe upgrade path instead of backporting the fix.

## Report a vulnerability privately

Please use the repository's **Security** tab, choose **Report a vulnerability**, and open a
private GitHub Security Advisory. Do not disclose a suspected vulnerability in a public issue,
discussion, pull request, or social post.

A useful report includes:

- the affected version and operating system;
- the smallest reproducible configuration, with secrets and personal paths removed;
- the command that triggered the behavior;
- the expected and actual result;
- the security impact you believe is possible; and
- a proposed fix, if you already have one.

The maintainers will acknowledge the report in the advisory, validate its impact, coordinate a
fix, and publish credit if the reporter wants it. Response and release times depend on severity
and maintainer availability; no fixed service-level agreement is promised.

## Security model

`agent-skills-sync` changes local skill destinations, so a plan deserves the same care as a file
operation. Its safety model is based on these boundaries:

- Installation only makes the CLI available. It does not synchronize anything.
- `plan` is the review step; `sync` is the explicit apply step.
- `~/.agent-skills-sync/config.json` records user intent.
- `~/.agent-skills-sync/state.json` is the ownership manifest. Cleanup must be limited to entries
  previously created and recorded by this tool.
- Existing real directories, manual skills, and unowned files are not tool-owned merely because
  their names match a prefix.
- A managed entry whose installed content changed locally must become a conflict, not an overwrite
  or deletion. Symbolic-link redirection and path traversal must fail closed.
- Repository content and Markdown profiles are untrusted input. The CLI must parse source data,
  not execute instructions or scripts found inside it.
- `update` only re-reads local source data and produces a plan. It must never fetch a repository,
  execute a source-provided command or script, or imply destination synchronization.
- Markdown-profile sources require explicit includes. Broad, implicit Markdown discovery would
  enlarge the trust boundary and should be treated as a security defect.
- Special destination paths must be explicitly configured and included in the preview.

Before sharing diagnostics, remove usernames, home-directory paths, private repository names,
tokens, and source content that is not necessary to reproduce the issue.

## Out of scope

The project cannot guarantee that third-party skill or profile content is accurate, safe, or
suitable for a particular agent. Reports about malicious upstream content should also be sent to
that upstream project's private security channel. A bug that causes this CLI to execute, expose,
or write beyond its documented scope remains in scope here.

## Coordinated disclosure

Please allow maintainers a reasonable opportunity to investigate and publish a fix before public
disclosure. Once remediation is available, the advisory can be published with affected versions,
impact, and upgrade guidance.
