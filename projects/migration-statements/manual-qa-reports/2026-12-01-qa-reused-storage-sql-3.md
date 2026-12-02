# Manual QA, round 3 — reused column and policies, auto-baseline (storage takeovers, PR 1)

Date: 2026-12-01. Branch `gandhi-65/storage-takeover-sql`, tip `fc9a2e9b2c`. PostgreSQL only.

Status: done. Every answer kept or let go of the data as it promised. A policy that uses a reused column is dropped and created again on `--delete` and works afterwards, and is left alone on `--rename`, on its own table and on another managed table. Observed and tolerated tables, a contract space the plan cannot see, and the auto-baseline behave as the notes say. One new medium fault: a policy in a schema no contract declares is not seen, so `--delete` is offered and then fails in the database. A few low faults in messages.

## Setup

- The `dist` of the CLI, SQL family, PostgreSQL target and adapter held the newest source (`columnDependents` present). No build was run. No test suite was run.
- PostgreSQL 15.16, the cluster in `wip/storage-takeover/qa/pgdata`, port 55439, stopped at the end. A role `app_user` was created for the policies.
- Projects and helpers are in `wip/storage-takeover/qa/`, as in rounds 1 and 2. New: `mkx.sh` (a project with the citext extension, which has its own contract space, using the `prisma7-adoption` example's `node_modules`, since pgvector is not installed in this cluster). Contracts added to `ctr/`: `rp*` (policy on the column's own table), `rx*` (policy on `posts` that reads `users.n`), `ruo*`/`rut*` (observed or tolerated `audit` table, policy made by hand), `rtp*` (tolerated table with the policy declared), `rn*` (no other table declared), `eo1x` (enum change plus a new table). A `*b` or `*x` contract adds a column or table, so the storage changes.
- Every run used `--no-interactive`. Policies were checked by `set role app_user` and a `select`.

## Scenarios

### 1. Policy on the column's own table (`nick @map("n")` → `alias @map("n")`, policy `n IS NOT NULL`)

| Command | Result |
| --- | --- |
| `db update`, no flag | Asks, offers `--rename User.nick:User.alias` and `--delete User.nick` |
| `db update --delete User.nick` | Drop policy, drop `n`, add `n`, create policy. Values cleared; the policy has a new object id, the same text and role; as `app_user` only rows with `n` set show. Next run asks nothing; `db verify` clean |
| `db update --rename …` | No operations; policy object id unchanged; values kept |
| `migration plan --delete` (storage change, no other space) then `db migrate` | The same five operations (plus `bio`); policy works; next plan "No changes detected" |
| `migration plan --rename` then `db migrate` | Only "Add column bio"; policy object id unchanged; values kept |
| `migration plan`, same storage | `--delete` not offered, route given, as in round 2 |

### 2. Policy on another managed table (`posts_read` uses `EXISTS (… users.n IS NOT NULL)`)

- `db update --delete User.nick`: drops `posts_read`, drops and adds `n`, creates `posts_read` again. Afterwards, as `app_user`, only posts whose author has `n` set show. Next run asks nothing.
- `migration plan --delete` + `db migrate`: the same, plus `bio`. `--rename`: policy object id unchanged, values kept.

### 3. Policy on a table this contract does not manage

| Table | Result of the change with no flag | Rename |
| --- | --- | --- |
| `audit @@control(observed)`, policy made by hand | Refused before asking: `MIGRATION.PLANNING_FAILED` "Cannot drop column "users"."n": policy "audit_read" of table "audit" uses it, and table "audit" has control policy "observed"". Advice offers the rename. `--delete` typed anyway: refused the same way | Followed: no operations, policy kept, rows kept, next run asks nothing |
| `audit @@control(tolerated)`, policy declared in the contract | Refused the same way | Followed: works as above |
| `audit @@control(tolerated)`, policy made by hand | Refused the same way | Fails `MIGRATION.SCHEMA_VERIFY_FAILED` ("extra: …/audit_read"). This fails at the origin too, before the change: the verifier treats a hand-made policy on a tolerated table as a failure. Not this branch |
| `audit` not declared, in `public` | Refused the same way ("the contract does not declare table "audit""). But `public` is managed, so every run first asks to drop `audit` | Blocked by that question; expected for a managed schema |
| `ext.audit`, a schema no contract declares | **Not refused.** Asks and offers `--delete` (fault 1) | `--rename` works: no operations, policy kept |

