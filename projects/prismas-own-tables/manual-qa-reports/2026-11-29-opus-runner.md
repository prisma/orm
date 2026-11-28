# Manual QA run, 2026-11-29: Prisma's own tables in the schema `prisma`

Branch `own-tables-signatures-config` at `cbce163768`. Script: `projects/prismas-own-tables/manual-qa.md`, all twelve scenarios.

Result: 12 pass, 0 fail. Six confusing messages and two doubts about the upgrade instructions are listed at the end.

## Setup

- **New release:** `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock pnpm build`, once, at the start. Exit 0, 105 of 105 tasks, all 105 from cache (log: `wip/qa/r3/build.log`). The built target `packages/3-targets/postgres/1-target/dist/control.mjs` names `"prisma"."signatures"` 20 times and `"_prisma".` zero times, so the cached build is the `prisma` schema. The CLI ran as `./node_modules/.bin/prisma` in `wip/qa/new`, whose `node_modules` links to `examples/prisma-8-demo/node_modules`. **Reused.**
- **Release candidate:** `@prisma/orm-postgres@8.0.0-rc.25` and `prisma@8.0.0-rc.36` in `wip/qa/rc`. The registry's `latest` tags are still `8.0.0-rc.25` and `8.0.0-rc.36`. **Reused**; no install this run.
- **Contracts and migrations:** `wip/qa/contracts/v1.prisma` (`User { id, email }`), `v2.prisma` (adds `name String?`), migrations `20261127T1038_initial` and `20261127T1039_add_name`. **Reused.** Storage hashes: v1 `bc4424a6…`, v2 `174956a1…`. New for scenario 12: `wip/qa/r3/contracts/v3.prisma`, which is v1 plus `namespace prisma { model Widget { id Int @id  @@map("widgets") } }`.
- **Helpers:** `wip/qa/lib.sh` (reused: `project <rc|new> <db> <v1|v2> <none|first|both>`, `newdb`, `q`) and a new `wip/qa/r3/lib3.sh`: `run <rc|new> <args>` (runs the CLI, logs to `wip/qa/r3/transcript.log`), `schemas` and `tables` (now over `prisma`, `_prisma` and `prisma_contract`), and `dumpall <db> <schema>`, which prints `signatures` (with `signed_at`), `config`, `marker` (with `meta`, `updated_at`), `ledger` (id, space, name, hash prefixes, md5 of `operations`, `created_at`) and `contract` (hash, md5 of `contract_json`, `created_at`).
- **Database server:** the PostgreSQL 17.11 cluster in `wip/qa/pgdata`, **reused**, started with `LC_ALL=en_US.UTF-8 pg_ctl -D wip/qa/pgdata -l wip/qa/r3/pg.log -o "-p 55432 -k wip/qa/r3" start` (process 82017), stopped at the end with `pg_ctl -D wip/qa/pgdata stop`; process 82017 is gone. Same deviation as the last two runs: the integration tests' server (`@prisma/dev`, PGlite) runs every connection as one superuser, so it cannot give scenarios 5, 6 and 11 a second role. Each scenario got a new database `qa3_sN`. Roles `qa_admin`, `qa_migrator`, `qa_app4` and `qa_app9` exist from the earlier runs (roles are cluster-wide).
- Every release-candidate command now ends with `Prisma agent skills are out of date (installed @prisma/orm-postgres 8.0.0-rc.25, synced none). Run: prisma skills sync`. That comes from the release candidate and is left out of the quotes below.
- The full transcript is in `wip/qa/r3/transcript.log` (gitignored).

## Scenario 1: a new database — Pass

Empty `qa3_s1`, contract v1, no migrations.

```
$ prisma db init    [new]
The records Prisma keeps for itself in this database were brought up to date.
▸ Introspecting database schema
✔ Introspecting database schema
▸ Planning migration
✔ Planning migration
▸ Initialising database across spaces
✔ Initialising database across spaces
│  contract:  src/prisma/contract.json
│  database:  postgres://****@localhost:55432/qa3_s1

✔ Applied 1 operation(s) across 1 contract space

App space
├─ Create table "user"
└─ marker bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c

✔ Advanced ref "db" → bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c
→ Confirm the space is up to date: prisma migration status
exit 0
```

SQL checks:

- Schemas: `prisma` (owner `postgres`) only. No `prisma_contract`, no `_prisma`.
- Tables in `prisma`: `config`, `contract`, `ledger`, `signatures`. `SELECT … FROM prisma.marker` fails with `relation "prisma.marker" does not exist`.
- `signatures`: `_prisma | ffe352b1… | 3916f444… | {}` and `app | bc4424a6… | 3916f444… | {}`. The space id stays `_prisma`.
- `config`: no row.
- `ledger`: `1 | _prisma | 20261126T1200_create_prisma_tables | empty → ffe352b1` and `2 | app | '' | → bc4424a6`.
- The "brought up to date" line appears once; only "App space" is listed.

```
$ prisma db verify    [new]
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying database marker...
✔ Verifying database marker...
▸ Introspecting database schema
✔ Introspecting database schema
▸ Verifying contract spaces
✔ Verifying contract spaces
│  contract:  src/prisma/contract.json
│  mode:      full (marker + schema, tolerant)
│  database:  postgres://****@localhost:55432/qa3_s1

✔ Database marker and schema match contract

storageHash:  bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c
profileHash:  3916f444a8a17ad749191acf9e08dad97d1a327b88c2f1d45d12f240296aa8b2
exit 0

$ prisma migration status    [new]
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa3_s1

(no migrations)

✔ No migrations found
exit 0

$ prisma migration log    [new]
│  database:  postgres://****@localhost:55432/qa3_s1

Applied at                  Migration  Change       Ops
2026-11-29 08:56:53 +11:00  —          ∅ → bc4424a  1 ops
2026-11-28T21:56:53.504Z	app			bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c	1
exit 0
```

