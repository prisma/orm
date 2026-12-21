# Recording, moving and checking a ref's data changes

## Summary

A ref file (`migrations/app/refs/production.json`) names the contract a database must reach and the data changes it must have had on the way:

```json
{ "formatVersion": 1, "hash": "…", "invariants": ["backfill-user-phone"] }
```

Each id in `invariants` is the `invariantId` of a `dataTransform` in some migration. `db migrate --to production` picks a route that runs the data changes the database hasn't had yet.

Coding agents in an experiment keep getting this wrong, because the CLI gives them no way to edit the list and some of its messages are false. This project fixes that:

```text
prisma migration ref invariant add production backfill-user-phone   # record a data change
prisma migration ref set production staging                         # promote, and keep staging's data changes
prisma db migrate --dry-run --to production                         # preview against the real database
```

## Problems

Seen by agents in the experiment, and confirmed in the code:

1. **No command adds an id to a ref.** Agents edit the JSON by hand.
2. **Promotion loses ids.** `migration ref set production staging` copies staging's contract but not its ids. The next deploy can skip staging's data changes.
3. **`NO_INVARIANT_PATH` suggests a way round itself:** "or retarget the ref". The user wants this contract and this data change.
4. **`migration status` says "Up to date"** when the database lacks a data change, and its advice leaves out `--to <ref>`, so it checks no data changes.
5. **The dry run says a data change is "not available on disk"** when it is on disk, just not on this database's route.
6. **`--from` makes the dry run and `migration status` describe a database that doesn't exist.** Offline, they assume the database has had no data changes. A correct merge in the experiment was refused for seven data changes production already had.
7. **`PLAN_ORIGIN_FORKS` warns after a data-only migration,** which forks nothing. Our new advice recommends exactly that kind of migration.

Evidence: `research/merge-workflow-scripted.md` and `deferred.md` in the experiment (`medusa` worktree, `wip/harness/.drive/projects/agent-migration-evals/`).

## Outcome

An agent can record, move and check a ref's data changes with the CLI, without editing JSON. Every message about them is true and points at what the user wants. `db migrate --dry-run` always answers for the database it's connected to.

We'll know because the experiment's merge scenario works with commands only, and a dry run against the deployed database passes a correct merge and names only the really missing data change in a wrong one.

## Design

### 1. Commands to add and delete ids

```text
prisma migration ref invariant add <ref> <id>...
prisma migration ref invariant delete <ref> <id>...
```

- They work like `migration ref policy`: they edit only the ref file and never touch a database.
- `add` refuses an id no migration provides. The id only exists once its `migration.ts` has been run, so the error says to run it first.
- Adding an id that's already there, or deleting one that isn't, does nothing and says so.
- **No error ever suggests deleting an id a migration provides.** That would let a deploy skip the data change. The one exception is a misspelt id no migration provides. A test enforces this.

### 2. Promotion keeps both refs' ids

`migration ref set production staging` gives production staging's contract and **both refs' ids** (the union). Production keeps its own policies.

Why union: a promotion should never silently drop a data change production requires. Deleting one is always explicit.

When the second argument is a hash or migration, not a ref, the ids stay as they are.

### 3. Ids sorted in every ref file

Every command writes ids sorted, one per line. Two branches that each add an id then produce a small, readable merge conflict.

### 4. `--from` removed from `db migrate --dry-run` and `migration status`

A dry run answers "what will happen if I run this command?". Its flags let the user change the question: another database (`--db`), another target (`--to`), consent to a policy change, another ref to move afterwards. Each is something the real `db migrate` also takes.

`--from` isn't. Nobody can tell `db migrate` where their database starts. So a dry run with `--from` answers for a run that can never happen:

- Offline, it invents a database with no history (problem 6).
- Reading the database and swapping only its contract would mix the database's real data changes with a contract it isn't at.

So both commands always read the real database. Details:

- `--from` (including `@empty`) gets a redirect message saying what to run instead.
- `migration status` with no database refuses, as it does today, and points at `migration graph` for the graph alone. (Revised during planning: the spec first said it would show the graph, but it refuses today, and a report about a database with no database is what this change removes.)
- The dry run writes nothing and takes no locks, so CI can run it with a read-only role.
- `migration plan --from` and `migration new --from` stay. There `--from` says where a new migration starts, which is about files, not a database.

To preview a deploy before merging, CI runs `db migrate --dry-run --to production` with a read-only connection to production. It exits 2 if the deploy would be refused before it runs any operation. Without that connection there is no preview: offline, nothing knows the contract production is at or the data changes it has had, so nothing can say whether its deploy will succeed. The deploy itself then is the check: it refuses, before it runs any operation and so without changing production, everything the dry run would refuse. A data check or a database error can still stop it partway, after earlier migrations have been applied.

