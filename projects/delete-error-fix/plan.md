# Plan: delete `fix` from Prisma ORM's errors

This plan divides [the spec](spec.md) into pull requests.

## What decides the order

- **A place that shows errors changes before the errors do.** A `migration.ts` run, the editor and others print only `fix` today, and our agent skill sends agents to `fix`, so they all learn about next actions first.
- **The comparison of old and new advice is the riskiest part,** so the first slice builds it and tries it on the hardest texts.
- **A release can be cut between two of our pull requests.** The first conversion that merges therefore brings the upgrade instructions for applications with it, and each description says what is true for users after that pull request.
- **The field itself goes last.** Then a forgotten place no longer compiles.

## What is open

Whether an old `fix` from an already published extension is turned into a next action until version 9 ([spec](spec.md#extensions-that-are-already-published)). Slice 6 depends on it, because it removes the option `fix` and brings the upgrade instructions for extension authors. Slices 1 to 5 are right either way.

## Slices

Each slice is one pull request.

| Slice | Outcome when it has merged | Depends on |
| --- | --- | --- |
| 1. Showing next actions, and the check | Every place that shows an error's advice shows its next actions, also in a log of an error that wraps ours, and code that copies an error passes them on. Every published function that raises an error accepts `nextActions`. The script that compares the advice of two versions exists and was tried on real texts. | nothing |
| 2. Foundation and framework | The errors of `packages/1-framework`, apart from the CLI package, carry their whole advice in `nextActions`. The upgrade instructions for applications are in. | 1 |
| 3. CLI, first part | The same for the errors of `init` and those in `cli-errors.ts` of `packages/1-framework/3-tooling/cli`. | 5 |
| 3b. CLI, second part | The same for all other errors of that package. | 3 |
| 4. SQL | The same for the SQL family, the PostgreSQL, SQLite, MySQL and MariaDB targets, and the SQL ORM client. | 1; merges after 2 |
| 5. MongoDB and extensions | The same for the MongoDB family and target, and for pgvector, PostGIS, Supabase and the query cache. | 4 |
| 6. The field goes | No error and no public type has `fix`. Docs, skills, rules and comments describe the finished state. | 2 to 5 with 3b |
| 7. Wrong advice | Advice that was wrong before this work, and that the conversions found, is right. | 6 |

Slices 2 to 5 touch different packages, so they are built two at a time. Each starts from `main` once slice 1 has merged, or from slice 1's branch until then.

### Slice 1: showing next actions, and the check

- **Acceptance, showing:** each place that the spec names has a test in which an error with several next actions shows every label, command and URL, and no `{bin}`. An error that has only `fix` is shown as before, word for word. `console.error` of an error that wraps ours, once and twice, prints the advice in full.
- **Acceptance, raising:** the six published factories accept `nextActions` beside `fix`, with a test for each, and `MigrationToolsError` accepts either. No error is converted.
- **Acceptance, the check:** the script fails when a sentence is removed from a piece of advice, and when `SNAPSHOT_REMAKE_ADVICE` loses its `fix` and gets no new actions. The sentences that were moved with other words stand in one file for each slice, `advice-moved/<slice>.json`, and a test shows that the files of two slices don't disturb each other.
- **Trial:** the implementer converts `format-version.ts` and `control.ts` on a throwaway branch, runs the script on them, and reports how many pieces of advice needed an entry in that file. If it is more than about one in ten, the comparison changes before slice 2 starts.
- **Docs:** the files in `skills/prisma-8/references/` that name `fix`, and the introduction of the error reference, say to follow `nextActions`, and that an error without any may still have `fix`.
- **Validation:** the test files of the changed code, typecheck and lint of their packages, and the script on an unchanged tree.

### Slices 2 to 5: conversions

- **Acceptance:** no error in the slice's packages sets `fix`. The script passes from the commit where the branch left `main`, with the slice's own file of moved advice. Tests that asserted `fix` assert the whole `nextActions`, also tests in other packages. The reviewer has read every piece of advice that isn't word for word the same. No code, exit code or `meta` has changed. Entries of the error reference that name the `fix` of a converted error change with it.
- **Declarations:** slices 4 and 5 change extensions or the packages that applications import, so CI asks each for an `extension` declaration of its own. If extension authors have nothing to do, it is a file with `changes: []`.
- **Validation:** the script, the test files that the change touches, typecheck and lint of the changed packages. CI type-checks the whole repository and runs `pnpm fixtures:check`.
- **Slice 2 also** brings the upgrade instructions for applications, in `upgrade-instructions/pending/`. They and the description say to read `nextActions` and to fall back to `fix`, because both occur until slice 6. Published functions keep their option `fix` until then.
- **Slice 2 also** converts `MIGRATION.CONTRACT_SNAPSHOT_MISSING` and the format version errors together with the places that copy them, `contract-at-errors.ts` and `ref.ts` in the CLI and `toConfigLoadFailure` in the config loader. Their `fix` says more than their actions, so the copies pass `nextActions` on only from then. The reviewer checks these three by hand, because the script notices a forgotten one only with `--final`. It converts `errorDatabasePoliciesReadFailed`, whose advice `migration status` doesn't show today.
- **Helpers that hand a `fix` on** take next actions in their slice: `contract-ref-forms.ts` in slice 3, there with `RefResolutionWrongGrammar` in the migration package, `contract-space-aggregate-loader.ts` in slice 3b, two functions in MySQL's `errors.ts` and `errorConfigUnreadable` of the PostgreSQL adapter in slice 4. In slice 5, `readingAt` in `mongo-ops-serializer.ts` passes on the actions of the error that it raises again.
- **Slice 3b also** lets `nextActionWithoutConnectionString` in the CLI accept a malformed next action, such as one without a label. Today it throws on one when a command holds a connection string.
- **Slice 3 is the largest** and overlaps with prisma/orm#31700, #31635, #31617, #31615 and #31606. If one of them merges first, the slice merges `main` and converts what came in. It is two pull requests, because one would be too large to review in one sitting.
- **Slice 4** includes `packages/3-targets/0-shared`. It has the most repetition between databases. The PostgreSQL texts are converted first, and the others follow their wording.
- **Slice 5** meets many open MongoDB pull requests, so it merges `main` before each review.

### Slice 6: the field goes

- **Acceptance:** the spec's acceptance criteria that don't concern the hosted page. The chosen design for extensions that are already published is built, with a test that calls the published functions as an extension released with 8.0.1 does.
- **If an old `fix` is translated,** each of the eight published ways to raise an error reads its actions through one internal function in `@internal/utils`, `nextActionsOf(options)`. Only that function knows the word `fix`, so version 9 deletes one branch. A translated `fix` replaces the advice that a factory has of its own, as `fix` does today. If it is ignored, all eight read `options.nextActions`.
- **The pull request says** which published ways to raise an error accept an old `fix`, and until when, and why the removal is a bug fix. It holds the final text for the release notes, and names the change in ADR 239 that keeps `nextActions` optional on a raised error in version 8.
- **Odd next actions from an extension:** an entry that throws when it is read, or that refers back to its own error, neither hides the error nor floods a log. The JSON example in the skill's `debug.md` parses.
- **`unboundMisplacement`** in `postgres-extension-schema-node.ts` has a property `fix` that isn't part of an error. It gets another name, so that `--final` finds nothing.
- **Contents:** the types and options, the code that still shows `fix`, the records in `api-breaks.json`, the instructions for extension authors, the final instructions for applications, ADR 239 and the other docs in the spec. New errors that arrived with `fix` from other pull requests are converted here.
- **Validation:** the script with `--final`, `pnpm build`, and CI's API compatibility job. The pull request links the passing run and the list that the reviewer read of each earlier slice.

### Slice 7: advice that was wrong before

The conversions move text and don't judge it. What they find wrong on the way is corrected here, in one pull request after slice 6, with a test for each. The exception is a wrong text that the conversion would turn into a `run-command`, because a program may run it: that is corrected with its conversion. Slice 2 does so for the errors that advise emitting a migration again, and slice 4 corrects `RUNTIME.LC_MONETARY_NOT_C`, because its old order led to wrong amounts of money.

- `CONTRACT.SIGNATURE_ROW_CORRUPT` in the SQL family's `verify.ts` advises `db sign`, which fails the same way until the row is deleted. Users see this text only where a log prints the `cause`.
- `MIGRATION.INVALID_OPERATION_ENTRY`, in the SQL family and in `mongo-ops-serializer.ts`, advises changing `migration.ts` and emitting the migration again, without saying that this is right only if no database has applied it.
- Failures in `mongo-runner.ts` and in the SQL family's `variant-storage-moves.ts` say in `why` to change and run `migration.ts`, without that condition.
- `MIGRATION.REF_SET_BUNDLE_NOT_FOUND` advises `pnpm fixtures:check`, a script of this repository that no user has.
- `MIGRATION.SNAPSHOT_MISSING` for a ref without a file advises `migration ref set <ref> <hash>`. While the migration graph is empty, that refuses every hash.
- `planThenApply` in the CLI tells the reader to review renames and data steps only after the action that applies the migration.
- `MIGRATION.NOTHING_TO_CREATE` has its advice only in `why`.
- `db verify` says that running it again removes the record of an unused extension. The next `db update` does that.
- The CLI advises running `migration.ts` without the condition when `createdAt` is a string (`migrationTsKeepsItsHash`), although an edited `createdAt` or `migration.ts` gives another hash. The three `MIGRATION.CHECK_*` entries of the error reference that repeat this advice change with it.

## After slice 7

- [ ] Manual check of the built CLI, a `migration.ts` run and the editor.
- [ ] Delete `projects/delete-error-fix/` with the script, in a small pull request of its own after the manual check.
- [ ] Open a ticket for the errors whose actions hold a command only inside a label, from the report of slice 3, and for the SQL errors that say "emit the contract again" without naming the command. It also names the upgrade addresses that `signAsTheUpgradeGuideSaysAdvice` holds in labels. The same ticket names errors that raise a new error from a caught one and leave its advice only on the `cause`, such as `wrapEncodeFailure` in the MongoDB adapter.
- [ ] After the release, check that the hosted error reference describes `nextActions` and not `fix`, and close TML-4613 and TML-4069.

## Status

| Slice | State |
| --- | --- |
| 1 to 5, with 3b | done |
| 6, 7 | not started |