(The tab-separated line is standard output; the table is standard error.) The `--json` output of all three contains `_prisma` zero times.

## Scenario 2: a database set up by the release candidate — Pass

`qa3_s2`: RC `db init` (contract v1, migration 1 on disk) applied `Create table "user"`; RC `db migrate` then said "✔ Already up to date". As in earlier runs I also ran `qa3_s2b`, where RC `db migrate` alone applied migration 1.

Rows before the upgrade:

```
qa3_s2  prisma_contract.marker    app|bc4424a6…|3916f444…|{}|{}|2026-11-29 08:57:08.554407+11
        prisma_contract.ledger    1|app||bc4424a6||bc4424a6|932586729a5ff122b40cd0865a5f0729|2026-11-29 08:57:08.554407+11
        prisma_contract.contract  bc4424a6…|bc89b1ba2c421d40ffe4f3cb039dbf27|2026-11-29 08:57:08.554407+11
qa3_s2b prisma_contract.marker    app|bc4424a6…|3916f444…|{}|{}|2026-11-29 08:57:16.039508+11
        prisma_contract.ledger    1|app|20261127T1038_initial|9caa1a46|empty|bc4424a6|64aa3dde389c188092caee1223319497|2026-11-29 08:57:16.039508+11
        prisma_contract.contract  bc4424a6…|7b2997136d0715183435f985e7733f36|2026-11-29 08:57:16.039508+11
```

New release, contract v2, both migrations (the same output on both databases apart from the name):

```
$ prisma db migrate    [new]
The records Prisma keeps for itself in this database were brought up to date.
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa3_s2

✔ Applied 1 migration(s) (1 operation(s)) across 1 contract space(s)

App space
├─ Add column "name" to "user"
└─ marker 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104

✔ Advanced ref "db" → 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104
→ Check every space against the database: prisma migration status
app	20261127T1039_add_name	bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c	174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104	1
exit 0
```

SQL checks, `qa3_s2`:

```
schemas: prisma (postgres) only
tables:  prisma.config, contract, ledger, signatures; no marker
## prisma.signatures
_prisma|ffe352b1…|3916f444…|{}|2026-11-29 08:57:17.346043+11
app|174956a1…|3916f444…|{}|2026-11-29 08:57:17.388193+11
## prisma.config                (no row)
## prisma.ledger
1|app||bc4424a6||bc4424a6|932586729a5ff122b40cd0865a5f0729|2026-11-29 08:57:08.554407+11     (unchanged)
2|_prisma|20261126T1200_create_prisma_tables|5c3a9070|empty|ffe352b1|217cd1dc…|…
3|app|20261127T1039_add_name|b17a3a83|bc4424a6|174956a1|d6ab6b6a…|…
## prisma.contract
174956a1…|d10a0754…|…
bc4424a6…|bc89b1ba2c421d40ffe4f3cb039dbf27|2026-11-29 08:57:08.554407+11                       (unchanged)
```

`qa3_s2b` is the same, with its own ledger row 1 and contract row unchanged. `user` has `email`, `id`, `name`. Migration 2 was applied from `bc4424a6`, on top of the first.

The `app` signature moved to v2 because migration 2 ran, so I checked the copy on its own in `qa3_s2c`: RC `db migrate` with migration 1, then the new release with contract v1 and migration 1 only. Before: `marker app|bc4424a6…|3916f444…|{}|meta {}|updated_at 2026-11-29 08:57:25.312361+11`. After: `signatures app|bc4424a6…|3916f444…|{}|signed_at 2026-11-29 08:57:25.312361+11`. Hashes, invariants and time copied exactly; no `config` row.

The `_prisma` ledger row's operations, in order: `check-release-candidate-columns.{marker,ledger,contract}`, `check-schema-holds-only-prisma-tables` (new), `rename-release-candidate-schema`, `create-schema`, `create-table.{signatures,config,ledger,contract}`, `check-columns.{marker,signatures,config,ledger,contract}`, `move-marker`.

Second `db migrate` on both:

```
$ prisma db migrate    [new]
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa3_s2

✔ Already up to date

App space
├─ (no operations)
└─ marker 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104

✔ Advanced ref "db" → 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104
→ Check every space against the database: prisma migration status
exit 0
```

No "brought up to date" line; `dumpall` before and after identical on both.

## Scenario 3: commands that only read, before the upgrade — Pass

`qa3_s3`: RC `db migrate` applied migration 1. New release, contract v2, both migrations. All seven commands (`db verify`, `db verify --schema-only`, `migration status`, `migration log`, `db migrate --show`, `db init --dry-run`, `db update --dry-run`) printed this and exited 2. `db verify` first prints "▸ Connecting to database... ✔ … ▸ Verifying database marker... ✘ Verifying database marker...".

```
✘ [CONTRACT.PRISMA_SPACE_BEHIND] The records Prisma keeps for itself in this database are not up to date with the installed release of Prisma
  why: They are in the schema `prisma_contract`, where the release candidates of Prisma 8 kept them. This release keeps them in the schema `prisma`, so it cannot read which contract the database matches until they are brought up to date.
→ Bring the records up to date, in a project that applies migrations: prisma db migrate
→ Bring the records up to date, in a project that changes its database with db update: prisma db update
→ Bring the records up to date, in a project that only signs its database: prisma db sign
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.PRISMA_SPACE_BEHIND
exit 2
```