### 5. Messages tell the truth

- **`NO_INVARIANT_PATH`** is built in one place for every command that reports it. It names the missing data change and the migration that provides it, says that migration isn't on this database's route, and says to add a migration on the route that provides it. It never suggests moving the ref.
- **`migration status`** says data changes are pending, not "Up to date", and gives `db migrate --to <ref>`.
- **`UNKNOWN_INVARIANT`** says how to fix it: write and run the migration, or replace a misspelt id.
- **`PLAN_ORIGIN_FORKS`** ignores data-only migrations. A real fork still warns.

### Rejected

- **An `--invariant` flag on `ref set`.** Adding an id is its own act, done after writing a migration or after a merge. The `ref policy` commands are separate for the same reason.
- **Adding ids when a migration is planned.** The ids are usually written into `migration.ts` after planning.
- **Promotion copying only the other ref's ids.** It silently drops ids only production had, such as a hotfix's data change.
- **`--from <ref>` assuming the ref's ids were applied.** Offline, nothing can know which data changes a real database has had.
- **An offline check for pull requests,** from main's production ref to the branch's. It was asked for so that CI without access to production could catch a failing deploy before the merge. But main's ref says where production should be, not where it is or which data changes it has had, so the check can't say whether the deploy will succeed.
- **A check of which route a new database takes** (the skill's `migration status --from @empty` step). A new database takes the route `db migrate` runs; knowing it in advance changes nothing. The skill step is removed. (Revised while building: the skill keeps, in words, its warning that after a merge a new database can take a shorter route than an existing one, pointing at `migration graph` and a person, because nothing else warns about it.)

## Not in this project

- `migration plan --advance <ref>` (TML-2560).
- An offline route check where the user states both ends in full (a contract plus the data changes the database has had, and a target contract plus the data changes it requires). It answers honestly, but it is hard to operate: after merging `main`, a branch's production ref holds both branches' ids, so the state production was in before the branch is no longer in the files. A possible later addition.
- How the deploy routes, and what the signature records.
- The experiment's problems about where production's contract goes after a merge (ovid-86 keeps them).
- The experiment's copy of the skill. The shipped skill is corrected only where this work makes it false.

## Acceptance criteria

1. `ref invariant add` adds ids, keeps the other fields, sorts, and reports what it added. Adding an existing id changes nothing.
2. `add` with an unknown id refuses with `UNKNOWN_INVARIANT` and leaves the file unchanged.
3. `ref invariant delete` deletes ids. Deleting an absent id changes nothing.
4. Both refuse an unknown ref, the `head` ref and an invalid file. `--json` reports the ref and the ids changed.
5. Outside the command and `UNKNOWN_INVARIANT`, nothing in the CLI's source suggests `ref invariant delete`. A test checks this.
6. Every ref writer sorts ids.
7. `ref set a b` with `b` a ref writes `b`'s contract and the union of ids, and keeps `a`'s policies. With `b` a hash or migration, the ids are unchanged.
8. `db migrate` and `migration status` reject `--from` with a redirect. In a test of the experiment's merge against a database at main's state, the dry run passes a correct merge and names only the missing id in a wrong one.
9. No test, example, doc or skill statement still uses `--from` with these two commands (past release notes aside). `migration status` with no database refuses and points at `migration graph`.
10. `db migrate --dry-run` works on PostgreSQL with a read-only role.
11. `NO_INVARIANT_PATH` never suggests moving the ref, and is identical from the deploy, the dry run and `migration status`. A test checks each.
12. `migration status --to <ref>` with a missing data change doesn't say "Up to date", and advises `db migrate --to <ref>`.
13. `PLAN_ORIGIN_FORKS` doesn't fire for a data-only migration, and still fires for a real fork.
14. The docs match the code:
    - a new ADR for the commands, promotion and the removal of `--from`;
    - notes on ADR 176, 208, 218 and 227;
    - the migration and CI Integration subsystem docs, the domain doc and its user journeys, the glossary, the error reference;
    - the CLI help and README, the release notes, the upgrade instructions;
    - the shipped skill where it becomes false.

## Constraints and assumptions

- The code is in `packages/1-framework/3-tooling` (the CLI and the migration tools). No new concept enters the framework domain.
- Every ref writer keeps the fields it doesn't change (ADR 331, ADR 334).
- No advice suggests changing a policy (ADR 334) or deleting an id a migration provides.
- **Riskiest assumption:** that nothing besides the two uses above needs the offline `--from`. The dry run's code has one caller, the CLI itself. The first slice starts by finding every use, and comes back to Will if one needs it.
