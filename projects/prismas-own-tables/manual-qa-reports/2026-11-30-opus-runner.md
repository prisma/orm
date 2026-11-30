# Manual QA run, 2026-11-30: Prisma's own tables in `prisma`, upgraded through the contract-hash guide

Branch `own-tables-contract-space` at `afcf8a24c2`. Script: `projects/prismas-own-tables/manual-qa.md`, adapted as asked: each upgrade follows `upgrade-instructions/pending/contract-hash-inputs/app/instructions.md` (bring the database to its newest contract with the release candidate, upgrade, run the guide's script, `prisma contract emit`, then the guide's first command), with `upgrade-instructions/pending/prisma-tables-in-prisma-schema/app/instructions.md` for the move of Prisma's tables.

Result: 5 of 5 scenarios pass. Every claim of the two guides that these scenarios reach held. No extension space was tested (see Setup). Three wordings a user may stumble on are listed at the end; none is new.

## Setup

- **New release:** `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock pnpm build`, once. Exit 0, 103 of 103 tasks, all from cache (log `wip/qa/r4/build.log`). The built `packages/3-targets/postgres/1-target/dist/control.mjs` contains the migration `20261126T1200_create_prisma_tables`. The CLI ran from `examples/prisma-8-demo/node_modules`, as in earlier runs.
- **Release candidate:** `@prisma/orm-postgres@8.0.0-rc.25` and `prisma@8.0.0-rc.36` in `wip/qa/rc`, reused; no install this run.
- **Projects:** one scratch project per scenario, `wip/qa/r4/pN`, each its own git repository (the guide says to commit before the script). A project starts as a release-candidate project (`node_modules` linked to `wip/qa/rc/node_modules`, `prisma.config.ts` importing `prisma/config`). All migrations were planned by the release candidate's own `migration plan`, so they carry the old hashes. "Upgrade" relinks `node_modules` to the new release and uses `wip/qa/new/prisma.config.ts` (which imports `@prisma/cli-engine`, because the new release's `node_modules` here has no `prisma` package; this is a property of the workspace, not of the guides). Contracts: v1 `User { id, email }`, v2 adds `name String?`, v3 adds `age Int?`. Helpers in `wip/qa/r4/lib4.sh`; full transcript in `wip/qa/r4/transcript.log`.
- **Hashes:** old v1 `bc4424a6…` → new `02c2d42b…`; old v2 `174956a1…` → new `a79ba158…`; old profile `3916f444…` → script's `40bfa4c8…`; the emitted contract's profile hash is `8bf60124…`, as step 4 of the hash guide says it will differ for a PostgreSQL contract a release candidate emitted.
- **Database server:** PostgreSQL 17.11 in `wip/qa/pgdata`, started with `LC_ALL=en_US.UTF-8 pg_ctl -D wip/qa/pgdata -l wip/qa/r4/pg.log -o "-p 55432 -k wip/qa/r4" start` (process 37860), stopped with `pg_ctl -D wip/qa/pgdata stop` at the end; 37860 is gone. A new database per scenario, `qa4_sN`.
- **No extension space.** The release candidate's install has no extension package, and the only extension with tables, pgvector, needs the PostgreSQL `vector` extension, which this server does not have. Adding either needs another install, which the script rules out. So the extension half of the hash guide's step 1 and the "route does not apply when an extension's migrations are pending" paragraph are not covered.
- The release candidate's line "Prisma agent skills are out of date …" is filtered out of the quotes.

## Scenario 1: normal path, database at its newest contract, with policies — Pass

### With the release candidate

`qa4_s1`, project `p1`: `contract emit`, `migration plan --name initial`, `db migrate`; contract v2, `contract emit`, `migration plan --name add_name`, `db migrate`. Then `"policies": { "change": ["migrate"] }` added to `migrations/app/refs/db.json`:

