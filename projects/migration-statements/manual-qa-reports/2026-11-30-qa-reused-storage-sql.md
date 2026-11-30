# Manual QA — reused storage on PostgreSQL and SQLite (storage takeovers, PR 1)

Date: 2026-11-30. Branch `gandhi-65/storage-takeover-sql`, tip `fb73b80684`.

Status: done. Every case the spec names asks, and every answer it offers keeps or lets go of the data as it promises, under `db update` and `migration plan` + `db migrate`, on both databases. A run after an answer asks nothing. No answer lost data it did not promise to lose. Faults found: three of medium severity (none loses data) and several low ones, listed at the end.

## Setup

- `dist` of the CLI, the SQL family and both targets was built at 22:41, after the last source change on the branch; no build was run.
- PostgreSQL 15.16 (Homebrew), a local cluster in `wip/storage-takeover/qa/pgdata` on port 55439, one database per project. SQLite through the `sqlite` target, one file per project.
- Projects under `wip/storage-takeover/qa/<name>`, using the `node_modules` of `examples/prisma-8-demo` (PostgreSQL) and `examples/prisma-8-demo-sqlite`, and the public config `@prisma/orm-postgres/config` / `@prisma/orm-sqlite/config`.
- Helpers in `wip/storage-takeover/qa/`: `mk.sh` (new project), `c.sh` (write a contract from `ctr/`, emit, run the CLI), `p.sh` (run the CLI), `q.sh` (run SQL), `du.sh` / `mp.sh` (bring a project to the origin with `db update`, or with `migration plan` + `db migrate`, and add rows), `grid.sh` (each answer × each database × each command: ask, answer, run again, show rows). Logs: `cols.log`, `fields-opt.log`, `fields-req.log`, `enum-opt.log`, `enum-req.log`, `role.log`, `variant*.log`, `cascade.log`.
- The PostgreSQL server was stopped at the end.

## Results

| # | Scenario | Projects | Verdict |
| - | -------- | -------- | ------- |
| 1 | Model `Account` removed, `Person` added in `accounts` (same storage) | `tu1`, `tu2`, `tp1`, `tp2`, `su1`, `su2`, `sp1` | Pass |
| 2 | The same, with `Person` also adding `age` (storage changes) | `col*` | Pass |
| 3 | Field `nick @map("n")` removed, `alias @map("n")` added, named index; optional and required | `fo*`, `fr*`, `fx*`, `fb*` | Pass, fault 6 |
| 4 | Enum `CANCELLED = "cancelled"` replaced by `VOIDED = "cancelled"`, optional and required column | `eo*`, `erq*`, `er*`, `erx` | Pass, fault 5 |
| 4b | `Role` case | `ro*` | Pass |
| 4c | The same on a PostgreSQL `native_enum` | `naRE`, `naDE` | Fault 3 |
| 5 | Multi-table variant `Bug` removed, root model `Defect` added in `bug` | `vv*`, `vd*` | `--delete` passes; `--rename` fault 2 |
| 6 | `accounts` referenced by `orders` with `ON DELETE CASCADE` (and `Restrict`) | `fk*`, `frpg` | Pass |
| 7 | `migration plan` when the storage hash does not change | `tp1`, `tp2`, `sp1`, `fo*mp*`, `eo*mp*`, `er*` | Pass, fault 1 |
| 8 | `db update --db <url>` without `--advance-ref`, run twice | `dd`, `ee` | Pass, fault 4 |

### 1. Model whose table a new model takes

Both commands, both databases, no flag:

```
✘ [CLI.CONSENT_REQUIRED] …
  why: Delete every row of "accounts" would lose the data of model "Account".
→ Run the command again with --rename Account:Person
→ Run the command again with --delete Account
```

`migration plan` (same storage) drops the `--delete` line and adds: "The origin and destination contracts have the same storage, so --delete is not offered: db migrate refuses a migration that starts and ends at the same storage. To let the data go, make the change in two migrations…".

- `db update --rename Account:Person`: no operations, "rename model "Account" to "Person" (no operations)"; rows kept. Next run: no operations, no question. `db verify --schema-only` clean.
- `db update --delete Account`: one operation, "⚠ Delete every row of "accounts"". Table kept, 0 rows. Next run asks nothing.
- `migration plan --rename Account:Person`: "No changes to plan: the statements need no operations", no migration written; next `migration plan`: "No changes detected"; rows kept.
- `migration plan --delete Account` typed anyway: the same question again, without `--delete`. Nothing written.
- Two-migration route (`tp2`), followed: plan with the model removed (asks, `--delete Account` plans "Drop table"), apply, plan with `Person`, apply. Ends with an empty `accounts`; `migration status` up to date; `db verify --schema-only` clean. See fault 1 for other databases.

