# Manual QA, round 37 — the rewritten reused-storage messages (storage takeovers, PR 1)

Date: 2026-12-01. Branch `gandhi-65/storage-takeover-sql`, tip `b7ad881538`. PostgreSQL 15 and SQLite.

Status: done. Every answer did to the data what its question promised, on both databases and through both `db update` and `migration plan` + `db migrate`. The run after each answer asked nothing. Every flag a question or a route offered worked as written, with one exception (fault 3). No high or medium faults. Eight low faults, mostly wording.

## Setup

- No build and no test suite was run. The cached build at `b7ad881538` was used.
- PostgreSQL cluster `wip/storage-takeover/qa/pgdata`, port 55439 (it needs `LC_ALL` set to start). Stopped at the end.
- Scratch folder `wip/storage-takeover/qa/r37/`: copies of the round 1–3 helpers (`mk.sh`, `du.sh`, `mp.sh`, `mp2.sh`, `two.sh`, `c.sh`, `grid.sh`) pointed at it. New contracts in `r37/ctr/`: `f1d`, `f1dx` (optional field with a default), `fq1x`, `fq1d`, `fq1dx` (required field, with and without a default), `fe1` (required enum field in the reused column), `er1x`, `eo1x.sq`, `role*r` (required `Role`), `role1x`, `el0`/`el1`/`el1x` (list enum field). An `x` contract adds a column or table, so the structure changes.
- `grid.sh` runs each case on each database through both commands: set up with rows, change with no flag, answer, run again, show the rows. Logs: `model.log`, `modelcol.log`, `fo-*.log`, `fr-*.log`, `e-*.log`, `l-*.log`, `role.log`, `roler.log`, `variant.log`, `dbu.log`.

## Scenarios

| Scenario | Result |
| --- | --- |
| Model `Account` → `Person` in `accounts`, with and without a new column | Asks with the model text. `--rename` keeps the rows, `--delete` empties the table, as said. |
| Field `nick` → `alias` on column `n` with index `users_n_idx` | `--rename` keeps the values. `--delete` drops and re-adds `n` and recreates the index. |
| New field optional / optional with default | Empty, or `dflt` in every row, as the sentence says. |
| New field required, no default | Gets `''` in every row, as the sentence says. Under `migration plan`, `--backfill User.alias` changes the sentence and writes backfill slots (slots not filled in this round). |
| New field required with default | `dflt` in every row. |
| New field a required enum | `--delete` stops with nothing changed, as the sentence says. |
| Enum value, optional / required / list | Optional cleared, list element removed, required stops with nothing changed. All as said. |
| `Role` (`A = "a"` removed, `V = "v"`, `N = "a"` added), optional and required | Asks about `Role.A` and `Role.N` only. Same outcomes as the enum rows. |
| Variant `Bug` removed, `Defect` takes table `bug` | Offers only `--delete`; deletes the `bug` rows and the base rows. `--rename` is refused with a three-step route. |
| `ON DELETE CASCADE` from `orders` | PostgreSQL's question names `orders`; `--delete` deleted both. SQLite's question says the migration will fail its foreign key check; it did, and changed nothing. |
| `migration plan`, structure unchanged | Offers only `--rename`, with the numbered route. Both routes were followed on two databases: by hand then `--rename`, and `db update --delete` on one database. Both worked; `migration plan` then finds no changes. |
| `db update --db <url>` without `--advance-ref`, twice | Asks both times until answered. After `--delete` there, the snapshot is recorded and the other database is not asked again, as the warning says. |
| `db init --db` on a second database | Kept-snapshot warning shown and true. |

## Faults

1. **Low.** `migration plan --delete Account` when the structure does not change: the first line is "This command requires explicit consent, but it was not provided", although the user passed `--delete`. The `why` explains it. The summary text is not in this repository.
2. **Low.** The required-field sentence "takes its default, if it has one and the database accepts that value in every row; otherwise the migration stops … if "User" has rows" hedges even when the CLI knows whether the field has a default. Both outcomes were true, but a user must work out which one applies.
3. **Low.** When `db update --delete User.nick` stops on a required enum field, the advice `prisma migration plan --from db --backfill User.alias` drops `--delete User.nick`, so following it asks the question again. Adding `--delete` works. The advice text is from `main`; this branch makes it reachable.
4. **Low.** List field by-hand text has two colons in one sentence: "change "Task.tags" in every row that holds "cancelled": remove "cancelled" from the list, …".
5. **Low.** The variant question reads "These operations would lose the data of model "Bug":" with a list. It does not say that `Defect` now uses table `bug`, nor why there is no `--rename`. Listed as unchanged in `messages.md`.
6. **Low.** "Statements applied └─ delete field "User.nick" (1 operation)" while three operations ran. On a table with no rows, PostgreSQL printed "Database already matches contract" above "⚠ Delete every row of "accounts"".
7. **Low, not this branch.** Precheck texts name internal operation ids ("Operation removeStoredValue.task.status.cancelled failed during precheck: ensure column "status" of "task" takes NULL"); SQLite's foreign key failure says "PRAGMA foreign_key_check … deleteRows operation". `db update --help` says `--rename` is for "a model or field" (enum values work too) and `--delete` for what "the refusal lists".
8. **Low, observation.** `db init` on a database at `f0` with the contract at `f1x` keeps column `n` as `User.alias` and asks nothing (it has no `--rename` or `--delete`). No data is lost.

Known from round 3 and not counted again: the garbled control-policy warning on every PostgreSQL run.

## Not reached or not run

- The refusals in sections 2.1 to 2.5 of `messages.md`: `db init` keeps the data and has no `--delete`, so the additive-only refusals did not appear from the CLI.
- Sections 3.2, 3.3, 3.5 and 4 (snapshot cannot be told, read or written).
- Filling a SQL backfill slot and applying it.
- Interactive prompts.