Afterwards the schema was still `prisma_contract` and `dumpall` identical. The `--json` envelope carries the same summary, `why` and next actions. As a user: clear; it names the new schema `prisma`.

Extra checks of the other two pieces of advice:

- `qa3_s3u`: RC `db init`; new release, contract v2, `prisma db update`:

  ```
  The records Prisma keeps for itself in this database were brought up to date.
  ▸ Introspecting database schema
  ✔ Introspecting database schema
  ▸ Planning migration
  ✔ Planning migration
  ▸ Updating database across spaces
  ✔ Updating database across spaces
  │  contract:  src/prisma/contract.json
  │  database:  postgres://****@localhost:55432/qa3_s3u

  ✔ Applied 1 operation(s) across 1 contract space
  ⚠ control policy suppressed: namespace "__unbound__" — namespace '__unbound__' has effective control 'external' but declared 'external'

  App space
  ├─ Add column "name" to "user"
  └─ marker 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104

  ✔ Advanced ref "db" → 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104
  → Confirm the space is up to date: prisma migration status
  exit 0
  ```

  Schema `prisma`; `signatures` `_prisma` and `app → 174956a1…`.

- `qa3_s3s`: RC `db init`; new release, contract v1, `prisma db sign`: "The records Prisma keeps for itself in this database were brought up to date.", "✔ app: unchanged, already signed with bc4424a6…", "✔ Database signed", exit 0. Schema `prisma`.

Stumble (carried, not from this change): the `⚠ control policy suppressed: namespace "__unbound__" …` line.

## Scenario 4: the application, before and after — Pass

`qa3_s4`: RC `db migrate` applied migration 1. New release's application, contract v1. `src/main.ts` uses default client options; `src/main-log.ts` passes `log: console`.

```
$ tsx src/main.ts
users: 1
exit 0
$ tsx src/main-log.ts
{
  code: 'CONTRACT.PRISMA_SPACE_BEHIND',
  scope: 'marker-verification',
  expected: {
    storageHash: 'bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c',
    profileHash: '3916f444a8a17ad749191acf9e08dad97d1a327b88c2f1d45d12f240296aa8b2'
  },
  actual: null,
  message: 'The records Prisma keeps for itself in this database are not up to date with the installed release of Prisma, so the contract the database matches cannot be read. Run the command the project already uses to change its database: `prisma db migrate` in a project that applies migrations, `prisma db update` in one that changes its database with `db update`, or `prisma db sign` in one that only signs it. Each brings the records Prisma keeps for itself up to date before it does its usual work.'
}
users: 2
exit 0
```

Schema still `prisma_contract`. One warning (with `log`), it names `prisma db migrate`, queries ran.

After `prisma db migrate` ("…were brought up to date.", "✔ Already up to date", exit 0; schema `prisma`): `main-log.ts` printed `users: 3`, no warning; `main.ts` printed `users: 4`.

Restricted role `qa_app4`: `GRANT USAGE ON SCHEMA public`, `SELECT, INSERT ON public."user"`, `USAGE ON SCHEMA prisma`, `SELECT ON prisma.signatures`. `has_schema_privilege`/`has_table_privilege` gave `prisma USAGE t`, `signatures t`, `config f`, `ledger f`, `contract f`. As `qa_app4`: `main-log.ts` printed `users: 5` with no warning, `main.ts` printed `users: 6`, both exit 0.