SQLite output is the same apart from the hash.

### 2. The same, with a new column

Both commands ask the same question with both flags. `--rename`: "Add column "age"" only, rows kept with `age` NULL. `--delete`: "Delete every row of "accounts"" first, then "Add column", 0 rows. Next run asks nothing. `node migration.ts` reproduces `ops.json` (`colpgmp2`, `colsqmp2`).

### 3. Field whose column a new field takes

- PostgreSQL asks "Drop column "n" from "users" would lose the values of field "User.nick""; SQLite asks "Recreate table users would lose the values of field "User.nick"". Both offer `--rename User.nick:User.alias` and `--delete User.nick`.
- `--rename`: no operations, values kept, index `users_n_idx` unchanged.
- `--delete` under `db update` (optional field): PostgreSQL "Drop column "n"", "Add column "n"", "Create index "users_n_idx""; SQLite "Recreate table users", "Add column n on users", "Create index users_n_idx on users". Values NULL, index present.
- Required field plus a new column `age` (storage changes): `--delete` adds `n` with the temporary value `''` and says so ("To choose another value, update those rows" / "plan again with --backfill User.alias"). `--backfill User.alias` writes `placeholder()` slots in `migration.ts`, as it says. `--rename User.nick:User.alias` keeps the values. But the question offers `'User.nick:User.<new name>'`, not `User.alias` (fault 6).
- Same storage under `migration plan`: `--delete` not offered and refused when typed, as for models.

### 4. Enum member whose value a new member takes

- Question: "Remove value "cancelled" from column "status" of "task" would lose enum value "Status.CANCELLED" from the data that holds it", with `--rename Status.CANCELLED:Status.VOIDED` and `--delete Status.CANCELLED`.
- Optional column: `--rename` keeps `"cancelled"`, no operations; `--delete` sets it to NULL. Next run asks nothing. Two-migration route under `migration plan` followed on both databases: ends with NULL.
- Required column, `db update --delete Status.CANCELLED`: stops with `MIGRATION.PRECHECK_FAILED`, "The failed apply changed nothing", rows unchanged. Followed every route it gives: adding a member `KEPT` and `--rename Status.CANCELLED:Status.KEPT` rewrote the row to `"kept"`; setting the row to `"open"` by hand and re-running `--delete` applied. `--rename Status.CANCELLED:Status.VOIDED` (from the question) also applied with no operations. The advice text is wrong in places (fault 5).
- `Role` (`A = "a"` removed, `V = "v"`, `N = "a"` added): asks, offering `'Role.A:Role.<new name>'` and `--delete Role.A`. `--rename Role.A:Role.V` rewrites `"a"` to `"v"`; `--rename Role.A:Role.N` keeps `"a"` (SQLite: "the storage … changed, but the database needs no operation"); `--delete Role.A` sets it to NULL. All four combinations, both databases, next run asks nothing.

### 5. Multi-table variant whose table a new root model takes

Origin: `Task` (discriminator `type`), variant `Bug` with its own table `bug` (FK to `task`, `ON DELETE CASCADE`), variant `Epic`. Destination: `Bug` removed, root model `Defect { id, severity }` mapped to `bug`. Rows: task 1 (`bug`), task 2 (`epic`), bug 1.

- Both commands ask: "These operations would lose the data of model "Bug": Delete every row of "bug"; Delete the rows of "task" that hold value "bug" in column "type"", offering `'Bug:<new name>'` and `--delete Bug`.
- `--delete Bug`: applies on both databases and both commands; `bug` empty, task 1 deleted, task 2 kept. Next run asks nothing.
- `--rename Bug:Defect`: fault 2.

### 6. Referenced table

- PostgreSQL with `Cascade`: the question adds "Deleting these rows also deletes the rows of "orders" that reference them, as the foreign keys' ON DELETE says. To keep those rows, change or delete them first." `--delete Account` emptied both tables, as it says.
- PostgreSQL with `Restrict`: the question says the apply fails if a row references them; it does, with `MIGRATION.EXECUTION_FAILED` and "The failed apply changed nothing".
- SQLite with `Cascade`: the question says foreign keys are off and the apply fails at `PRAGMA foreign_key_check`. It does (`MIGRATION.FOREIGN_KEY_VIOLATION`, nothing changed). After deleting the orders by hand, `--delete Account` applied.

### 7. `migration plan` with an unchanged storage hash

