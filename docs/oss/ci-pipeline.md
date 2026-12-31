---
type: Undivided Page
title: "PR CI pipeline"
description: "It decides how CI stays fast and still blocks a bad merge: the whole integration suite runs only in the merge queue, required jobs are never skipped, test results are never reused, and only documentation-like changes skip the heavy work. It explains the jobs, the build cache, how a change is classified, and the check of bundle sizes."
x-belongs-to: "/design/policies/governance.md"
---

# PR CI pipeline

> The rules on this page are binding. Its steps and its descriptions of the code are not. It belongs to [Governance](../design/policies/governance.md). <!-- recall -->

This page documents how the pull-request CI pipeline ([`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)) is structured for cost — how it avoids redoing work within a run, across runs, and on PRs whose changes cannot affect the result — and the constraints that shaped those choices. It captures the *why*; the workflow file is the *what*.

## What runs on a PR and in the merge queue

`ci.yml` reports stable verification contexts including `Build`, `Type Check`, `Lint`, `Test` and `E2E Tests`; a small `Detect inert diff` job classifies the diff (below). Four non-required `Package Tests` shards upload native coverage blobs, `Coverage` merges and gates them while `Test Examples` and `MongoDB 9.0 Tests` run concurrently, and a lightweight final `Test` fan-in preserves the required check name. Lint works the same way: three non-required jobs, `Lint (packages)`, `Lint (script tests)` and `Lint (repository checks)`, run at the same time, and a final `Lint` job fails unless all three succeeded. The [DCO app](https://github.com/apps/dco) posts a separate `DCO` check on each PR and each merge-queue commit, and the preview-publish workflow also runs. `main` is governed by a repository ruleset that requires the verification contexts plus `DCO`, and pull requests merge through a merge queue, which runs `ci.yml` again (`merge_group` event) on each queued pull request merged with `main` and the entries ahead of it in the queue. Two consequences drive the whole design:

- A required status check that never reports its result **wedges the merge**. So a job that is required can never be skipped at the job level — it must always launch and report.
- The ruleset is a fixed constraint. The pipeline is designed *around* it; CI changes never edit the ruleset or the set of required check names.

## The whole integration suite runs only in the merge queue

The integration suite is the slowest and most resource-hungry part of CI, so it runs where it runs least often and still blocks the merge: once per merge-queue entry. The four `Integration Tests` shards run only on `merge_group` events with a non-inert diff. `Test` depends on them and fails, in the merge queue only, if a shard does not pass, so the queue removes the pull request. The shards are not required checks themselves: a skipped matrix job reports one check named `Integration Tests (${{ matrix.shard }})`, which every pull request now shows as skipped, so a required shard name would never report.

The suite's MongoDB files are the exception. `MongoDB 9.0 Tests` runs those that [`scripts/test-mongodb.mjs`](../../scripts/test-mongodb.mjs) selects on every pull request with a non-inert diff, with the MongoDB packages and examples, on a newer server than the other jobs use, and `Test` requires it. Atlas, MongoDB's hosted service, moves its Free and Flex clusters to a new major version by itself, so a change that breaks there should fail before it merges, and these files take only a few minutes. The script names the files it leaves out, such as the init journey, with the reason.

To run the suite on a branch before queueing it, start the on-demand workflow ([`.github/workflows/integration.yml`](../../.github/workflows/integration.yml)):

```bash
gh workflow run integration.yml --ref <branch>
```

It runs the same steps as the merge-queue shards ([`.github/actions/integration-tests`](../../.github/actions/integration-tests/action.yml)) on the branch's head commit, not merged with `main`, and its results appear as checks on that commit. GitHub runs the workflow file from the branch, so a branch created before this workflow existed must merge `main` first. It cannot run on a fork's branch. The init journey matrix (`pnpm test:init-journey`) is slower still and runs on `main` every night ([`.github/workflows/init-journey-nightly.yml`](../../.github/workflows/init-journey-nightly.yml)). Another nightly run looks whether the PostgreSQL driver knows the code of the newest version of `pg` ([`.github/workflows/pg-newest-nightly.yml`](../../.github/workflows/pg-newest-nightly.yml)). A failed nightly run posts a link to the run to Slack, through the webhook in the `NIGHTLY_SLACK_WEBHOOK_URL` repository secret.

## Build once per run, and across runs

Every job needs the workspace built. Rather than have each job rebuild the 92-package graph independently, the pipeline builds once and shares the result through a **single-writer Turbo cache**:

- A `.github/actions/setup` composite action primes two [`actions/cache`](https://github.com/actions/cache) entries — the pnpm content-addressable store and Turbo's local cache (pinned to `.turbo/cache` via `TURBO_CACHE_DIR`).
- The `build` job runs first; every other job declares `needs: build`. The Turbo cache key is the head commit SHA, so on a given run `build`'s key is a miss and it is the **only** job that writes the cache. Every other job restores that exact key and — per `actions/cache`'s documented behaviour on an exact-key hit — skips saving. Their `pnpm build` step becomes a cache hit (`FULL TURBO`) instead of a real rebuild, so the build runs for real exactly once per run.
- A restore-key (`turbo-<os>-`) warms the cache from previous runs, so even the `build` job is incremental across pushes.

The single-writer rule is load-bearing for both correctness and safety: because only `build` ever writes, the persisted cache contains build outputs only — test and coverage results can never leak into it. (An earlier shape that let every job write the same key let a non-building job win the save race and persist a build-less cache, which made downstream jobs rebuild anyway. Making every job `needs: build` is what fixes it.)

Test, e2e, integration, and coverage results are never reused across workflow runs, attempts, or commits. Their pass/fail is not a pure function of Turbo's declared inputs (services, pass-through env), so a stale "pass" could mask a real regression. Package coverage shards upload uniquely named, one-day artifacts scoped to the current workflow attempt. `Coverage` downloads the `package-coverage-*` set into one directory and verifies all four expected blob filenames before merging. GitHub makes prior-attempt artifacts inaccessible, so use **Re-run all jobs**, not **Re-run failed jobs**, when retrying this workflow; a partial rerun safely fails the four-file check.

## Skip the heavy work on inert diffs

A PR that only edits documentation should not boot Postgres and run the full test matrix. The `Detect inert diff` job emits an `inert` boolean. The non-required package-test, example-test, MongoDB 9.0, integration-test, and coverage jobs are skipped at the job level, while expensive steps of the required `E2E Tests` / `Fixtures` jobs guard on it:

```yaml
- name: Run E2E tests
  if: needs.changes.outputs.inert != 'true'
  run: pnpm test:e2e
```

Because required jobs cannot be skipped at the job level (they would never report), those jobs always launch and report green; only their *steps* are gated. Package shards, integration shards, examples, the MongoDB 9.0 job, and coverage are implementation details rather than required contexts, so they may be skipped entirely. On an inert PR the stable `Test` fan-in launches without setup and succeeds once its prerequisite checks are healthy. `Type Check` and `Build` always run but are near-free via the Turbo cache, and `Lint` always runs in full — it is exactly what validates the docs/rules/skills/README changes an inert diff is made of.

### The inert predicate

The classification lives in one place — the [`.github/actions/detect-inert-diff`](../../.github/actions/detect-inert-diff/action.yml) composite — so `ci.yml` and `preview-publish.yml` share a single allow-list rather than two copies that can drift. It is an **allow-list that fails safe toward running**: a diff is inert only if *every* changed file matches a known-harmless pattern (markdown anywhere outside `packages/`, `docs/`, `projects/`, `skills-contrib/`, `.agents/`, `.cursor/`, `.claude/`, `LICENSE`). A single unrecognized path — source, `package.json`, the lockfile, `turbo.json`, anything under `.github/workflows/` — makes the whole diff non-inert and runs everything. Nothing under `packages/` is inert, READMEs included: they ship to npm, and integration tests run the config blocks in some of them. On events other than `pull_request` and `merge_group` (e.g. push to `main`) it always reports non-inert. In the merge queue it compares each entry with the entry ahead of it, not with `main`, so a docs-only entry queued behind a code change skips the integration shards. That is safe because the queue merges a group only when every entry in it passes (`ALLGREEN`), so the code change ahead has passed its own shards.

`preview-publish.yml`'s "Publish preview" is *not* a required context, so there the whole job is skipped at the job level on inert PRs rather than gating each step.

## Constraints that shaped this

- **Hardened Allowed-Actions policy.** GitHub-created actions in the `actions` and `github` organizations are allowed as a category, while non-GitHub actions require explicit approval. Package coverage transport uses full-SHA-pinned `actions/upload-artifact` and `actions/download-artifact`, so it needs no individual allow-list entries. See GitHub's [allowed-actions documentation](https://docs.github.com/en/organizations/managing-organization-settings/disabling-or-limiting-github-actions-for-your-organization#allowing-select-actions-and-reusable-workflows-to-run) and [supply chain](../design/policies/releases/supply-chain.md).
- **No third-party cache action or remote-cache token.** Caching is first-party `actions/cache` only, preserving the fork-PR posture in [supply chain](../design/policies/releases/supply-chain.md) (fork PRs get cold caches by design).
- **Least-privilege token.** `ci.yml` grants `GITHUB_TOKEN` only `contents: read`; the caches use the runner's cache runtime token, not `GITHUB_TOKEN`. Checkout steps set `persist-credentials: false`.

## Adjacent workflows

A second PR workflow ([`.github/workflows/bundle-size.yml`](../../.github/workflows/bundle-size.yml)) reports the gzipped cost of `@internal/postgres`, `@internal/mongo` and `@internal/sqlite`, and of the Cloudflare Workers variant of `@internal/postgres`, for a single-table contract against both authoring styles (no-emit vs. emitted `contract.json`). It runs [`andresz1/size-limit-action`](https://github.com/andresz1/size-limit-action) against the bundles produced by [`examples/bundle-size`](../../examples/bundle-size); the action checks out the head and the base ref, runs `pnpm size:build` (workspace Turbo build + esbuild) in each, and posts/updates a PR comment with the head-vs-base delta for the eight entries. `pnpm size:build` fails when a runtime bundle carries control-plane code, such as a control adapter or a `family__control` entry; see [the example's README](../../examples/bundle-size/README.md#bundle).

The workflow is **not a required check** — bundle size is a signal, not a gate, and a required check holding `pull-requests: write` would widen the trust surface on every run. It reuses the same `Detect inert diff` composite so docs-only PRs skip the build entirely. The job scopes `pull-requests: write` to itself; the workflow-wide baseline stays at `contents: read` to match `ci.yml`.

The action is SHA-pinned and must be added to the repository's allowed-actions list (Settings → Actions → "Allow specified actions and reusable workflows") before the workflow can execute — see [supply chain](../design/policies/releases/supply-chain.md).

## Deliberately out of scope

- **`turbo run test --affected` package-scoped test selection** — would run only the affected packages, but correctness depends on the package dependency graph being complete, which needs its own audit.
