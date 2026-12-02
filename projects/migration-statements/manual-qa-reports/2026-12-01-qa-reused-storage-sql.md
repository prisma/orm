# Manual QA, round 2 — reused storage on PostgreSQL and SQLite (storage takeovers, PR 1)

Date: 2026-12-01. Branch `gandhi-65/storage-takeover-sql`, tip `9a2438eb06`.

Status: done. Every answer kept or let go of the data as it promised, on both databases and under both commands. The same-storage route now reaches every database. Six of the seven round 1 faults are fixed or now stated in the messages; native enums are unchanged and recorded in the plan. New faults: one of medium severity (a corrupt stored contract makes `db update` skip the question), one medium fault outside this branch, and several low ones. None lost data that an answer did not promise to lose.

## Setup

- The `dist` of every package the branch changes (CLI, SQL family, schema IR, both targets, PostgreSQL adapter) was newer than its source. No build was run.
- PostgreSQL 15.16, local cluster in `wip/storage-takeover/qa/pgdata`, port 55439, started with `LC_ALL` set and no Unix socket. Stopped at the end.
- Projects and helpers are in `wip/storage-takeover/qa/`, as in round 1. New in this round: `two.sh` (a database brought to the origin with rows, and a second one made by `db init --db` at the destination), `mp2.sh` (two databases at the origin through `migration plan` + `db migrate`, both with rows), `qb.sh` (SQL against the second database). Contracts added to `ctr/`: `fq*` (required field), `pk*` (primary key column), `rk*` (column a foreign key references), `ck*` (checks and expression or partial indexes). Projects of this round are named `a*`, `b*`, `e*` and `r2*`.
- Every run used `--no-interactive`.

## Round 1 faults, re-run

| Round 1 fault | Now |
| --- | --- |
| 1. The two-migration route for `--delete` reached one database only | Fixed. The route is now: change the data by hand in each database, then record the answer once. Followed below (scenario 2) on two databases each, for a model, a required enum column and a required field, on both databases. |
| 2. Variant `Bug` taken by root model `Defect`: offered `--rename` failed | Fixed. The question offers only `--delete Bug`. `--rename Bug:Defect` typed anyway is refused before anything runs, with a three-plan route. The three-plan route was not followed. |
| 3. PostgreSQL native enums not covered | Unchanged: no question, rows read as `VOIDED`. Recorded as row 9 of `plan.md`. |
| 4. An answer on one database answers for every database | Now stated in the question and in a warning after `--delete` (scenario 1). Behaviour as designed. |
| 5. Advice after the required-column precheck stop was partly untrue | Fixed. It now says: "rename to the member that already stores the value: run `prisma db update --rename Status.CANCELLED:Status.VOIDED`". |
| 6. Field question offered `<new name>` when another field was also added | Fixed. With `alias @map("n")` and a new `bio`, it offers `--rename User.nick:User.alias`. |
| 7. Wording | Fixed. The question now says "New model "Person" is stored where model "Account" was" (and the same for fields and enum values; `Role` names `Role.N`). The cascade text says to change the references. SQLite says "Recreate table users without column n". |

## Scenarios

### 1. Two databases at one storage

`a1` (PostgreSQL): the default database at `Account` with two rows; `db init --db <a1b>` at `Person`.

- `db init` applies and warns: "Kept the contract snapshot of this storage: it holds an earlier contract, and a plan from it to this contract asks questions this run did not answer. … give the answer on a database that holds the earlier data; --rename keeps the rows in either."
- `db update` on either database asks the model question, with the same note added.
- Answered on the new, empty database with `--delete Account`: it warns "In each other database that still holds the earlier data, do by hand what this run did: delete the rows of model "Account"". Then `db update` on the old database asks nothing and its two rows read as `Person`. That is what the warning says.
- `a2` (PostgreSQL), answered on the old database with `--rename Account:Person`: no operations, rows kept, and both databases then ask nothing.
- `a3` (SQLite), answered on the old database with `--delete Account`: rows deleted, and the new database then asks nothing.

### 2. The same-storage route under `migration plan`

Two databases at the origin with rows, then the destination with the same storage hash. The question offers only the rename and gives the route.

| Subject | Project | Route followed | Result |
| --- | --- | --- | --- |
| Model `Account` → `Person` | `b1` (PostgreSQL), `b5` (SQLite) | Delete rows by hand in both, then `migration plan --rename Account:Person` | "No changes to plan", no migration written; the snapshot names `Person`; `db update` on both asks nothing |
| Required enum column, `CANCELLED` → `VOIDED = "cancelled"` | `b2` (PostgreSQL), `b6` (SQLite) | Set the rows to `"open"` in both, then `migration plan --rename Status.CANCELLED:Status.VOIDED` | The same |
| The same, other route | `b3` (PostgreSQL) | `db update --delete Status.CANCELLED` before the change by hand stops at the precheck, nothing changed. After the change by hand in both, it applies, warns about the other databases, and the second database asks nothing | As promised |
| Required field `nick @map("n")` → `alias` | `b4` (PostgreSQL) via `migration plan --rename`; `b7` (SQLite) via `db update --rename` | Change the values by hand in both, then record the rename | Values set by hand kept in both; nothing asked afterwards |

### 3. A reused column that is a primary key or that a foreign key references

`id @id @map("uid")` → `key @id @map("uid")`, and `code @unique @map("c")` (referenced by `orders.account_code`) → `ref`. Both databases, `db update` and `migration plan`, with and without a storage change.