Offers only `--rename`; it works and writes no migration; the next plan says "No changes detected". `--delete` typed anyway gets the question again. The two-migration route works on the database it is applied to; fault 1 for others. An identical-storage swap (`users` ↔ `accounts`) is refused by both commands with a two-plan route, as on main.

### 8. `db update --db <url>` without `--advance-ref`

Second database `dd2`: first run asks; `--rename Account:Person` applies with no operations and the snapshot under the unchanged hash now says `Person`; second run asks nothing; the `db` ref is not moved. Same with `--delete` on `ee2`. See fault 4 for the default database afterwards.

## Faults

1. **Medium. The two-migration route for `--delete` under `migration plan` reaches only the database it was applied on.** The route (remove the model, apply; add it back, apply) ends at the same storage hash it started from. Another database still at that hash with rows (`tp2b`: fresh database, `db migrate`, rows added, `db migrate` again) gets "Already up to date", never runs the two migrations, and keeps the `Account` rows, now read as `Person`. `migration status` for it lists only the initial migration. No data is lost, but the answer the user chose is silently not applied to their other databases, which is the silent re-reading this slice exists to remove. The same holds for fields and enum members.
2. **Medium. A multi-table variant whose table a new root model takes: the offered `--rename` does not work.** The question offers `'Bug:<new name>'`; `--rename Bug:Defect` keeps the `bug` rows but plans nothing for the variant's row in `task` (type `"bug"`). PostgreSQL: the new check on `task.type` fails at apply under both commands (nothing changed; `migration plan` writes a migration `db migrate` cannot apply), and the advice says to "update those rows to fit check", which would turn the `Bug`'s base row into an `Epic`. SQLite has no such check: the apply succeeds and leaves task 1 with type `"bug"`, which no model now owns. `d01-notes.md` says this case is not covered, but the question still offers the rename, against the requirement that no question offers a rename that fails. The route via a rename to a variant probably predates the branch.
3. **Medium, possibly out of scope. PostgreSQL native enums (`native_enum`, `pg.enum(Status)`) are not covered.** `CANCELLED = "cancelled"` replaced by `VOIDED = "cancelled"`: no question, no operations, the row reads as `VOIDED`. `--rename Status.CANCELLED:Status.VOIDED` is refused as `MIGRATION.STATEMENT_UNRESOLVED`, and `--delete Status.CANCELLED` as `CLI.CONSENT_UNUSED`. The spec does not mention native enums either way; it should say whether they are in scope.
4. **Low. An answer on one database answers for every database at that hash.** After `db update --db <ee2> --delete Account`, `db update` on the default database (rows still there) asks nothing and reads the rows as `Person`. With `--rename` this is what the user wanted; with `--delete` the other database keeps the data the user chose to let go. No data lost. It follows from replacing the snapshot under the hash (decision 1); worth one line in the docs or upgrade note.
5. **Low. Advice after the required-column precheck stop is partly untrue.** It says "add a member to enum "Status" … then run `prisma db update --rename 'Status.CANCELLED:Status.<new member>'`", though `VOIDED` already exists and `--rename Status.CANCELLED:Status.VOIDED` is the answer that keeps the rows. The next line says "No migration can be planned to keep that data", which that rename contradicts, and says to change the value to "one the enum keeps", while the enum still keeps `"cancelled"` (as `VOIDED`). Every route it gives works.
6. **Low. The field question names no rename target when the destination adds any other field.** With `alias @map("n")` and an unrelated new `age` (or `bio`), it offers `'User.nick:User.<new name>'`, though only `alias` is stored in column `n`. The model question in the same situation (an unrelated new model `Extra`) names `Account:Person`.
7. **Low. Wording.**
   - The model question does not say why a "delete" is asked about after what looks like a rename: it does not mention that `Person` is stored in `accounts` (the spec's example did). The same for `Role.A`: it says `"a"` will be removed while `N` stores `"a"`.
   - PostgreSQL cascade text: "To keep those rows, change or delete them first": deleting the rows is not a way to keep them.
   - Same-storage text: "first remove it from the contract": "it" means the removed model, field or member; naming it would be clearer.
   - Plan labels: PostgreSQL field `--delete` with another change shows `Add column n to users` beside `Add column "age" to "users"`; SQLite shows two identical "Recreate table users" lines (the first drops `n`, the second adds `age` and `n`), and the SQLite field question is phrased "Recreate table users would lose the values of field …".

## Not run

- Interactive prompts (TTY); every run used `--no-interactive`.
- MongoDB (second pull request).
