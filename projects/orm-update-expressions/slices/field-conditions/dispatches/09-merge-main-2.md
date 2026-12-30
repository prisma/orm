# Brief: D9 second merge of `origin/main`

## Why

Pull request 31353 is approved and set to merge automatically, and it conflicts with `origin/main` again. Main gained `fad9cac4d2a62` (#31340, `updateFirst` takes a callback, and the update methods take expressions in the object form) and `ecdb88d1694f0` (#31319, CLI only). A trial merge conflicts in three generated files only: `packages/9-public/@prisma/orm-family-sql/api.txt`, `packages/9-public/@prisma/orm-family-sql/api-breaks.json` and `packages/9-public/@prisma/orm-extension-supabase/api-breaks.json`. `README.md`, `collection.ts` and `types.ts` of `sql-orm-client` merge without a conflict.

## Task

Merge `origin/main` into this branch with `git merge origin/main` (a merge, not a rebase: the pull request is open and approved), resolve the three files as dispatch 7 did, and bring the slice to the state the slice spec describes on top of what main now has.

- `api.txt`: take either side, then regenerate with `pnpm build` and `pnpm api:update`.
- `api-breaks.json`: every record of `origin/main` stays; every record of this slice stays; where both sides have a record for the same export, the reason is main's reason followed by this slice's reason. Recompute the fingerprints of the records the regenerated `api.txt` moves, with `scripts/public-api/fingerprint.mjs`. Local `pnpm api:compat` does not run (`ERR_PNPM_TRUST_DOWNGRADE`); do not try to make it run.
- Check the other four `api-breaks.json` files this slice touches for records of exports main changed.

## What main has that this slice meets

#31340 adds a callback form of `updateFirst` and lets the object form of the update methods take expressions. On this branch a field comparison is a typed expression of the contract's boolean codec, so after the merge it may compile as the value of a Boolean field in positions that did not exist when the slice was written. Report, with a probe, in which new positions it compiles and what nullability rule applies. Do not add tests or documentation for those positions in this dispatch; the orchestrator takes the report to the operator. The existing `updateAll` tests of this slice stay as they are.

## Scope

**In:** the merge commit and its resolutions; a follow-up commit for the regenerated `api.txt` and fingerprints; a sentence of this slice's README text or instruction files that main's change makes false (not merely incomplete), fixed in its own commit.

**Out:** any change to what main merged; new tests for `updateFirst` or the object form; `spec.md`, `plan.md`; the whole integration suite (a hook refuses it; do not work around it); push; GitHub.

## Completed when

- [ ] `git status` is clean, `git log --oneline origin/main..HEAD` shows the merge and the follow-up commits signed off, and `git merge-base --is-ancestor origin/main HEAD` succeeds.
- [ ] The hand-written slice diff is the same before and after: `git diff -U0 origin/main...HEAD -- . ':(exclude)projects' ':(exclude)**/api.txt' ':(exclude)**/api-breaks.json'` after the merge has the same changed lines as `git diff -U0 0eaeaa251128f... 42e2fe696286d` did against its base before it, except lines this dispatch changed on purpose, each named in the report.
- [ ] The gates below pass, or a failure is shown to fail on `origin/main` as well.

## Validation gates

```bash
CI=true pnpm install
pnpm build
pnpm typecheck
pnpm lint:deps
pnpm --filter @internal/sql-orm-client lint && pnpm --filter @internal/sql-orm-client test
pnpm --filter @internal/sql-relational-core test
pnpm --filter @internal/mysql-live-tests typecheck
pnpm --filter prisma-8-demo test test/declaration-emit.test.ts
pnpm api:update && pnpm api:check
pnpm check:upgrade-coverage --mode pr --prev origin/main --head HEAD
pnpm lint:docs && pnpm lint:doc-links && pnpm api:break-reasons
```

Plus the tests of `@prisma/orm-better-auth` with its own script, and, with the integration package's own script and by path, `test/sql-orm-client`. Known local failures that are not this slice's: `prisma7-adoption#typecheck` (engine download), `pnpm test:scripts` (EACCES).

## Rules

As in the brief of dispatch 1. Commits signed off (`git commit -s`; the hook can take over two minutes). No rebase, no `git stash`, no `git reset --hard`, no `--no-verify`, no push. No code comments.

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 60 minutes of wall clock.
- **Heartbeat:** as before, with `d9` in each line.
- **Halt conditions:** a conflict outside the three generated files; a call that compiles on `origin/main` stops compiling after the merge and is not named in the spec as a break; a sentence of this slice's documents cannot be made true without a design choice; the hand-written diff against `origin/main` passes 960 lines. Stop with the merge finished or aborted, never half done, and report.

## Return shape

1. Each conflict and how it was resolved; the records joined, by package and export.
2. The probe of a field comparison as an update value in main's new positions: where it compiles, where it does not, the compiler output.
3. Follow-up commits and why each was needed.
4. Each gate with its result.
5. `git log --oneline origin/main..HEAD | head -5` and `git diff --shortstat origin/main...HEAD -- . ':(exclude)projects' ':(exclude)**/api.txt' ':(exclude)**/api-breaks.json'`.
