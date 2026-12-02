
## Upgrade notes

- `upgrade-instructions/pending/sql-reused-storage/app/instructions.md`, for application authors on PostgreSQL or SQLite: the new question, the route when the storage hash does not change, the shared contract snapshot, pipeline writes and the new refusals.
- `upgrade-instructions/pending/sql-reused-storage/extension/instructions.md`, for authors of SQL targets: the new required methods and the renames in the API changes above.
- `upgrade-instructions/pending/db-init-db-update-ref-rule/app/instructions.md`, the existing note on refs in CI: a pipeline now commits the new files under `migrations/snapshots/`, where it used to be told to give an earlier run `--advance-ref`.

The Cloudflare Worker example commits the snapshot its own `db init` now writes, under `examples/prisma-8-cloudflare-worker/migrations/snapshots/`.

## Design records and docs

- The decision record on contract snapshots (ADR 240) says a snapshot is the contract whose questions were last answered at its storage hash, and that a write failure after the apply is a warning.
- The decision record on matching a removed object to a new one (ADR 324) gains the rule above, its reasons and the variant exception.
- The decision record on stored file format versions (ADR 331) says `db update` refuses on an unreadable snapshot.
- The decision record on refs in CI (ADR 343) records the reversal described above.
- The Migration System doc, the error reference and the CLI README follow.

## Skill update

`skills/prisma-8/references/migrations.md` gains an item on the new question, its two answers, the route when the storage hash does not change, and the new refusals. `skills/prisma-8/references/migration-model.md` says the contract snapshot is written whether or not a ref advances.

## Testing performed

- Unit tests in the SQL family (`statement-planning.reused-storage.test.ts`), both targets (`planner.reused-storage.test.ts`) and the CLI (`data-loss-question.test.ts`, `db-update.test.ts`, `migration-plan.test.ts`), which assert each message's whole text.
- End-to-end tests against real PostgreSQL and SQLite databases that follow every flag each question offers and check the rows afterwards: `test/integration/test/cli-journeys/reused-storage.e2e.test.ts`, `reused-storage.sqlite.e2e.test.ts`, `reused-storage-shared-snapshot.e2e.test.ts` and `storage-contract-real-planner.e2e.test.ts`.
- Manual testing of the CLI against real databases with rows, under `db update` and under `migration plan` plus `db migrate`: `projects/migration-statements/manual-qa-reports/2026-12-01-qa-reused-storage-sql-messages.md`.
- The whole suites run in CI.

## Not covered

- **MongoDB** still matches models by collection. It follows in the next pull request.
- **Each database recording its own previous contract.** The shared snapshot means the first answer decides for every database at a storage hash; the lasting fix needs a change to what the database stores, and is recorded in `projects/migration-statements/deferred.md`.
- **`migration plan` writes the migration folder before it fails on a snapshot folder it cannot read.** The same holds on `main` when the folder cannot be written; recorded in the same file.
- **MySQL and MariaDB** do not plan migrations through the statement planner, so they do not ask this question. They appear above only because they re-export a renamed type.
- **PostgreSQL native enums** (`pg.enum(...)`) accept no enum flags at all, on `main` as here, so a replaced member is not asked about. Tracked in `projects/migration-statements/plan.md`.

## Alternatives considered

- **Keep matching by table and add a warning.** The rows would still change meaning silently for anyone who does not read warnings, including agents.
- **Refuse the change outright.** The user often means the rename, and a refusal gives no one-step way to say so.
- **Keep "No changes detected" on `migration plan` when the storage hash is unchanged.** It hides exactly this change, and a check that turns refusals into "no change" also hides other refusals that protect data.
- **Replace the contract snapshot on every run that applies.** It stops the repeat question, but a run against a new, empty database would then decide for every other database without anyone being asked.
- **Under `migration plan`, delete the rows through two migrations**, one that leaves the storage and one that comes back. A route through two migrations ends where it began, so a database already at that storage runs neither.
- **Drop the old column by first renaming it to a temporary name**, so the planner's ordinary comparison of old and new schema removes it. That rename is refused for columns with named indexes, and it writes a misleading rename into the migration file.

## Notes for the reviewer

The decision to weigh is the shared contract snapshot: the first answer at a storage hash decides for every database there ("When the database does not change at all"). The rest follows from asking the question at all.

## Checklist

- [x] All commits are signed off.
- [x] Tests are updated.
- [ ] Fix the cause everywhere: MongoDB, the only other family, has the same fault and is fixed in the next pull request.
- [x] The Skill update section is filled in.

Agent: gandhi-65
