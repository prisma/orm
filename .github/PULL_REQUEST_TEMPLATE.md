<!--
Thanks for contributing to Prisma 8!

Before you submit:
- Have you read CONTRIBUTING.md?
- For substantive changes, did you open an issue first to discuss the direction?
- Have you signed off all commits with `git commit -s`? (DCO is required.)
-->

## Linked issue

<!-- Link the GitHub issue this PR addresses, e.g. "Fixes #123" or "Refs #123".
     If the change is small enough that no issue exists, put: "n/a — small change". -->

## Summary

<!-- One or two sentences focused on *why* the change exists, not file-by-file *what*. -->

## Kind of change

<!-- Tick every kind of change this pull request contains, at least one. The release notes list each change under its kind, and the "Kind of change stated" check fails until a kind is ticked. docs/releases/README.md, under "Kinds of change", says how to choose. -->

- [ ] **No change to behaviour**: refactoring, tests, docs, CI or internal code; nothing a user can observe changes. Tick no other box with it.
- [ ] **New feature**: a new API, command, option or capability. Existing behaviour is unchanged.
- [ ] **Bug fix**: the old behaviour was a mistake, against what the reference documentation describes or what was plainly intended. If the fix also breaks a use that has to keep working (docs/oss/versioning.md), tick Breaking change too, unless it is a security fix.
- [ ] **Change to undocumented detail**: changes detail the reference documentation does not describe, such as the SQL Prisma sends, the order of rows without `orderBy`, human-readable output, or timing. Or improves what an error or warning says, what it suggests next or how Prisma handles the failure, even where the reference documentation describes it; if the old one was a mistake, tick Bug fix instead. If a use that has to keep working (docs/oss/versioning.md) breaks, tick Breaking change instead.
- [ ] **Security fix**: fixes a vulnerability. Tick it instead of Breaking change, even when the fix changes behaviour the reference documentation describes.
- [ ] **Dropped support**: drops a version of Node.js, TypeScript, a database or a driver whose maker has ended support for it. Tick it instead of Breaking change.
- [ ] **Breaking change**: breaks the structure of errors (their codes, fields, payload, JSON envelope or exit codes), even while improving an error; or changes or removes behaviour the reference documentation describes, or breaks another use that has to keep working (docs/oss/versioning.md), and is not an improved error or warning, a security fix or dropped support. Allowed only in a new major version, to something below GA, or where "What has to keep working" in docs/oss/versioning.md permits it.

Also tick this when it applies:

- [ ] **Rejects input that an earlier release accepted**: config, schema, CLI arguments or query input that worked before now fails. Tick a kind above as well. For schema, config or command input, that kind is Bug fix (it was accepted by mistake), Security fix or Dropped support, and otherwise Breaking change, never Change to undocumented detail.

## Testing performed

<!-- List the suites you ran. Examples:
     - `pnpm typecheck && pnpm lint && pnpm test:packages`
     - `pnpm test:integration` (because the change touches the SQL runtime)
     - Manual: ran the prisma-8-demo and verified <X> -->

## Skill update

<!-- If this PR changes any user-facing surface (CLI commands or flags, public
     TypeScript APIs, `prisma.config.ts` fields, error codes, glossary
     terminology, etc.), describe the skill update made in this PR (typically
     under `skills/`) or state why no update is required.
     If the change is purely internal / refactor with no user-visible delta,
     write "n/a — internal only". -->

## Checklist

- [ ] All commits are signed off (`git commit -s`) per the [DCO](../CONTRIBUTING.md#developer-certificate-of-origin-dco). The DCO status check will block merge if any commit is missing a `Signed-off-by:` trailer.
- [ ] Tests are updated (or `n/a` if the change is doc-only / refactor with no behavioural delta).
- [ ] For a bug fix: I searched for the same bug elsewhere and fixed every occurrence, per [Fix the cause, everywhere it occurs](../CONTRIBUTING.md#fix-the-cause-everywhere-it-occurs) (or `n/a` if this is not a bug fix).
- [ ] If a file or record Prisma stores can now hold something new (a format version, a field, a kind of operation, a way to store a value), the projects in `test/integration/scripts/stored-samples/` use it, per [the samples' README](../test/integration/test/fixtures/cli/cli-e2e-test-app/fixtures/stored-by-release/README.md) (or `n/a`).
- [ ] The **Skill update** section above is filled in (or stated `n/a — internal only`).

## Notes for the reviewer

<!-- Anything you'd like the reviewer to focus on, alternative approaches you considered,
     follow-ups intentionally deferred, etc. Optional. -->