```
$ prisma db migrate --to db --permit-policy-change    [rc]
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa4_s1
│  to:          db

✔ Policies updated: change: migrate

App space
├─ (no operations)
└─ marker 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104

✔ Advanced ref "db" → 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104
→ Check every space against the database: prisma migration status
exit 0

$ prisma migration status    [rc]
○   174956a  @contract @db (db)
│↑  20261130T0110_add_name  bc4424a → 174956a  1 ops  ✓ applied
○   bc4424a
│↑  20261130T0110_initial         ∅ → bc4424a  2 ops  ✓ applied
○   ∅

✔ Up to date
```

Before the upgrade:

```
\dn
 prisma_contract | postgres
 public          | pg_database_owner
tables: prisma_contract.contract, ledger, marker
## prisma_contract.marker
app|174956a1…|3916f444…|{}|{"policies": {"change": ["migrate"], "dataProtection": {"dataLoss": "data-loss-with-consent", "accessWidening": "access-widening-with-consent"}}}|2026-11-30 12:10:19.147445+11
## prisma_contract.ledger
1|app|20261130T0110_initial|1a1edd9a|empty|bc4424a6|64aa3dde…|2026-11-30 12:10:08.294707+11
2|app|20261130T0110_add_name|6b9ddcc0|bc4424a6|174956a1|d6ab6b6a…|2026-11-30 12:10:12.179678+11
## prisma_contract.contract
174956a1|a463d2f2…|2026-11-30 12:10:12.179678+11
bc4424a6|7b299713…|2026-11-30 12:10:08.294707+11
```

### Upgrade, script, emit

Committed, upgraded, then from the project root:

```
$ node <guide>/scripts/contract-hash-inputs/contract-hash-inputs.ts
Rewrote 11 files:
  migrations/app/20261130T0110_add_name/migration.json
  migrations/app/20261130T0110_add_name/migration.ts
  migrations/app/20261130T0110_initial/migration.json
  migrations/app/20261130T0110_initial/migration.ts
  migrations/app/refs/db.json
  migrations/snapshots/02c2d42b7048080989886bc4a566686904a8b254149a5161ceec2a884d577432/contract.d.ts
  migrations/snapshots/02c2d42b7048080989886bc4a566686904a8b254149a5161ceec2a884d577432/contract.json
  migrations/snapshots/a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7/contract.d.ts
  migrations/snapshots/a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7/contract.json
  src/prisma/contract.d.ts
  src/prisma/contract.json
Renamed snapshot directories:
  migrations/snapshots/174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104 -> a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7
  migrations/snapshots/bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c -> 02c2d42b7048080989886bc4a566686904a8b254149a5161ceec2a884d577432
Storage hashes (old -> new):
  174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104 -> a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7
  bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c -> 02c2d42b7048080989886bc4a566686904a8b254149a5161ceec2a884d577432
Profile hashes (old -> new):
  3916f444a8a17ad749191acf9e08dad97d1a327b88c2f1d45d12f240296aa8b2 -> 40bfa4c847b75a8ad0b17148c1b54cec831cd110f3429ff5c10064db0d5bbc65
exit 0

$ prisma contract emit    [new]
…
storageHash:  a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7
profileHash:  8bf60124f2eff444303498058072094fc8493bc1cc217a5a75c45937e13b56c3

⚠ [CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED] src/prisma/contract.prisma Your contract does not list the capabilities it requires, …
exit 0
```

The emitted storage hash equals the script's, so step 4's extra migration does not apply. The ref kept its `policies`.

### The guide's first command, `db sign`

The database's policy permits only migrations, so plain `db sign` is refused, as step 5 says. It has already moved Prisma's tables, as the tables guide says:

```
$ prisma db sign --no-advance-ref    [new]
▸ Connecting to database...
✔ Connecting to database...
The records Prisma keeps for itself in this database were brought up to date.
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The marker records change: migrate, so db sign may not sign it.
→ No migration can be planned to move it. No migration records contract 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104, and `migration plan` starts only from a contract a migration records.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CHANGE_POLICY_FORBIDS
exit 2
```

