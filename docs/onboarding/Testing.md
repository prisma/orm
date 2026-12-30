---
type: Guide
title: "Testing"
description: "Which command runs which tests and measures coverage, which jobs CI runs on a pull request, and why integration tests need a fresh build. For how to write a test, see the Testing Guide. Its list of CI jobs is incomplete: see \"PR CI pipeline\"."
x-belongs-to: "/design/overview.md"
---

# Testing

> **This page isn't binding.** It belongs to [Overview](../design/overview.md), where you find what has been decided. <!-- recall -->

- Core guide: `docs/Testing Guide.md`
- Language: `.cursor/rules/omit-should-in-tests.mdc`
- Patterns: `.cursor/rules/vitest-expect-typeof.mdc`, `.cursor/rules/test-file-organization.mdc`, `.cursor/rules/test-import-patterns.mdc`

## Test Commands

```bash
pnpm test:packages      # Unit tests for packages only
pnpm test:integration   # Integration tests (pretest builds first)
pnpm test:e2e           # End-to-end tests
pnpm test:all           # All tests (packages + examples + integration + e2e)
pnpm coverage:packages        # Build package prerequisites, then run package coverage once at the root
pnpm coverage:packages:merge  # CI fan-in: merge native shard blobs into one coverage report
pnpm coverage:report          # Report package policy results from the existing root coverage output
```

Package coverage policies live in `coverage.config.json` beside each package's `vitest.config.ts`. A local root run executes all package Vitest projects in one process. CI executes four native Vitest shards with partial-run thresholds disabled, uploads their blobs, and has `Coverage` verify and merge all four before applying thresholds. A lightweight final `Test` job requires package shards, coverage, and examples to pass while preserving the required status name. Each entry in `coverage/coverage-final.json` is attributed to the package that owns the entry's source path. Examples do not contribute to package coverage. Root warning-only entries relax thresholds only; Vitest assertion failures always block.

Every suite must pass before a PR merges, but agents run only their own packages' tests and the files that cover their change locally, and leave the full suites to CI: see [`running-tests.mdc`](../../.agents/rules/running-tests.mdc).

> Integration tests (`test/integration`) run against each package's built `dist`, not its source. After changing a package's source, run `pnpm build` at the root before running a bare `vitest` filter, or the test will exercise stale output. The full `pnpm test:integration` pretest builds automatically, so this only bites targeted runs.

## CI

CI runs on pull requests via GitHub Actions (`.github/workflows/ci.yml`):

- **build**: Compiles all packages
- **typecheck**: Type checks packages and examples after build
- **lint-packages**, **lint-script-tests**, **lint-repository**: Run the lint checks in three parallel jobs after build
- **lint** (`Lint`): Preserves the required check name; fails unless all three lint jobs succeeded
- **test-packages**: Runs package tests and coverage across four Vitest shards, uploading one blob per shard; requires Postgres
- **test-examples**: Tests examples concurrently with the package shards; requires Postgres
- **coverage**: Downloads and verifies every shard blob, merges coverage, and applies package thresholds
- **test** (`Test`): Preserves the required check name as a lightweight final gate over package shards, coverage, and examples
- **test-e2e**: Runs after build and requires Postgres

Environment: Node 24.22.0, pnpm 10, Postgres 15. `TEST_TIMEOUT_MULTIPLIER=2` in CI.