- Refused before asking, `MIGRATION.PLANNING_FAILED`: "Cannot drop column "users"."uid": it is the primary key of table "users"" and "…the foreign key of table "orders" references it". The advice explains why `--delete` cannot work and offers the rename, then a change by hand in each database.
- `--delete User.id` typed anyway is refused the same way.
- The rename, followed: no operations (plus the new column where the storage changed), rows and references kept, the next run asks nothing.

### 4. Check constraint and expression index on the table of a reused column (PostgreSQL)

Table `users` with checks `age > 0` and `length(n) > 1`, expression indexes `lower(email)` and `lower(n)`, and in a second variant a partial index on `email` where `(n IS NOT NULL)`. SQLite rejects both checks and expression indexes in the contract, so this is PostgreSQL only.

- `--rename` under `db update`, and under `migration plan` with and without a storage change: no operations (or only "Add column bio"). The object ids of every check and index are unchanged. Values kept.
- `--delete User.nick` under `db update`: drops the check on `n`, the index on `lower(n)` and the partial index, drops and adds `n`, then adds the three back. The check on `age` and the index on `lower(email)` keep their ids. Under `migration plan` with a storage change: the same 7 operations. `db verify --schema-only` clean, and the next run plans nothing.
- A check whose SQL holds `n` only in a string literal (`email <> 'n'`) is also dropped and added again (fault 5).

### 5. A corrupt stored contract file

The snapshot of the origin (`migrations/snapshots/<hash>/contract.json`) was changed, then the destination with model `Person` in the same table was applied.

| File | `db update` | `migration plan` |
| --- | --- | --- |
| Invalid JSON, or empty | Warns that it cannot read the snapshot and plans without it. Asks nothing; the row reads as `Person`. Replaces the snapshot and says so. | Refused: `CONTRACT.VALIDATION_FAILED`, "restore it from version control", or delete it and run `db migrate --advance-ref db` |
| Valid JSON with `formatVersion` but no contract | The same as invalid JSON. The two lines give different reasons (hash mismatch, then structural validation). | Refused: `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, with routes |
| Valid JSON with no format version | Refused: `CONTRACT.FORMAT_VERSION_MISSING`, with no next step | Refused, "Restore the snapshot from version control" |
| File deleted, folder kept | Plans without it with no message; asks nothing; writes a new snapshot | Not run |

## Faults

1. **Medium. With a corrupt stored contract, `db update` skips the question and destroys the evidence.** With invalid JSON, an empty file, or JSON that is not a contract, `db update` plans without an origin. It cannot see that `Person` reuses `Account`'s table, so it asks nothing, the rows read as `Person`, and the snapshot is replaced with the new contract. After that, no command will ask, unless the user restores the old file from version control first. Its warning does not say this: it says "the questions about data it would lose name what they remove by its storage name", which suggests the questions still come. `migration plan` on the same file refuses and says to restore the file from version control, which is the safe behaviour. Suggest `db update` either stops the same way or says plainly that a reused table, column or value cannot be detected and to restore the file and run again.
2. **Medium, not this branch. PostgreSQL partial indexes in most written forms fail `db update` on a fresh database.** `@@index([email], where: sql\`id > 0\`)` or `` where: sql`n is not null` `` fails with `MIGRATION.SCHEMA_VERIFY_FAILED` "mismatch: database/public/users/index:…" ("The failed apply changed nothing"). Written as `(n IS NOT NULL)`, the form PostgreSQL prints, it works. The branch does not change index verification, so this is probably on `main` too.
3. **Low. A stored contract with no format version stops `db update` with no next step.** `CONTRACT.FORMAT_VERSION_MISSING` shows a "why" and no "→" line. `migration plan` gives "Restore the snapshot from version control". Other corrupt files are replaced by `db update`, so this case is treated differently from the rest.
4. **Low. Corrupt-file messages.** For JSON that is not a contract, the two lines give two different reasons (the hash does not match, then the structure is invalid), and the first ends with "written..". A deleted `contract.json` in a kept snapshot folder gives no message at all.
5. **Low. A needless drop and re-add.** On `--delete` of a field, a check whose SQL contains the column's name only in a string literal (`email <> 'n'`) is dropped and added again. No data lost; the check is validated again. Known in `d01-notes.md` (round 4).
6. **Low. "Database already matches contract" beside an operation.** When `--delete` finds no rows to change (an empty database, or no row holding the value), the run prints "✔ Database already matches contract" above "⚠ Delete every row of "accounts"" or "⚠ Remove value "cancelled"…". When rows were changed it prints "Applied 1 operation(s)". Probably older than the branch.
7. **Low. Long and partly irrelevant text.**
   - The shared-snapshot note (about 70 words, ending "A database created at the new contract holds data written for it…") is added to every `db update` question at an unchanged storage, also in a project with one database.
   - Under `migration plan` at the same storage, where `--delete` is not offered, the foreign key question still says "Deleting these rows also fails the apply if a row of "orders" references them".
   - The field route ends "--delete would remove the stored values and add the field again empty, losing the values you set", though `--delete` is not offered there, and a required field cannot be added empty.
   - The key-column advice: "change the values of the column, and of the columns of table "orders" that refer to them yourself" reads awkwardly.
8. **Open from round 1. PostgreSQL native enums** (fault 3 of round 1). No question and no statements. Recorded as row 9 of `plan.md`.

## Not run

- The three-plan route for a variant taken by a root model.
- Interactive prompts (TTY).
- MongoDB (second pull request).