### 4. `migration plan` with another contract space (citext)

- Storage change, no flag or `--delete User.nick`: refused, "contract space "citext" may declare objects that use it", with the rename. Followed `--rename`: only "Add column bio", policy kept, values kept, next plan and `db update` ask nothing.
- The same project through `db update --delete User.nick` (which reads the database): works, policy dropped and created again.
- Without another space, `--delete` works (scenarios 1 and 2).

### 5. Auto-baseline at the contract's storage

Project brought to `Account` by `db update` (no migration packages), two rows, then `Person` in the same table, `migration plan`.

- No flag: asks before writing anything; offers only `--rename Account:Person` with the by-hand route. Nothing written.
- `--rename Account:Person`: writes only the baseline package, no delta; snapshot names `Person`. `db migrate` adopts it, rows kept, `db update` asks nothing, `migration status` up to date.

### 6. Round 1 main scenarios, re-run (PostgreSQL)

Model (`Account` → `Person`), optional enum value (`CANCELLED` → `VOIDED = "cancelled"`), field (`nick` → `alias`, with a named index). For each: `db update` with no flag asks; `--delete` deletes the rows, clears the value or clears the column; `--rename` keeps them; the next run asks nothing. The same through `migration plan` + `db migrate` with a storage change; the next plan finds no changes. All as promised.

## Faults

1. **Medium. A policy in a schema no contract declares is not seen.** A policy on `ext.audit` that reads `users.n`: the change asks and offers `--delete User.nick`. Followed, it fails in the database: `MIGRATION.EXECUTION_FAILED` "Drop column "n" from "users" cannot run while policy audit_read on table ext.audit depends on what it changes", "The failed apply changed nothing", and "→ Drop or change policy audit_read on table ext.audit in the database yourself". No data is lost, but the advice steers the user to remove a policy someone else owns, and does not mention `--rename`, which works. Cause: the adapter reads policies only in the contract's schemas (`pg_policies WHERE schemaname = $1` in `control-adapter.ts`), so `columnDependents` returns nothing for it, while its comment says the database "holds every contract space's objects". `d01-notes.md` round 13 lists this case as refused; that holds only in the planner unit test. A view that uses the column fails the same way, which is older than the branch.
2. **Low. An untrue note on a question about a table no contract declares.** For a hand-made table in `public` the question says "The first answer given at this storage is recorded for every database there, and db update does not ask the others". After `--delete public.junk` on one database, a second database is asked again. Asking again is the safe behaviour; the note is wrong. The same question says "which no model of the origin contract stores", where "origin contract" means nothing to a user, and it offers no way to keep the table.
3. **Low. Two meanings of "policy" in one sentence.** "policy "audit_read" of table "audit" uses it, and table "audit" has control policy "observed"". A user may read both as row-level security policies. The advice also names the field `"public.User.nick"`, while the flag it offers is `User.nick`.
4. **Low. The contract-space refusal is hard to act on.** "contract space "citext" may declare objects that use it": the user cannot tell whether it does, and the advice does not mention that `db update --delete` against a database works (it does). Known and recorded in `deferred.md`.
5. **Low, not this branch. Garbled control-policy warning.** Every run of a project with RLS roles prints `⚠ control policy suppressed: namespace "__unbound__" — namespace '__unbound__' has effective control 'external' but declared 'external'`, and an observed table prints `table "public.audit" — namespace 'public' has effective control 'observed' but declared 'observed'`. It names an internal namespace, calls a table a namespace, and says "but" between equal values. The text is from `control-policy.ts` on `main`.
6. **Low, not this branch. A hand-made policy on a tolerated table fails verification**, at the origin as well, so the rename route cannot finish there (scenario 3).

## Not run

- SQLite (no policies; the main scenarios were covered in rounds 1 and 2).
- pgvector itself (not installed in this cluster); citext stood in as the other contract space.
- Interactive prompts (TTY).