After the refusal: `\dn` shows `prisma` and `public`; `prisma.config` holds `{"change": ["migrate"], "dataProtection": {…with-consent…}}`; `signatures` `app` still `174956a1…|3916f444…`.

```
$ prisma db sign --no-advance-ref --force    [new]
▸ Connecting to database...
✔ Connecting to database...
▸ Introspecting database schema
✔ Introspecting database schema
▸ Signing database
✔ Signing database
│  contract:  src/prisma/contract.json
│  database:  postgres://****@localhost:55432/qa4_s1

✔ app: signed a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7 (was 174956a177dcd26588661edf2462d9ab99747ce74f3f5788792528acb3c86104)

✔ Database signed
ℹ Left ref "db" untouched (--no-advance-ref)
app	updated	a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7
exit 0

$ prisma db migrate    [new]
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa4_s1

✔ Already up to date

App space
├─ (no operations)
└─ marker a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7

✔ Advanced ref "db" → a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7
→ Check every space against the database: prisma migration status
exit 0
```

After:

```
\dn
 prisma | postgres
 public | pg_database_owner
tables: prisma.config, contract, ledger, signatures (no marker, no prisma_contract)
## prisma.signatures
_prisma|a09d73074364119375be59dce815cc2d47ce9c1789ea2fd977d20c6f51735307|be6d434989141f6967d3d314213b2f6e10d987ba7118813f1c7b00675f0983da|{}|2026-11-30 12:10:33.959263+11
app|a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7|8bf60124f2eff444303498058072094fc8493bc1cc217a5a75c45937e13b56c3|{}|2026-11-30 12:10:40.73486+11
## prisma.config
t|{"change": ["migrate"], "dataProtection": {"dataLoss": "data-loss-with-consent", "accessWidening": "access-widening-with-consent"}}
## prisma.ledger
1|app|20261130T0110_initial|1a1edd9a|empty|bc4424a6|64aa3dde…|2026-11-30 12:10:08.294707+11     (unchanged)
2|app|20261130T0110_add_name|6b9ddcc0|bc4424a6|174956a1|d6ab6b6a…|2026-11-30 12:10:12.179678+11  (unchanged)
3|_prisma|20261126T1200_create_prisma_tables|1937b046|empty|a09d7307|759ac0f9…|2026-11-30 12:10:33.959263+11
## prisma.contract
174956a1|a463d2f2…|2026-11-30 12:10:12.179678+11   (unchanged)
bc4424a6|7b299713…|2026-11-30 12:10:08.294707+11   (unchanged)
```

`config` is the release candidate's `meta -> 'policies'` exactly; `force` left it as it was.

```
$ prisma db verify    [new]
…
✔ Database marker and schema match contract

storageHash:  a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7
profileHash:  8bf60124f2eff444303498058072094fc8493bc1cc217a5a75c45937e13b56c3
exit 0

$ prisma db verify --marker-only    [new]
✔ Database marker matches contract
…
exit 0

$ prisma migration status    [new]
○   a79ba15  @contract @db (db)
│↑  20261130T0110_add_name  02c2d42 → a79ba15  1 ops
○   02c2d42
│↑  20261130T0110_initial         ∅ → 02c2d42  2 ops
○   ∅

✔ Up to date
exit 0

$ prisma migration log    [new]
Applied at                  Migration               Change             Ops
2026-11-30 12:10:08 +11:00  20261130T0110_initial   ∅ → bc4424a        2 ops
2026-11-30 12:10:12 +11:00  20261130T0110_add_name  bc4424a → 174956a  1 ops
exit 0
```

As "What `migration status` shows afterwards" says, the earlier migrations are not shown as applied, and the log keeps the old hashes. The `_prisma` space is shown by neither.

### A new migration with the new release

Contract v3 (`age Int?`), `contract emit` (storage hash `a63a5a62…`):

