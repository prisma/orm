# Merge round: main into storage takeovers PR 1 (prisma/orm#31295)

Same branch and rules as `d02-brief.md`: one test file at a time, every heavy command under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, `mise exec --`, no suites or whole builds, no framework-domain change outside `3-tooling/cli`, never /tmp, stage files by path. Do not push (I push). Never rebase or force-push; finish the merge commit that is in progress.

A `git merge FETCH_HEAD` of `origin/main` (e32c890267) is in progress with conflicts in:

- `packages/1-framework/3-tooling/cli/src/orm/db/init.ts`
- `packages/1-framework/3-tooling/cli/src/orm/db/update.ts`
- `packages/1-framework/3-tooling/cli/README.md`
- `docs/architecture docs/subsystems/7. Migration System.md`
- `docs/reference/error-reference.md`

What each side did:

- **Main (prisma/orm#31291):** in CI, `db init` and `db update` leave the development database's ref alone, and a ref they cannot write no longer fails the run. It moved ref advancement into `cli/src/orm/db/ref-advancement.ts` (`refAdvancementDecision`, `refAdvancementRefusal`, `prepareRefAdvancement`, `planOrApplyRefFields`, a `RefPointerWriter`) and added `--no-advance-ref`.
- **This branch:** `db init` and `db update` record the contract snapshot of the storage they applied (`prepareAppliedSnapshot`, `recordStorageContract` in `control-api/operations/storage-contract.ts`) whether or not a ref advances, with `answered` true only when the run answered every question; the recording warning is reported before the ref advances; an unreadable snapshot refuses with `MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE`.

Keep both intents. Main's ref decision and its CI behaviour govern the ref; this branch's snapshot recording runs on every apply, independent of the ref decision, and before the ref is written. If main's `prepareRefAdvancement` also writes or reads the snapshot, make sure the snapshot is prepared and recorded once, by this branch's path, and that the ref then points at the hash recorded. Remove helpers from `control-api/operations/ref-advancement.ts` that nothing uses after the merge. For the docs, keep main's text and this branch's text, each at the altitude it had.

Then: rebuild once with a filtered build of what the CLI needs, under the lock. Run the touched and related test files one at a time: `test/orm/db-update*.test.ts`, `test/orm/db-init*.test.ts`, the ref-advancement tests main added, `db-sign.ref-write-failure.test.ts`, and the reused-storage journeys. Typecheck and lint the CLI package, `pnpm lint:deps`. Also check `api.txt` and `api-breaks.json` merged cleanly for the CLI package if it has them.

Commit the merge with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"` and no AI attribution, plus any fix commits on top. Append a "Round 29: merge of main" section to `d01-notes.md`. Report each conflict and how you resolved it, tests that failed and why, and exact journey counts.
