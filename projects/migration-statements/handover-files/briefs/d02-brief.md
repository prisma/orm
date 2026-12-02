# Fix round 1: storage takeovers, PR 1

Branch `gandhi-65/storage-takeover-sql`. Commit there (both sign-offs, no AI attribution), do not push. Same rules as `d01-brief.md`: tests first and check each can fail; one test file at a time; every build, typecheck, lint or test under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`; `mise exec --`; no whole suites or whole-repo builds; no framework-domain change outside `3-tooling/cli`; never write to /tmp.

Read both reviews in full first:
- `projects/migration-statements/slices/storage-takeover/reviews/system-design-review.md`
- `projects/migration-statements/slices/storage-takeover/reviews/code-review.md`

The decisions below are our best judgment. Where the code shows one is wrong, say so with evidence in your notes and do the better thing; do not depart silently.

## Fix in this PR

1. **The repeat question after `db update --db <url>` without `--advance-ref`** (code F01, design 4). This is data loss: answering the repeat with `--delete` deletes the new model's rows. Our choice: any `db update` that applies replaces the snapshot for the destination storage hash, with or without a ref. Change the existing test that says `--db` writes nothing to the project, and say why in the test name. Add a test: `--db` run with `--rename`, then a second run asks nothing. If you find a better fix (for example comparing against what the database itself records), take it and explain.
2. **`migration plan` with the same storage hash offers `--delete` and then refuses it** (F03, design 2). Tell the question it cannot delete, the way it is told it cannot convert, so it offers only `--rename` and states the two-migration route. A journey follows every flag the question offers.
3. **Any refusal under the same hash becomes "No changes detected"** (design 3). Narrow it to the swaps and cycles it was meant for; every other refusal is shown as a refusal. Add a test with a same-hash refusal that is not a swap.
4. **The field mechanism** (design 5, F02, F09). Renaming the old column to `prisma_deleted_<column>` breaks a column with a named index (refused with `indexIncompatible` before any question), reorders SQLite's recreate before the drop, puts a misleading rename in `migration.ts`, and points the question at the wrong operation. Replace it with a step that treats the old column as removed and the new field's column as new, so the plan is the plain drop and add a user would write. Tests: named index on Postgres and SQLite; SQLite recreate case points the question at the operation that loses data.
5. **Removed multi-table variant whose own table a new model takes** (F04). Requirement 1 covers it; ask about it like a root model.
6. **The rename offered in the question** (F08). Offer `--rename Old:New` only when the new model is stored in the removed model's table.
7. **Foreign keys referencing a taken-over table** (F06). Add a Postgres test with `ON DELETE CASCADE` from another model. Deleting rows must not silently delete other models' rows: do what the existing variant-row deletion does in the same case, and if that also cascades silently, make the question name the referencing tables, or refuse with a route. Record what you chose.
8. **Required-column enum journey** (F05): assert `MIGRATION.PRECHECK_FAILED` and that the rows are unchanged.
9. **Names** (design 6, 7): "takeover" already means the refused rename case in ADR 324 and the error reference. Rename `ModelTakeover`, `FieldTakeover`, `modelTakeovers`, `fieldTakeovers` and the test and journey file names to say what happens (for example reused table, reused column). Rename the `variantRows` locator to cover what it now holds. Check whether the new deletions get the operation-policy filter; fix if not.
10. **`deleteRows` with no filter** (design 7): if `deleteRows` required a filter before this PR, do not loosen the user-facing factory; give the every-row case its own clearly named form. If it already allowed no filter, leave it.
11. **Duplicate helpers** (F07): use `ENTITY_WORDS` and `andList`.
12. **Docs** (design 1, 8). Architecture docs state design intent and reasons only, in short sentences. ADR 324's new section: the rule and why (no mechanism, no `migration plan` walkthrough), and why a model keeps its table while a field gets a new column. Amend ADR 240: a snapshot under a storage hash is the last contract applied at that storage, and is replaced; state the consequences the design review lists. Mechanism goes in the Migration System doc, briefly. Update the error reference and skill text if behaviour changed.
13. **Records**: remove the closed gaps from `deferred.md`; record `snapshotHolds` copying the store layout as debt there.

## Done when

Each changed test file passes, typecheck and lint pass in changed packages, `pnpm lint:deps`, `pnpm lint:ratchets`, `pnpm check:upgrade-coverage --mode pr`, and the error-code check pass. Update the upgrade note if behaviour changed. Append to `wip/storage-takeover/d01-notes.md`. Report: what changed per item, departures and why, tests that failed first.