```
$ prisma migration plan --name add_age    [new]
│  contract:    src/prisma/contract.json
│  migrations:  migrations/app
│  name:        add_age

✔ Planned 1 operation(s)

migrations/app/20261130T0110_add_age
└─ Add column "age" to "user"

from:       a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7
to:         a63a5a620115541c42592ac2013c3ea04b6861d4cdb71560bf8966d858b40bae
app space:  migrations/app/20261130T0110_add_age

ℹ DDL preview

ALTER TABLE "public"."user" ADD COLUMN "age" int4;

→ Review migrations/app/20261130T0110_add_age
→ Apply the migration: prisma db migrate
migrations/app/20261130T0110_add_age
exit 0

$ prisma db migrate    [new]
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa4_s1

✔ Applied 1 migration(s) (1 operation(s)) across 1 contract space(s)

App space
├─ Add column "age" to "user"
└─ marker a63a5a620115541c42592ac2013c3ea04b6861d4cdb71560bf8966d858b40bae

✔ Advanced ref "db" → a63a5a620115541c42592ac2013c3ea04b6861d4cdb71560bf8966d858b40bae
→ Check every space against the database: prisma migration status
app	20261130T0110_add_age	a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7	a63a5a620115541c42592ac2013c3ea04b6861d4cdb71560bf8966d858b40bae	1
exit 0
```

Afterwards: `signatures app|a63a5a62…|8bf60124…`, `_prisma` unchanged; ledger row `4|app|20261130T0110_add_age|6e6e4a81|a79ba158|a63a5a62`; `config` unchanged; `user` has `email, id, name, age`; `db verify` passes. The migrate-only policy let `db migrate` run.

## Scenario 2: a database still behind — Pass; the guide's claim holds

`qa4_s2`, project `p2`: with the release candidate, migration `20261130T0111_initial` planned and applied, contract v2 and `20261130T0111_add_name` planned and not applied (`migration status`: "⚠ 1 pending"). Before: `prisma_contract.marker app|bc4424a6…|3916f444…|{}|{}`, ledger row 1 only, `user` without `name`. Upgrade, script (same output as scenario 1 but for the directory names), `contract emit` (`a79ba158…`), commit.

The read-only commands were run here first (scenario 4). Then, as the guide says:

```
$ prisma db migrate    [new]
The records Prisma keeps for itself in this database were brought up to date.
✘ [MIGRATION.MARKER_MISMATCH] The database is at a contract that is not in the migration graph
  why: The database's marker names bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c, which no migration in migrations/app starts or ends at. A migration it applied was planned again or deleted, or `db update` moved it to a contract no migration ends at.
→ Preview the changes: prisma db update --to a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7 --dry-run
→ Reconcile the database: prisma db update --to a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.MARKER_MISMATCH
exit 2
```

It moved Prisma's tables and changed nothing else: schema `prisma` with four tables; `signatures app|bc4424a6…|3916f444…|{}|2026-11-30 12:11:08.48293+11` (copied as it was) and `_prisma`; no `config` row; ledger row 1 unchanged plus the `_prisma` row; `contract` unchanged; `user` still without `name`; the project's files unchanged.

```
$ prisma migration status    [new]
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa4_s2

○   a79ba15  @contract
│↑  20261130T0111_add_name  02c2d42 → a79ba15  1 ops
○   02c2d42  (db)
│↑  20261130T0111_initial         ∅ → 02c2d42  2 ops
○   ∅

⚠ Database marker bc4424a6f9ff is not in the on-disk migration graph

⚠ [MIGRATION.MARKER_NOT_IN_HISTORY] Database was updated outside the migration system (marker for space "app" does not match any migration)
  why: The marker the database carries names no contract in the on-disk migration graph.
→ Overwrite the marker if the database already matches the contract: prisma db sign
→ Or push the current contract to the database: prisma db update
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.MARKER_NOT_IN_HISTORY
exit 0

$ prisma migration log    [new]
│  database:  postgres://****@localhost:55432/qa4_s2

Applied at                  Migration              Change       Ops
2026-11-30 12:11:08 +11:00  20261130T0111_initial  ∅ → bc4424a  2 ops
2026-11-30T01:11:08.482Z	app	20261130T0111_initial		bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c	2
exit 0
```

