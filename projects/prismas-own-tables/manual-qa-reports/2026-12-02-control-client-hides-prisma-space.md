# Manual QA run, 2026-12-02: the control client leaves out the Prisma space

Branch `client-hides-prisma-space` at `9713077099` (pull request #31326). The change: the public control client's `readAllSignatures()` no longer returns a row for `_prisma`, the space that holds Prisma's own tables, and `readLedger()` without a space no longer returns its migrations. `readLedger('_prisma')` still returns them. The CLI's own commands read the row below the client and should behave as before.

Result: every check passes. Composer's rule ("refuse a database that carries any space other than `app`") now accepts a database that holds only Prisma's own tables, on PostgreSQL and on SQLite. MySQL was not run, because its container was not up.

| Check | Result |
| --- | --- |
| 1. PostgreSQL, control client after `db migrate` | Pass |
| 1b. PostgreSQL with pgvector: its space is still listed | Pass |
| 1c. A space the project does not declare is still listed | Pass |
| 2. CLI on the same database: `db verify`, `migration status`, `migration log`, `db migrate --show`, `db migrate` | Pass |
| 2b. `db verify` with the `_prisma` row deleted reports Prisma's tables behind | Pass |
| 3. SQLite, control client | Pass |
| 4. MySQL | Not run: nothing listens on 127.0.0.1:3307 and Docker (OrbStack) is not running |

## Setup

- **Build:** none. The `dist` of the CLI and the facades was built at 10:45, after the last source commit (`ed698d016b`, 10:41). The two later commits change only tests and comments. The new filter is in `packages/1-framework/3-tooling/cli/dist/ref-*.mjs`.
- **CLI:** `./node_modules/.bin/prisma` through `mise exec --`, in scratch projects under `wip/qa-client/`, with `node_modules` linked to `examples/prisma-8-demo/node_modules` (PostgreSQL) or `examples/prisma-8-demo-sqlite/node_modules` (SQLite).
- **Consumer script:** `wip/qa-client/<project>/client.mjs` imports `createPostgresControlClient` from `@prisma/orm-postgres/control` (or `createSqliteControlClient` from `@prisma/orm-sqlite/control`), prints the keys of `readAllSignatures()`, the spaces of `readLedger()`, the entries of `readLedger('_prisma')` and `readSignature()`, then applies Composer's rule.
- **Database server:** the Homebrew PostgreSQL 17 cluster at `wip/qa/pgdata`, port 55433, with pgvector 0.8.7 installed. Databases `qac_pg` and `qac_pgv`, dropped at the end, and the server stopped.
- **Contracts:** `User { id Int @id @default(autoincrement()), email String @unique }`. The pgvector project has `Doc { id Int @id @default(autoincrement()), embedding Embedding3? }` with `Embedding3 = pgvector.Vector(3)` and `extensions: [pgvector]` in the config.
- **Transcripts:** `wip/qa-client/pg.log`, `pgv.log`, `sq.log`.

## Check 1: PostgreSQL, the control client — Pass

`contract emit`, `migration plan --name initial` and `db migrate` all exit 0. `db migrate` prints "The records Prisma keeps for itself in this database were brought up to date." The database then has:

```
prisma.signatures: _prisma|a09d73074364, app|89b425ae1a29
prisma.ledger:     _prisma|20261126T1200_create_prisma_tables, app|20261201T2353_initial
```

The client:

```
readAllSignatures() keys: ["app"]
readLedger() spaces: ["app"]
readLedger('_prisma'): [["_prisma","20261126T1200_create_prisma_tables"]]
readSignature(): {"storageHash":"89b425ae1a2919ae"}
Composer rule (refuse if any space other than app): PASS (accepts)
```

### 1b. With pgvector — Pass

`db migrate` applied two migrations across two spaces (`pgvector` and `app`). `prisma.signatures` has `_prisma`, `app` and `pgvector`. The client:

```
readAllSignatures() keys: ["pgvector","app"]
readLedger() spaces: ["pgvector","app"]
readLedger('_prisma'): [["_prisma","20261126T1200_create_prisma_tables"]]
Composer rule (refuse if any space other than app): REFUSES, foreign spaces: ["pgvector"]
```

The extension's space is still listed, so Composer still refuses this database, which is what the rule as written says. Only `_prisma` is left out.

### 1c. A space the project does not declare — Pass

I inserted a `qa-orphan` row into `prisma.signatures` by SQL. `readAllSignatures()` returned `["app","qa-orphan"]`, as its doc comment says. Row removed afterwards.

## Check 2: the CLI on the same database — Pass

- `db verify`: "✔ The database's contract signature and schema match the contract", exit 0.
- `migration status`: one applied migration, "✔ Up to date", exit 0. No `_prisma` line.
- `migration log`: one row, `20261201T2353_initial`, exit 0. No `_prisma` row. On the pgvector database it shows `app` and `pgvector` rows with a Space column, and no `_prisma` row.
- `db migrate --show`: "ℹ Already up to date — nothing to run", exit 0.
- `db migrate` again: "✔ Already up to date", "(no operations)", exit 0. No "brought up to date" line.

### 2b. Prisma's row deleted — Pass

After `delete from prisma.signatures where space='_prisma'`:

```
$ prisma db verify
✘ [CONTRACT.PRISMA_SPACE_BEHIND] The records Prisma keeps for itself in this database are not up to date with the installed release of Prisma
  why: The database has no row of the `_prisma` space, and the newest contract of that space the installed release knows is a09d73074364119375be59dce815cc2d47ce9c1789ea2fd977d20c6f51735307.
→ Bring the records up to date, in a project that applies migrations: prisma db migrate
…
exit 4
```

The client in that state still returned `["app"]` and Composer's rule passed. `db migrate` then printed "The records Prisma keeps for itself in this database were brought up to date.", put the `_prisma` row back (`a09d73074364`) and wrote a second `_prisma` ledger row; `db verify` passed again.

In the same state `migration status` and `db migrate --show` said "Up to date" and did not mention Prisma's records. That is not this change: on `origin/main` neither command looks at the `_prisma` space (only `db verify` and the commands that apply changes do), and `migrate-show.ts` only looks up the project's own spaces in the signatures it reads.

## Check 3: SQLite — Pass

`contract emit`, `migration plan --name initial` and `db migrate` exit 0. The file has `User`, `prisma_config`, `prisma_ledger` and `prisma_signatures`; `prisma_signatures` has `_prisma|9f8c1b9edbd5` and `app|9dac384c095e`. The client through `@prisma/orm-sqlite/control`:

```
readAllSignatures() keys: ["app"]
readLedger() spaces: ["app"]
readLedger('_prisma'): [["_prisma","20261201T1200_create_prisma_tables"]]
readSignature(): {"storageHash":"9dac384c095eba39"}
Composer rule (refuse if any space other than app): PASS (accepts)
```

`db verify`, `migration log` (one `app` row) and `migration status` exit 0.

## Check 4: MySQL — Not run

`mysql -h127.0.0.1 -P3307` gives "Can't connect to MySQL server on '127.0.0.1:3307' (61)", and the Docker socket does not exist.
