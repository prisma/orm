# ADR 349 — A dry run takes exactly the inputs of the run it previews

**Status:** Proposed

## A worked example

A [ref](../subsystems/7.%20Migration%20System.md#refs-environment-targets) names the contract an environment's deploy migrates to, and the data changes the environment must have had, by the ids data migrations declare for them, called [invariants](../../glossary.md#invariant).

Production is at the contract named by the `production` ref on main, and has run two data migrations, `backfill-prices` and `normalize-emails`. A branch adds two migrations: one that adds a column, and a third data migration, `split-names`. The branch's `production` ref names the new contract and requires all three data changes. Before merging, CI asks what the deploy will do:

```bash
prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_ONLY_URL"
```

The dry run reads production's contract signature: the contract it is at, and the ids of the data changes it has had. It lists the branch's two migrations and exits `0`. Had the branch's ref required a data change that a migration elsewhere in the graph provides, but none on the way to its contract, it would refuse with `MIGRATION.NO_INVARIANT_PATH` and exit `2`, as the deploy would.

## Decision

`db migrate --dry-run` takes the inputs `db migrate` takes and nothing else, `--config` and output options such as `--json` aside:

- `--db`, the database;
- `--to`, the target;
- `--permit-policy-change`, consent to writing the ref's declared policies to the database;
- `--advance-ref` and `--no-advance-ref`, the ref the run would move afterwards, which the dry run reports and does not move.

It reads the database it previews, starts where that database is, takes into account the data changes it has had, and refuses, with the error code the run would give, what the run refuses before it runs any operation, except for checks that only the target's runner makes, described below. It writes nothing and takes none of the locks the run takes, and it reads only Prisma's own tables (on PostgreSQL, the schema `prisma`), so CI can run it with a role that may read those tables and nothing else: no application data, and no write.

In one case it refuses where the run goes on. Prisma keeps signatures and its ledger in tables of its own; on a database where a Prisma 8 release candidate left those tables in its old place, the run moves them before it plans, and the dry run, which writes nothing, refuses with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`. The first command on the new release that changes the database, such as the deploy, moves them, and previews work again.

A dry run that passes does not promise that the deploy succeeds. The run finds some failures only while it runs: an operation's precheck or postcheck that finds the data not as the operation expects, an error the database returns, and a change another command makes to the database between the preview and the deploy.

The dry run also leaves out the checks that only the target's runner makes before the first operation. Most of them look at the server, or at the application's own tables and collections. Two examples:

- **The server is older than Prisma supports, or lacks a capability the contract requires.** Where a target checks this, its runner reads the server's version and refuses with `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`.
- **A migration would remove a condition beside the `$jsonSchema` of a MongoDB validator, such as one somebody added by hand.** MongoDB's runner reads the validators and refuses with `MIGRATION.PRECHECK_FAILED` ([ADR 188](ADR%20188%20-%20MongoDB%20migration%20operation%20model.md#a-validator-change-is-about-the-whole-validator)). Before the deploy, `prisma db schema` shows such a condition, and `prisma db verify --schema-only` reports it when run from the checkout that is deployed. Both need a role that may read more than the dry run's.

So a dry run can exit `0` where the deploy then refuses. That is safe, because the deploy refuses before it runs any migration of the application or an extension; at most it has brought Prisma's own tables up to date. Each of these checks is part of its target's runner, and making them without running would take a new interface on every target. Some would also need a role that may read more, such as the indexes of the application's collections.

The dry run takes no `--from`, because `db migrate` always starts where the database is and has none: a preview with one describes a run that can never happen.

**A status reads the database it reports on.** `migration status` answers where a database stands against a target, so it also starts where that database is, and takes no `--from` either. A status of a database that is not read would describe no database.

Without a database, both commands refuse with `CONFIG.DB_CONNECTION_REQUIRED`; `migration graph` shows the migrations alone. A `--from` on either, whatever its value, fails with `CLI.COMMAND_MOVED`, the error a retired flag gets, which names the command to run instead. `--to` takes a ref or any other contract reference.

| Retired | Run instead |
| --- | --- |
| `migration status --from …` | `migration status [--to <contract>] --db <url>`; the reason names `migration graph` for the graph alone |
| `db migrate --dry-run --from …` | `db migrate --dry-run [--to <contract>] --db <url>` |

`migration plan --from` and `migration new --from` stay. There `--from` says where a new migration starts, which is about files, not a database.

## Why

Take the example with `--from`: a preview from main's `production` contract, offline. It has to invent a database at that contract, and the invented one has run no data migrations. It then requires `backfill-prices` and `normalize-emails` again, finds no migration on the way that provides them, and refuses a merge whose deploy would succeed.

Only the database knows which contract it is at and which data changes it has had, so the preview reads it.

## Consequences

- A pull request check that previews a deploy holds a credential to production. Keep its role to reading Prisma's own tables, and run the preview only where the pull request's code is trusted, not on pull requests from forks: code in the pull request runs in the same job and can use the credential.
- A pull request check without access to production has no preview. The deploy itself is the check: anything the dry run would refuse, apart from the release-candidate case above, the deploy refuses before it applies any migration, and so it does for the checks the dry run leaves out. It runs after the merge, so such a failure is found on main and fixed there.
- Revisit if a way appears to know, without the database, which contract a database is at and which data changes it has had.

## Alternatives considered

- **`--from <ref>` assuming the ref's data changes were applied.** It would fix the example's refusal, but a ref says where a database should be, not where it is, and nothing offline can know which data changes a real database has had.
- **Reading the database, but starting from the contract `--from` names.** It mixes the database's real data changes with a contract the database is not at, so it previews a run that can never happen either.
- **An offline check for pull requests, from main's `production` ref to the branch's.** It was asked for so that CI without access to production could catch a failing deploy before the merge. It rests on the first alternative, and fails for the same reason.
- **A preview of the route a new database takes** (`migration status --from @empty`). It describes no database that exists. Whether new migrations open a shorter route for a new database is a question about the graph, which `migration graph` shows.
