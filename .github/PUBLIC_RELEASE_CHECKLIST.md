<!--
What it does: Provides the final manual gate before the repository or package becomes public.
Where used: Maintainer review before visibility changes and the first npm publish.
Connections: README files, package metadata, CI, SECURITY.md, and npm package contents.
Tables: None.
Date: 2026-07-26.
-->

# Public release checklist

Complete this checklist manually before changing repository visibility or publishing the package.
Do not treat a passing CI run as a substitute for reviewing public content.

## Repository privacy

- [ ] Search the complete tracked tree and Git history for secrets, tokens, credentials, email
      addresses, personal usernames, real home-directory paths, infrastructure addresses, customer
      names, and private repository names.
- [ ] Confirm examples use only placeholders such as `<owner>/<repo>` and synthetic paths.
- [ ] Confirm fixtures and snapshots contain no copied private skill or profile content.
- [ ] Inspect `git status`, the complete diff, and every file that will be in the first public
      commit.
- [ ] Confirm `.env` files, local state, logs, coverage, archives, and package tarballs are ignored.

## Product safety

- [ ] On a disposable operating-system account or virtual machine, verify installation alone does
      not create, change, or remove any agent skill.
- [ ] Verify `plan` performs no destination writes and clearly previews every proposed change.
- [ ] Verify `sync` changes only items shown by the reviewed plan.
- [ ] Verify cleanup refuses to remove a real directory, manual skill, or other unowned entry.
- [ ] Verify a locally modified managed entry becomes a conflict instead of being overwritten or
      removed.
- [ ] Verify ownership is derived from `state.json`, not from a matching filename or prefix alone.
- [ ] Verify markdown-profile sources accept only explicitly included files.
- [ ] Verify source Markdown is handled as data and no source-provided command or script executes.
- [ ] Verify `update` only re-reads local sources and cannot fetch a repository, execute source code,
      or synchronize destinations.
- [ ] Verify standard, newly created, empty, and explicitly configured special agent paths.
- [ ] Verify collisions, invalid prefixes, broken links, inaccessible paths, and interrupted writes
      fail safely with understandable messages.

## Package metadata and install paths

- [ ] Confirm the npm package name is available and the public package name matches the CLI docs.
- [ ] Replace every package metadata placeholder with the final public repository URL.
- [ ] Confirm `license`, `engines`, `bin`, `files`, `repository`, `bugs`, and `homepage` metadata.
- [ ] Run `npm pack --dry-run` and inspect the complete file list.
- [ ] Install the produced tarball in a disposable environment and run every documented command.
- [ ] Test the documented npm-registry and GitHub installation paths.

## Verification

- [ ] Run `npm ci`, `npm test`, and `npm run privacy --if-present` from a clean checkout.
- [ ] Confirm CI is green on Windows, Ubuntu, and macOS with Node.js 22 and 24.
- [ ] Confirm UTF-8 without BOM where required and search public text for mojibake or replacement
      characters.
- [ ] Compare `README.md` and `README.pt-BR.md` for equivalent commands, guarantees, and warnings.
- [ ] Open every relative documentation link from the rendered GitHub pages.

## GitHub security and governance

- [ ] Enable private vulnerability reporting through GitHub Security Advisories.
- [ ] Enable secret scanning, push protection, and dependency alerts when available.
- [ ] Protect the default branch and require the cross-platform CI check.
- [ ] Confirm public issues direct vulnerability reports to the private Security tab.
- [ ] Review repository topics, description, license detection, and default branch.

## Release decision

- [ ] Record the reviewed commit SHA and package version outside this checklist.
- [ ] Have a second person review the privacy and ownership boundaries when possible.
- [ ] Create the public repository or publish the package only after every applicable item above is
      checked or explicitly documented as not applicable.