Both work and read as the guide describes: the warning names `bc4424a6f9ff`, the log's last application row ends at `bc4424a`, so the directory is `20261130T0111_initial`, which is not the last migration. No Space column, as the guide says for one space.

```
$ prisma db sign --no-advance-ref 20261130T0111_initial    [new]
▸ Connecting to database...
✔ Connecting to database...
▸ Introspecting database schema
✔ Introspecting database schema
▸ Signing database
✔ Signing database
│  contract:  20261130T0111_initial
│  database:  postgres://****@localhost:55432/qa4_s2

✔ app: signed 02c2d42b7048080989886bc4a566686904a8b254149a5161ceec2a884d577432 (was bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c)

✔ Database signed
ℹ Left ref "db" untouched (--no-advance-ref)
app	updated	02c2d42b7048080989886bc4a566686904a8b254149a5161ceec2a884d577432
exit 0

$ prisma db migrate    [new]
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55432/qa4_s2

✔ Applied 1 migration(s) (1 operation(s)) across 1 contract space(s)

App space
├─ Add column "name" to "user"
└─ marker a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7

✔ Advanced ref "db" → a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7
→ Check every space against the database: prisma migration status
app	20261130T0111_add_name	02c2d42b7048080989886bc4a566686904a8b254149a5161ceec2a884d577432	a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7	1
exit 0
```