(My first attempt put `CREATE ROLE qa_app4` in the same statement as the grants; the role already existed, so PostgreSQL rolled back the grants and the app failed with `permission denied for table user`. That was my setup error, not the product's. I re-ran the grants alone.)

## Scenario 5: a role that does not own the old schema — Pass

`qa3_s5`, database and schema `public` owned by `qa_admin`. RC `db init` as `qa_admin` created `prisma_contract` and its tables, all owned by `qa_admin`. As `postgres`: `GRANT ALL ON SCHEMA prisma_contract`, `ALL ON ALL TABLES` and `ALL ON ALL SEQUENCES IN SCHEMA prisma_contract`, `ALL ON SCHEMA public`, `ALL ON ALL TABLES IN SCHEMA public`, `CREATE ON DATABASE qa3_s5`, all to `qa_migrator`.

New release as `qa_migrator`, contract v1, migration 1:

```
$ prisma db migrate    [new]
✘ [MIGRATION.PRECHECK_FAILED] The records Prisma keeps for itself in this database could not be brought up to date
  why: The role that runs this command must have the privileges of the role that owns schema "prisma_contract", because renaming a schema needs them. Find the owners of the schema and its tables with SELECT nspowner::regrole FROM pg_namespace WHERE nspname = 'prisma_contract' and SELECT relname, relowner::regrole FROM pg_class WHERE relnamespace = to_regnamespace('prisma_contract') AND relkind = 'r'. Give the schema and its tables to the migrating role with ALTER SCHEMA "prisma_contract" OWNER TO <migrating role>, then ALTER TABLE "prisma_contract"."marker" OWNER TO <migrating role>, ALTER TABLE "prisma_contract"."ledger" OWNER TO <migrating role>, ALTER TABLE "prisma_contract"."contract" OWNER TO <migrating role>.
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
exit 2
```

Nothing changed: `prisma_contract` owned by `qa_admin`, `dumpall` identical. Following the advice as `postgres`: both queries returned `qa_admin` (schema; `marker`, `ledger`, `contract`), then `ALTER SCHEMA "prisma_contract" OWNER TO qa_migrator` and the three `ALTER TABLE … OWNER TO qa_migrator`. Next run as `qa_migrator`:

```
$ prisma db migrate    [new]
The records Prisma keeps for itself in this database were brought up to date.
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa3_s5

✔ Already up to date

App space
├─ (no operations)
└─ marker bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c

✔ Advanced ref "db" → bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c
→ Check every space against the database: prisma migration status
exit 0
```

`prisma` and its four tables are owned by `qa_migrator`; `signatures` has `_prisma` and `app | bc4424a6…`; ledger row 1 and the contract row unchanged; the `_prisma` ledger row added.

## Scenario 6: both schemas — Pass

**First half**, `qa3_s2b` (upgraded in scenario 2) plus `CREATE SCHEMA prisma_contract`:

```
$ prisma db migrate    [new]
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa3_s2b

✔ Already up to date

App space
├─ (no operations)
└─ marker 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104

✔ Advanced ref "db" → 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104
→ Check every space against the database: prisma migration status
exit 0
```

`db verify`: "✔ Database marker and schema match contract", exit 0. Both schemas remain.

**Second half**, `qa3_s6`: RC `db migrate` applied migration 1, then `CREATE SCHEMA prisma` (empty, owned by `postgres`, the migrating role). New release, contract v2:

```
$ prisma db migrate    [new]
The records Prisma keeps for itself in this database were brought up to date.
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa3_s6

✔ Applied 1 migration(s) (1 operation(s)) across 1 contract space(s)

App space
├─ Add column "name" to "user"
└─ marker 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104

✔ Advanced ref "db" → 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104
→ Check every space against the database: prisma migration status
app	20261127T1039_add_name	bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c	174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104	1
exit 0
```

The empty `prisma` was dropped, `prisma_contract` renamed: only `prisma` remains, with its four tables; ledger row 1 (`20261127T1038_initial`) and contract row `bc4424a6…|7b299713…` unchanged; `user` has `name`.

**A table in `prisma`**, `qa3_s6n`: RC `db migrate`, then `CREATE SCHEMA prisma; CREATE TABLE prisma.foo (id int)`:

```
$ prisma db migrate    [new]
✘ [MIGRATION.PRECHECK_FAILED] The records Prisma keeps for itself in this database could not be brought up to date
  why: Schema "prisma" must hold nothing but Prisma's own tables, each in the form Prisma gives it, because this release keeps its own tables in "prisma" and never mixes them with a project's own objects. A schema "prisma" that holds anything else is the project's own. Rename it with ALTER SCHEMA "prisma" RENAME TO <other schema>, change the contract and every other place that names it to the new name, then run the command again. This command found objects there that Prisma did not create. In this database, those objects are table prisma.foo.
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
exit 2
```

Nothing changed (`prisma.foo` and the three `prisma_contract` tables remain; `dumpall` identical). The `--json` `meta.failedCheck.operationId` is `_prisma.check-schema-holds-only-prisma-tables`. In this state `db verify` still advises `prisma db migrate`, `db update` and `db sign` (carried from earlier runs). Following the advice, `ALTER SCHEMA "prisma" RENAME TO myprisma`, the next `db migrate` brought the records up to date and applied migration 2: `prisma` has its four tables, ledger rows 1 to 3, `user` has `name`, and `myprisma.foo` is untouched. (I piped that run into `head`, which cut its output and made it report exit 1 through a broken pipe; the database state above shows it finished.)

**An empty `prisma` owned by another role**, `qa3_s6r`: database and `public` owned by `qa_migrator`, RC `db migrate` as `qa_migrator`, then `CREATE SCHEMA prisma AUTHORIZATION qa_admin`. New release as `qa_migrator`:

```
$ prisma db migrate    [new]
✘ [MIGRATION.PRECHECK_FAILED] The records Prisma keeps for itself in this database could not be brought up to date
  why: The role that runs this command must have the privileges of the role that owns schema "prisma" while the schema is empty, because Prisma takes an empty "prisma" as its own and keeps its tables there, and a schema another role owns stays that role's. Give the empty schema to the migrating role with ALTER SCHEMA "prisma" OWNER TO <migrating role>, or drop it with DROP SCHEMA "prisma", then run the command again.
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
exit 2
```

Both schemas remain unchanged. After `ALTER SCHEMA "prisma" OWNER TO qa_migrator`, the next run succeeded ("…brought up to date.", "✔ Applied 1 migration(s) (1 operation(s))", exit 0); `prisma` owned by `qa_migrator` with four tables.

The script and the instructions now agree that an empty `prisma` owned by the migrating role is dropped. Last run's failure here is resolved by the script change.

## Scenario 7: a command the change policy refuses — Pass

`qa3_s7`: RC `db migrate` applied migration 1. I added `"policies": { "change": ["migrate"] }` to `rc/migrations/app/refs/db.json`:

```
$ prisma db migrate --to db --permit-policy-change    [rc]
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa3_s7
│  to:          db

✔ Policies updated: change: migrate

App space
├─ (no operations)
└─ marker bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c

✔ Advanced ref "db" → bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c
→ Check every space against the database: prisma migration status
exit 0
```

`prisma_contract.marker.meta` for `app`: `{"policies": {"change": ["migrate"], "dataProtection": {"dataLoss": "data-loss-with-consent", "accessWidening": "access-widening-with-consent"}}}`.

New release, contract v2, both migrations:

```
$ prisma db update    [new]
The records Prisma keeps for itself in this database were brought up to date.
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The marker records change: migrate, so db update may not move it.
→ Migrations on disk already lead from the database to `174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104`, so a migration planned now would be a second path between the same two contracts, and `db migrate` applies only one of them. Apply them with `prisma db migrate --to 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104`, which names the migration.ts to change if one of them fails.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CHANGE_POLICY_FORBIDS
exit 2
```

SQL checks: schema `prisma`; `prisma.config` holds `t | {"change": ["migrate"], "dataProtection": {"dataLoss": "data-loss-with-consent", "accessWidening": "access-widening-with-consent"}}`, and a `jsonb` comparison with the release candidate's `meta -> 'policies'` is `t`; `signatures app | bc4424a6…`; `user` has no `name`. The user learns both things: the first line says the records were brought up to date, the error says `db update` was refused.

Then `new/migrations/app/refs/db.json` with hash `bc4424a6…` and `"policies": { "change": ["migrate", "reconcile"] }`:

```
$ prisma db migrate --to db --permit-policy-change    [new]
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa3_s7
│  to:          db

✔ Policies updated: change: migrate, reconcile

App space
├─ (no operations)
└─ marker bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c

✔ Advanced ref "db" → bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c
→ Check every space against the database: prisma migration status
exit 0
```

`config.policies` became `{"change": ["migrate", "reconcile"], "dataProtection": {…with-consent…}}`. `signatures` (space, core hash, `signed_at`) identical before and after. `prisma db update` then applied `Add column "name" to "user"`, exit 0 (with the same `__unbound__` warning), and `signatures app` moved to `174956a1…`.

Stumble (carried): "why: The marker records change: migrate" names the marker, which no longer exists; the policy is in `prisma.config`.

## Scenario 8: the release candidate's tool against an upgraded database — Pass; the instructions describe it truthfully

`qa3_s2` (upgraded in scenario 2), RC project, contract v2, both migrations.

```
$ prisma db verify    [rc]
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying database marker...
✘ Verifying database marker...
│  contract:  src/prisma/contract.json
│  mode:      full (marker + schema, tolerant)
│  database:  postgres://****@localhost:55432/qa3_s2

✘ Marker missing

✘ [CONTRACT.MARKER_MISSING] Database not signed
  why: No database signature (marker) found
→ Sign the database: prisma db sign --db <url>
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.MARKER_MISSING
exit 4
```

No schema created (only `prisma`).

```
$ prisma db migrate    [rc]
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa3_s2

✔ Applied 2 migration(s) (1 of 3 operation(s); the other 2 had nothing to do, since their postchecks already held) across 1 contract space(s)

App space
├─ Create schema "public"
├─ Create table "user"
├─ Add column "name" to "user"
└─ marker 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104

✔ Advanced ref "db" → 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104
→ Check every space against the database: prisma migration status
app	20261127T1038_initial		bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c	2
app	20261127T1039_add_name	bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c	174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104	1
exit 0
```

It created a new `prisma_contract` with `marker app → 174956a1…` and ledger rows `20261127T1038_initial (empty → bc4424a6)` and `20261127T1039_add_name (bc4424a6 → 174956a1)`. `prisma` was untouched (`dumpall` identical). Afterwards the new release's `db verify` ("✔ Database marker and schema match contract"), `migration status` ("✔ Up to date") and `db migrate` ("✔ Already up to date") were clean and said nothing about `prisma_contract`.

The RC application on the upgraded `qa3_s4`: `main.ts` printed `users: 7`; `main-log.ts` logged `CONTRACT.MARKER_MISSING`, `message: 'Contract marker not found in database'`, then `users: 8`. No schema created.

Compared with the instructions' sections "Move every tool that changes the database to this release at once" and "After the database is brought up to date": the new `prisma_contract`, the replay of every migration with already-held operations skipped, RC `db verify` reporting the database not signed and suggesting `prisma db sign`, and the RC application warning only with `log` all match.

## Scenario 9: the upgrade instructions — Pass, with two doubts

Followed `upgrade-instructions/pending/prisma-tables-in-prisma-schema/app/instructions.md` on `wip/qa/rc`.

1. Detection `prisma-tables-move-to-prisma-schema`: `"@prisma/orm-postgres"\s*:` matches `rc/package.json` line 6 (`"@prisma/orm-postgres": "8.0.0-rc.25",`). Applies.
2. Detection `name-the-prisma-schema`: `prisma_contract` outside `node_modules` in `wip/qa/rc`: no files (18 inside `node_modules`, the RC's own packages). Nothing to change.
3. Detection `rename-a-namespace-named-prisma`: `namespace\s+prisma(_contract)?\s*\{` in `*.prisma`: no match in the RC project. It does match the scenario-12 contract (`namespace prisma_contract {` at the time of the search).
4. "Run the command the project already uses … once": done for `db migrate` (scenario 2), `db update` (`qa3_s3u`), `db sign` (`qa3_s3s`). All work.
5. "Renames the schema first, before its own checks" and "reads the policies it checks from `prisma.config`": confirmed in scenario 7.
6. Read-only commands stop with `CONTRACT.PRISMA_SPACE_BEHIND` and give the three commands: confirmed (scenario 3). The client warns only with `log`: confirmed (scenario 4).
7. Owner queries and `ALTER … OWNER TO` statements: work (scenario 5).
8. CREATE privilege, `qa3_s9c` (`qa_migrator` owns `prisma_contract` and its tables; `REVOKE CREATE ON DATABASE qa3_s9c FROM PUBLIC` and from `qa_migrator`):

   ```
   ✘ [MIGRATION.PRECHECK_FAILED] The records Prisma keeps for itself in this database could not be brought up to date
     why: The role that runs this command must have the CREATE privilege on the database, because renaming schema "prisma_contract" needs it. Grant it with GRANT CREATE ON DATABASE <database> TO <migrating role>, or run the command once as a role that has it and also owns the schema and its tables.
   → Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
     docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
   exit 2
   ```

   After `GRANT CREATE ON DATABASE qa3_s9c TO qa_migrator`: brought up to date, exit 0, `prisma` owned by `qa_migrator`. The message now says the role must also own the schema and tables (last run's stumble fixed).
9. View on `marker`: the text says the message names each object with its schema, "In this database, those objects are view public.marker_view." Exactly what scenario 10 printed.
10. `prisma` holding something else: the text's quoted start (`Schema "prisma" must hold nothing but Prisma's own tables`) and ending (`In this database, those objects are table …`) match scenarios 6 and 11. Rename advice works (scenarios 6 and 11).
11. Empty `prisma` owned by another role: matches scenario 6.
12. `prisma_contract` exists and `prisma` holds Prisma's tables, `qa3_s9b`: a copy of `qa3_s2` after scenario 8 (both schemas full) with the `_prisma` row deleted from `prisma.signatures`, so Prisma's own migration is pending again. I had to make this state by hand; scenario 8's state alone does not stop, because the `_prisma` space is already up to date there.

    ```
    ✘ [MIGRATION.PRECHECK_FAILED] The records Prisma keeps for itself in this database could not be brought up to date
      why: Schema "prisma" must be empty while schema "prisma_contract" exists. This release keeps Prisma's own tables in "prisma", and "prisma_contract" holds the tables a release candidate of Prisma 8 created, so Prisma drops an empty "prisma" and renames "prisma_contract" to it, and does not choose between them when "prisma" holds anything. Follow the upgrade instructions before dropping either schema.
    → Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
      docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
    exit 2
    ```

    Nothing changed. The instructions' listing query returned the four `prisma` tables and three `prisma_contract` tables; counts: `prisma_contract.marker 1`, `prisma_contract.ledger 2`, `prisma.signatures 1`, `prisma.ledger 3`. Matches the text.
13. After an RC tool ran (`qa3_s2`): `SELECT count(*) FROM pg_namespace WHERE nspname = 'prisma_contract'` returned 1; the listing returned `20261127T1038_initial → bc4424a6…` and `20261127T1039_add_name → 174956a1…`; compared by space and `destination_core_hash`, both are in `prisma.ledger`, so both read as "ran again". Correct.
14. Grants, `qa3_s9`: role `qa_app9` with `USAGE ON SCHEMA prisma_contract` and `SELECT ON prisma_contract.marker`. After the upgrade: `USAGE` on `prisma` `t` (carried over), `SELECT` on `prisma.signatures` `f`, on `prisma.config` `f`, as the text says. The app as `qa_app9` with `log` logged `CONTRACT.MARKER_MISSING`, `'Contract marker not found in database'`, and ran its query (`users: 1`), as the text says. After the text's "After" grants (`USAGE ON SCHEMA prisma`, `SELECT ON prisma.signatures`): no warning, `users: 2`.
15. "A role that runs Prisma's commands … needs `SELECT` on both": as `qa_app9` with only `signatures`:

    ```
    $ prisma db verify    [new]
    ▸ Connecting to database...
    ✔ Connecting to database...
    ▸ Verifying database marker...
    ✘ Verifying database marker...
    ✘ [CONTRACT.MARKER_READ_FAILED] Database error while reading contract marker
      why: The role that runs this command may not read prisma.config, which records the database's policies. Grant it SELECT on prisma.config.
    → Could not read marker at prisma.config for space "app". Verify read permissions, connectivity, and locks, then retry.
      docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.MARKER_READ_FAILED
    exit 2
    ```

    `migration status` printed the same. After `GRANT SELECT ON prisma.config`: `db verify` "✔ Database marker and schema match contract" and `migration status` "✔ Up to date", both exit 0. Matches the text. But see stumble 3 and observation 2 below.
16. Prisma Studio: the registry's `@prisma/studio-core` `latest` is `0.36.0`, published `2026-11-27T18:20:56Z`. The commit that moved the schema from `_prisma` to `prisma` is dated 2026-11-29. So 0.36.0 was very likely built to read `_prisma`, not `prisma`. The text says versions before 0.36.0 read only `prisma_contract` and to use "a version of Prisma Studio that reads them from `prisma`", without naming one. I did not download the package to check, so this is unverified. See doubt 1.
17. Pre-release-candidate (`0.x`) tables: not run (needs a second install).

Wording in the instructions: in `name-the-prisma-schema` the lead-in is duplicated: "For example, for the application's role:" followed by a blank line and "For example, for the application's role, `app`:".

## Scenario 10: an object that depends on the old marker — Pass

`qa3_s10`: RC `db migrate` applied migration 1, then `CREATE VIEW public.marker_view AS SELECT space, core_hash FROM prisma_contract.marker`. New release, contract v2:

```
$ prisma db migrate    [new]
✘ [MIGRATION.PRECHECK_FAILED] The records Prisma keeps for itself in this database could not be brought up to date
  why: No object outside table "prisma_contract"."marker" may depend on it, because this migration drops it once its rows are moved into "prisma"."signatures" and "prisma"."config", and PostgreSQL does not drop a table another object depends on. Drop each such object, such as a view over the table, then create them again over "prisma"."signatures" once the command has run. In this database, those objects are view public.marker_view.
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
exit 2
```

Stopped before changing anything: schema `prisma_contract`, three tables, `dumpall` identical, `user` has no `name`. The message names the view with its schema; `--json` has `blockingObjects: [{"kind":"view","name":"public.marker_view"}]` and `databaseUnchanged: true`. After `DROP VIEW public.marker_view`:

```
$ prisma db migrate    [new]
The records Prisma keeps for itself in this database were brought up to date.
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa3_s10

✔ Applied 1 migration(s) (1 operation(s)) across 1 contract space(s)

App space
├─ Add column "name" to "user"
└─ marker 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104

✔ Advanced ref "db" → 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104
→ Check every space against the database: prisma migration status
app	20261127T1039_add_name	bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c	174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104	1
exit 0
```

`prisma` with four tables. Last run's failure (view not named) is fixed.

## Scenario 11: a project's own `prisma` schema on a new database — Pass

`qa3_s11`: `CREATE SCHEMA prisma; CREATE TABLE prisma.widgets (id int primary key, label text); INSERT INTO prisma.widgets VALUES (1,'keep me')`. New release, contract v1, no migrations:

```
$ prisma db init    [new]
✘ [MIGRATION.PRECHECK_FAILED] The records Prisma keeps for itself in this database could not be brought up to date
  why: Schema "prisma" must hold nothing but Prisma's own tables, each in the form Prisma gives it, because this release keeps its own tables in "prisma" and never mixes them with a project's own objects. A schema "prisma" that holds anything else is the project's own. Rename it with ALTER SCHEMA "prisma" RENAME TO <other schema>, change the contract and every other place that names it to the new name, then run the command again. This command found objects there that Prisma did not create. In this database, those objects are table prisma.widgets.
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
exit 2
```

Nothing changed: the schemas hold only `prisma.widgets` and its index `widgets_pkey`; no `public.user`; the row `1 | keep me` is there. After `ALTER SCHEMA "prisma" RENAME TO shop`:

```
$ prisma db init    [new]
The records Prisma keeps for itself in this database were brought up to date.
▸ Introspecting database schema
✔ Introspecting database schema
▸ Planning migration
✔ Planning migration
▸ Initialising database across spaces
✔ Initialising database across spaces
│  contract:  src/prisma/contract.json
│  database:  postgres://****@localhost:55432/qa3_s11

✔ Applied 1 operation(s) across 1 contract space

App space
├─ Create table "user"
└─ marker bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c

✔ Advanced ref "db" → bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c
→ Check every space against the database: prisma migration status
exit 0
```

Tables: `prisma.config`, `contract`, `ledger`, `signatures`, `public.user`, `shop.widgets` (row intact).

**As a role with no privileges on that schema**, `qa3_s11r`: database and `public` owned by `qa_migrator`; as `postgres`, `CREATE SCHEMA prisma AUTHORIZATION qa_admin; CREATE TABLE prisma.widgets (id int primary key); ALTER TABLE prisma.widgets OWNER TO qa_admin; REVOKE ALL ON SCHEMA prisma FROM PUBLIC`. `qa_migrator` has `USAGE f`, `CREATE f` on `prisma`, `SELECT f` on `prisma.widgets`. `db init` as `qa_migrator` printed the same message, ending "In this database, those objects are table prisma.widgets.", exit 2; nothing changed. After `qa_admin`'s schema was renamed to `shop`, `db init` as `qa_migrator` succeeded (exit 0), `prisma` owned by `qa_migrator`.

Stumble: on a brand-new database with no release candidate involved, the summary says the records "could not be brought up to date" and the only next step is "Follow the upgrade instructions". A user starting a new project is not upgrading.

## Scenario 12: a contract that declares a namespace named `prisma` — Pass

`qa3_s12`: new release, contract v1, `db migrate` applied migration 1. Then the contract source became `wip/qa/r3/contracts/v3.prisma` (v1 plus `namespace prisma { model Widget … @@map("widgets") }`):

```
$ prisma contract emit    [new]
▸ Resolving contract source...
✔ Resolving contract source...
▸ Emitting contract...
✔ Emitting contract...
│  contract:  src/prisma/contract.json
│  types:     src/prisma/contract.d.ts

✔ Emitted contract.json and contract.d.ts

storageHash:  3b2a1983bc5ebeda5e8db180806b72745ac6fa0db326d93ddf8665a7dd1fbae8
profileHash:  3916f444a8a17ad749191acf9e08dad97d1a327b88c2f1d45d12f240296aa8b2

⚠ [CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED] src/prisma/contract.prisma Your contract does not list the capabilities it requires, so it requires those of the newest PostgreSQL version and of the driver. Prisma 8.0 removes this default and requires the list. Write this as the contract entry in the config, with its import:

contract: {
  path: "./src/prisma/contract.prisma",
  requiredCapabilities: [...postgres18, ...postgresDriver],
}

import { postgres18, postgresDriver } from '@prisma/orm-postgres/config';
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED
src/prisma/contract.json
src/prisma/contract.d.ts
exit 0
```

(The emit accepts the contract, as the instructions say. The capabilities warning is unrelated to this change.)

```
$ prisma migration plan    [new]
✘ [MIGRATION.PLANNING_FAILED] Migration planning failed
  why: Namespace "prisma" of this contract is the schema "prisma", which is reserved for Prisma's own tables.
→ Prisma keeps its own tables in the schema "prisma", and the release candidates of Prisma 8 kept them in "prisma_contract". A project's own tables never go in either, so that Prisma's tables are never mixed with them. Rename the namespace in the contract, emit the contract, and run the command again. If the database already has a schema of that name holding the project's tables, rename it to the new name first, with ALTER SCHEMA "<schema>" RENAME TO <new name>.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PLANNING_FAILED
exit 2

$ prisma db update    [new]
▸ Introspecting database schema
✔ Introspecting database schema
▸ Planning migration
✘ Planning migration
✘ [MIGRATION.PLANNING_FAILED] Migration planning failed
  why: Namespace "prisma" of this contract is the schema "prisma", which is reserved for Prisma's own tables.
→ Prisma keeps its own tables in the schema "prisma", and the release candidates of Prisma 8 kept them in "prisma_contract". A project's own tables never go in either, so that Prisma's tables are never mixed with them. Rename the namespace in the contract, emit the contract, and run the command again. If the database already has a schema of that name holding the project's tables, rename it to the new name first, with ALTER SCHEMA "<schema>" RENAME TO <new name>.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PLANNING_FAILED
exit 2
```

No migration folder was written (`migrations/app` still holds only `20261127T1038_initial` and `refs`). Schemas, tables and every row of `prisma` were identical before and after both commands. No `prisma.widgets`.

Extra checks:

- `qa3_s12i`, a new empty database, contract v3, `prisma db init`: prints "The records Prisma keeps for itself in this database were brought up to date." and then the same `MIGRATION.PLANNING_FAILED`, exit 2. Afterwards the database has `prisma` with Prisma's four tables and nothing of the project's. So on a new database `db init` creates Prisma's own tables before it refuses the contract. Harmless, and consistent with "the command brings Prisma's tables up to date before it reads anything else", but the user sees a success line followed by a failure.
- A namespace `prisma_contract` instead: `db update` on `qa3_s12` refused with `why: Namespace "prisma_contract" of this contract is the schema "prisma_contract", which is reserved for Prisma's own tables.`; no `prisma_contract` schema created.
- Not run: `db migrate` refusing a planned migration into `prisma` with `MIGRATION.CONTRACT_SPACE_VIOLATION`, because the planner refuses to plan one and I did not hand-write a migration.

## Confusing messages and doubts, most important first

Doubts about the upgrade instructions:

1. **Prisma Studio version.** `@prisma/studio-core` `0.36.0` (the `latest`) was published on 2026-11-27, two days before the schema became `prisma`. It most likely reads `_prisma`. The instructions say to use "a version of Prisma Studio that reads them from `prisma`" without naming one, and may imply that 0.36.0 is it. Not verified: I did not download the package.
2. **`migration status` as a role without `SELECT` on `prisma.ledger`** (`qa3_s9`, role `qa_app9` with `signatures` and `config` only) prints "✔ Up to date" but leaves out "✓ applied" on the applied migration, which `postgres` sees. It does not say that it could not read the ledger. The instructions list `signatures` and `config` as what a command role needs, not `ledger`. Probably not from this change.

Confusing messages:

1. **New database, wrong framing** (scenario 11): a project's own `prisma` schema on a fresh database gives "The records Prisma keeps for itself in this database could not be brought up to date" and "→ Follow the upgrade instructions". Nothing is being upgraded.
2. **`MIGRATION.CHANGE_POLICY_FORBIDS` says "The marker records change: migrate"** (scenario 7). The policy is in `prisma.config` now. Carried from the last run.
3. **`CONTRACT.MARKER_READ_FAILED` for `prisma.config`** (scenario 9, step 15): the summary is "Database error while reading contract marker" and the next step is "Could not read marker at prisma.config for space "app". Verify read permissions, connectivity, and locks, then retry." `config` is not a marker and has no row per space; the `why` line is clear, the other two contradict it.
4. **`db update` prints `⚠ control policy suppressed: namespace "__unbound__" — namespace '__unbound__' has effective control 'external' but declared 'external'`** (scenarios 3 and 7). Internal name; says a value differs from itself. Carried; probably not from this change.
5. **`db init` with a contract that declares `namespace prisma` on a new database** prints "…were brought up to date." and then fails (scenario 12, extra check).
6. Minor, carried: no output says the schema was renamed or `marker` replaced; CLI still says "marker" for the signature (`└─ marker <hash>`, "Verifying database marker...", "Database marker and schema match contract"); on a brand-new database `db init` says the records "were brought up to date" when they were created; precheck errors link to the folder of all upgrade guides and use `error-reference#CODE` where other errors use `error-reference/CODE`; the instructions repeat "For example, for the application's role:".

Fixed since the last run: the view blocking the upgrade is now named with its schema in the human output and in `--json`; the CREATE-privilege message now says the other role must also own the schema and tables; the script and the behaviour now agree on an empty `prisma`.

## What I could not run

- The integration tests' database server, for the reason in Setup. A real PostgreSQL 17.11 was used throughout.
- `examples/prisma-8-demo`: it needs the `vector` extension, which this PostgreSQL lacks. The scratch app makes the same client calls.
- Tables from a `0.x` release: needs a second install.
- A command cancelled at a prompt: the CLI ran without a terminal, so no prompt appeared.
- `db migrate` refusing a planned migration into the `prisma` namespace (`MIGRATION.CONTRACT_SPACE_VIOLATION`).
- Whether Prisma Studio 0.36.0 reads `prisma`.