After: `signatures app|a79ba158…|8bf60124…` (the emitted contract's profile hash, as the guide says the route ends), ledger row 3 `20261130T0111_add_name|02c2d42b → a79ba158`, `user` has `name`. `db verify` passes; `migration status` "✔ Up to date" with `add_name ✓ applied`.

## Scenario 3: a new database — Pass

`qa4_s3`, project `p3`, new release only, contract v2, no migrations:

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
│  database:  postgres://****@localhost:55432/qa4_s3

✔ Applied 1 operation(s) across 1 contract space

App space
├─ Create table "user"
└─ marker a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7

✔ Advanced ref "db" → a79ba1587f41144495c940a3803ba1116079feb707ddb7a09fc852e135cef3f7
→ Confirm the space is up to date: prisma migration status
exit 0
```

Every relation outside the system schemas: `prisma.config`, `config_pkey`, `contract`, `contract_pkey`, `ledger`, `ledger_id_seq`, `ledger_pkey`, `signatures`, `signatures_pkey`, `public.user`, `user_pkey`. `\dn`: `prisma`, `public`; no `prisma_contract`, no `marker`. `signatures`: `_prisma|a09d7307…|be6d4349…` and `app|a79ba158…|8bf60124…`. No `config` row. Ledger: `_prisma` migration, then `app ∅ → a79ba158`. `db verify` passes; `migration status` "✔ No migrations found"; `migration log` one row, `∅ → a79ba15`; neither shows `_prisma`.

## Scenario 4: read-only commands on a database not yet upgraded — Pass

On `qa4_s2` after the upgrade, script and emit, before any command that changes it. Each of `db verify`, `db verify --schema-only`, `db verify --marker-only`, `migration status`, `migration log`, `db migrate --show`, `db init --dry-run` and `db update --dry-run` printed this and exited 2:

```
✘ [CONTRACT.PRISMA_SPACE_BEHIND] The records Prisma keeps for itself in this database are not up to date with the installed release of Prisma
  why: They are in the schema `prisma_contract`, where the release candidates of Prisma 8 kept them. This release keeps them in the schema `prisma`, so it cannot read which contract the database matches until they are brought up to date.
→ Bring the records up to date, in a project that applies migrations: prisma db migrate
→ Bring the records up to date, in a project that changes its database with db update: prisma db update
→ Bring the records up to date, in a project that only signs its database: prisma db sign
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.PRISMA_SPACE_BEHIND
exit 2
```

(`db verify` first prints its connecting and marker steps.) Afterwards `\dn` still shows `prisma_contract`, and the rows of `marker`, `ledger` and `contract` are identical to before. `db sign --dry-run` is not a flag (`CLI.INVALID_ARGUMENTS`); `db sign` has no dry run, and the guide does not claim one.

This also confirms the hash guide's deploy snippet on such a database: `db verify --marker-only --json` reports `CONTRACT.PRISMA_SPACE_BEHIND`, not `CONTRACT.MARKER_MISSING`, so the snippet runs `db sign`, which is right. On an empty database (`qa4_s6`) the same command reported `CONTRACT.MARKER_MISSING`, so the snippet skips `db sign`, and it created no schema.

## Scenario 5: a view over `prisma_contract.marker` — Pass

`qa4_s5`, project `p5`: release candidate applied `20261130T…_initial` (database at its newest contract); then `CREATE VIEW public.marker_view AS SELECT space, core_hash FROM prisma_contract.marker`. Upgrade, script, emit (`02c2d42b…`), then the guide's first command:

```
$ prisma db sign --no-advance-ref    [new]
▸ Connecting to database...
✔ Connecting to database...
✘ [MIGRATION.PRECHECK_FAILED] Table "prisma_contract"."marker" cannot be dropped while view public.marker_view depends on it.
  why: No object outside table "prisma_contract"."marker" may depend on it, because this migration drops it once its rows are moved into "prisma"."signatures" and "prisma"."config", and PostgreSQL does not drop a table another object depends on. Drop each such object, such as a view over the table, then create them again over "prisma"."signatures" once the command has run. In this database, those objects are view public.marker_view.
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
exit 2
```

`--json` carries `blockingObjects: [{"kind":"view","name":"public.marker_view"}]`, `databaseUnchanged: true`, `failingSpace: "_prisma"`. Nothing changed: `\dn` shows `prisma_contract`, and the rows of its three tables are identical to before. After `DROP VIEW public.marker_view`:

```
$ prisma db sign --no-advance-ref    [new]
▸ Connecting to database...
✔ Connecting to database...
The records Prisma keeps for itself in this database were brought up to date.
▸ Introspecting database schema
✔ Introspecting database schema
▸ Signing database
✔ Signing database
│  contract:  src/prisma/contract.json
│  database:  postgres://****@localhost:55432/qa4_s5

✔ app: signed 02c2d42b7048080989886bc4a566686904a8b254149a5161ceec2a884d577432 (was bc4424a6f9ff59e7e105ddc2f34f88ce0b5dd5425a3cfdb6fa61f1ae31f55a1c)

✔ Database signed
ℹ Left ref "db" untouched (--no-advance-ref)
app	updated	02c2d42b7048080989886bc4a566686904a8b254149a5161ceec2a884d577432
exit 0
```

Then `db migrate`: "✔ Already up to date"; `db verify` passes. Schema `prisma`.

## Wording a user may stumble on

None of these is new in this pull request, and none is wrong enough to fail a scenario.

1. After the move, `MIGRATION.CHANGE_POLICY_FORBIDS` still says "why: The marker records change: migrate", though the policy is now in `prisma.config` and there is no marker table.
2. On a database still behind, the first `db migrate` advises `prisma db update --to …`. The hash guide tells the user its advice does not apply ("If you skip signing"), but the route section, where a user meets this error first, does not repeat that. A user who reads only the route could follow the command's advice, which is wrong for a production database.
3. The docs link for `MIGRATION.PRECHECK_FAILED` uses `…/error-reference#MIGRATION.PRECHECK_FAILED`, while every other code uses `…/error-reference/<CODE>`.

## Not covered

- An extension space, for the reason in Setup.
- Scenarios 4 to 12 of `manual-qa.md` other than the view (the application's warning, ownership, both schemas, the release candidate's tool afterwards, a `prisma` schema of the project's own, the reserved namespace). They were covered on 2026-11-29 and this run was asked for the five above.
