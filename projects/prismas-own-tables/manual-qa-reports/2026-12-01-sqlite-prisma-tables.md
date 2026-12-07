# Manual QA run, 2026-12-01: Prisma's own tables on SQLite

Branch `sqlite-prisma-space` at `96279e3769`. Brief: four scenarios, run as a user with the built command-line tool against SQLite files. Spec: `projects/prismas-own-tables/slices/5-other-targets/spec.md`.

Result: all four scenarios pass. One usability defect (the view message does not name the view) and three smaller wording or docs findings.

| Scenario | Result |
| --- | --- |
| 1. A fresh database | Pass |
| 2. A database made by a real release candidate (rc.14 and rc.25) | Pass |
| 3. A project table named `prisma_config` | Pass, with a wording finding |
| 4. A project view named `my_prisma_marker_view` | Pass. A view that does use `_prisma_marker` stops the command, but the message does not say which view |

## Setup

- **Build:** the dist was older than the fix commit (`migration.ts`, `control-adapter.ts`, `reserved-tables.ts` changed after it), so I ran `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock mise exec -- pnpm build` once. Exit 0, 103 of 103 tasks, 94 from cache (`wip/qa-sqlite/build.log`).
- **New release:** `./node_modules/.bin/prisma` through `mise exec --`, in scratch projects under `wip/qa-sqlite/`, each with `node_modules` linked to `examples/prisma-8-demo-sqlite/node_modules` and the config `definePrismaConfig` from `@prisma/cli-engine` around `defineConfig` from `@prisma/orm-sqlite/config`, `db.connection: './qa.db'`.
- **Release candidates, real published packages:** installed with `pnpm install --ignore-workspace` through the lock, each in its own folder:
  - `wip/qa-sqlite/rc14`: `@prisma/orm-sqlite@8.0.0-rc.14` with `prisma@8.0.0-rc.20` (the CLI release that depends on `@prisma/orm-toolchain@8.0.0-rc.14`). Its `_prisma_marker.updated_at` default is `datetime('now')`.
  - `wip/qa-sqlite/rc25`: `@prisma/orm-sqlite@8.0.0-rc.25` with `prisma@8.0.0-rc.36`. Its default is `strftime('%Y-%m-%dT%H:%M:%fZ','now')`.
- **Contracts:** v1 `User { id Int @id @default(autoincrement()), email String @unique }`, v2 adds `name String?`. Migrations `initial` and `add_name` planned with the new release in `wip/qa-sqlite/base`.
- **Transcripts:** `wip/qa-sqlite/<project>.log`, one per project. Helper: `wip/qa-sqlite/lib.sh`.

### Two things about the release candidates that are not this change

- The three releases emit different storage hashes for the same contract source (v1: rc.14 `1e826242…`, rc.25 `7a569809…`, this branch `9dac384c…`). So a migration folder planned by a release candidate does not line up with what this branch emits, and an unchanged rc database run against this branch's migrations gets `MIGRATION.SIGNATURE_NOT_IN_GRAPH` once the upgrade of Prisma's tables has run (shown in `s2d.log`). This is a difference between releases, not part of moving the tables. To test the move with a migration on top, I set the `app` row's `core_hash` and `profile_hash` (and the first ledger row's destination) to this branch's v1 hashes after the release candidate wrote them. Nothing else in the rc tables was edited.
- rc.14's `db migrate` fails on `@default(autoincrement())` with `MIGRATION.RUNNER_FAILED` (a bug in rc.14). The rc.14 project uses `id Int @id` instead.

## Scenario 1: a fresh database — Pass

Project `s1`, contract v1.

```
$ prisma db init
The records Prisma keeps for itself in this database were brought up to date.
…
✔ Applied 1 operation(s) across 1 contract space

App space
├─ Create table User
└─ signed with contract 9dac384c095eba3973b502069d96a2d530c689919b16db78a260c5b21110855f
exit 0
```

Tables in the file: `User`, `prisma_config`, `prisma_ledger`, `prisma_signatures`, `sqlite_sequence`. No `_prisma_marker` or `_prisma_ledger`.

- `prisma_signatures` has the columns `space` (primary key), `core_hash`, `profile_hash`, `invariants`, `signed_at`, and two rows: `_prisma | 9f8c1b9e…` and `app | 9dac384c…`.
- `prisma_config` (`id` with a check that it is 1, `policies`) has no row.
- `prisma_ledger` has no `contract_json_before` or `contract_json_after`. Rows: `_prisma | 20261201T1200_create_prisma_tables | empty → 9f8c1b9e…` and the `app` row from `db init`.

`db verify`: "✔ The database's contract signature and schema match the contract", exit 0. `migration status`: "(no migrations) ✔ No migrations found", exit 0. `migration log`: one row for `app`, no `_prisma` row. A second `db init`: "Database already matches contract", and no "brought up to date" line.

## Scenario 2: a database made by a release candidate — Pass

### rc.25, with a real change policy (project `s2`)

With rc.25: `db migrate` applied `initial`, then I added `"policies": { "change": ["migrate"] }` to `migrations/app/refs/db.json` and ran rc.25's `db migrate --to db --permit-policy-change` ("✔ Policies updated: change: migrate"). By SQL I then added an extension row `qa-ext` (invariants `["qa-ext:seeded"]`) and a ledger row for it. Before the upgrade:

```
_prisma_marker:
app|9dac384c…|5a57a785…|||2026-12-01T05:15:00.941Z||{"policies":{"change":["migrate"],"dataProtection":{"dataLoss":"data-loss-with-consent","accessWidening":"access-widening-with-consent"}}}|[]
qa-ext|1111…|2222…|||2026-12-01T05:15:37.651Z||{}|["qa-ext:seeded"]
_prisma_ledger:
1|2026-12-01T05:14:56.988Z|app|20261201T0514_initial|5b2cdb8e…|empty|9dac384c…
2|2026-12-01T05:15:37.651Z|qa-ext|20261101T0000_ext_init|3333|empty|1111…
```

**Reading commands.** `db verify`, `db verify --schema-only`, `migration status`, `migration log`, `db migrate --show`, `db init --dry-run` and `db update --dry-run` each printed this and exited 2:

```
✘ [CONTRACT.PRISMA_SPACE_BEHIND] The records Prisma keeps for itself in this database are not up to date with the installed release of Prisma
  why: They are in the tables `_prisma_marker` and `_prisma_ledger`, where the release candidates of Prisma 8 kept them. This release keeps them in `prisma_signatures`, `prisma_config` and `prisma_ledger`, so it cannot read which contract the database matches until they are brought up to date.
→ Bring the records up to date, in a project that applies migrations: prisma db migrate
→ Bring the records up to date, in a project that changes its database with db update: prisma db update
→ Bring the records up to date, in a project that only signs its database: prisma db sign
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.PRISMA_SPACE_BEHIND
```

A `.dump` of the file before and after all seven is identical. As a user, the message is true, names the right tables and says what to run.

**`db migrate`** with v2 and both migrations:

```
The records Prisma keeps for itself in this database were brought up to date.
✔ Applied 1 migration(s) (1 operation(s)) across 1 contract space(s)

App space
├─ Add column name on User
└─ signed with contract c7fb380b5012fec9b0c5557338bf0d3f36b84d31cb8bf8484fe33d5afcd700f6
exit 0
```

After:

- Tables: `User`, `prisma_config`, `prisma_ledger`, `prisma_signatures`. The old tables are gone.
- `prisma_signatures`: `app | c7fb380b…` (moved on by `add_name`), `qa-ext | 1111… | 2222… | ["qa-ext:seeded"] | 2026-12-01T05:15:37.651Z` (unchanged), `_prisma | 9f8c1b9e…`.
- `prisma_config`: `1 | {"change":["migrate"],"dataProtection":{"dataLoss":"data-loss-with-consent","accessWidening":"access-widening-with-consent"}}`, exactly as rc.25 stored it.
- `prisma_ledger`: rows 1 and 2 unchanged with the same ids, then `3 | _prisma | 20261201T1200_create_prisma_tables`, then `4 | app | 20261201T0515_add_name | 9dac384c… → c7fb380b…`. So the second migration was applied on top of the first, not planned from an empty database. `User` has the column `name`.

**The moved policy is obeyed.** With a v3 contract (adds `bio`):

```
$ prisma db update
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db update may not move it.
→ Author a migration with `prisma migration plan --from c7fb380b…`, run `node <migration directory>/migration.ts` for the directory it writes, and apply it with `prisma db migrate`.
exit 2
```

`db sign` is refused the same way. Nothing in the file changed.

**A second `db migrate`:** "✔ Already up to date", no "brought up to date" line, and the `.dump` is identical before and after. `migration status` then shows both migrations, the second applied. `migration log` lists `app`, `qa-ext` and `app`, and no `_prisma` row. `db verify` exits 4 on the `qa-ext` row ("delete the orphan contract signature row for \"qa-ext\""), which is right: that extension is not in the config.

### Following the other two pieces of advice

- **`db update` on the rc.25 database with its migrate-only policy** (`s2c`): "The records Prisma keeps for itself in this database were brought up to date." then `MIGRATION.CHANGE_POLICY_FORBIDS`. The tables were moved and `prisma_config` holds the policy. The user learns both things, as on PostgreSQL.
- **`db sign` on an unedited rc.14 database** (`s2e`, no policy): the tables were brought up to date and the database signed ("✔ app: signed f55d76a9… (was 2f0a09f9…)"). `prisma_config` has no row, so the defaults apply. `db verify` then passes.

### rc.14, the older `updated_at` default (project `s2b`)

rc.14's `_prisma_marker` has `"updated_at" TEXT NOT NULL DEFAULT (datetime('now'))` and its row has `updated_at = 2026-12-01 05:15:14`. rc.14 has no policies, so I wrote the same `meta.policies` into the `app` row by SQL (as if a later release candidate had set them) and added the `qa-ext` rows. Same results as rc.25: the four reading commands report `CONTRACT.PRISMA_SPACE_BEHIND` and change nothing; `db migrate` moves everything and applies `add_name` from the first migration; `prisma_config` holds the policy; a second `db migrate` changes nothing; `db update` is refused by the policy. The rc.14 time `2026-12-01 05:16:27` became `2026-12-01T05:16:27.000Z` in `signed_at`.

## Scenario 3: a project table named `prisma_config` — Pass, with a wording finding

Project `s3`, a fresh file with `CREATE TABLE prisma_config (key TEXT PRIMARY KEY, value TEXT)` and one row.

```
$ prisma db init
✘ [MIGRATION.PRECHECK_FAILED] The records Prisma keeps for itself in this database could not be brought up to date
  why: Table "prisma_config" must have no columns but Prisma's, "id", "policies", while table "prisma_signatures" does not hold Prisma's contract signatures, because this release keeps its own records in "prisma_config" and never mixes them with a project's own. A table "prisma_config" with other columns is the project's own. Rename it with ALTER TABLE "prisma_config" RENAME TO <other table>, change the contract and every other place that names it to the new name, then run the command again.
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
exit 2
```

The file's `.dump` is identical before and after: nothing changed. Following the advice (`ALTER TABLE "prisma_config" RENAME TO app_config`) and running `db init` again succeeded, created Prisma's tables, and left `app_config` with its row.

As a user: the message is true, names the table and says what to do, and doing it works. Two stumbles:

- "while table \"prisma_signatures\" does not hold Prisma's contract signatures" reads as a puzzle on a fresh database with no `prisma_signatures` at all. It describes the condition of the check, not anything the user can see. The sentence would read better without that clause.
- The next action says "Follow the upgrade instructions" on a database that was never upgraded. The user was not upgrading anything.

Also checked: a contract that maps a model to `prisma_config` (`s3b`) is refused at planning with `MIGRATION.PLANNING_FAILED` "Table \"prisma_config\" of this contract takes a name reserved for Prisma's own tables.", with advice to map the model to another name. Clear.

## Scenario 4: a project view named `my_prisma_marker_view` — Pass

- **Fresh database** (`s4`): `CREATE VIEW my_prisma_marker_view AS SELECT 1 AS x, 'my_prisma_marker' AS label`, then `db init`: applied, exit 0, view still there. `db verify` passes.
- **A release candidate's database** (`s4b`, rc.25, where `_prisma_marker` exists): `CREATE VIEW my_prisma_marker_view AS SELECT id, email FROM User`, then `db migrate`: tables moved, `add_name` applied, exit 0, view still there.
- **Control: a view that does use the old table** (`s4c`, rc.25): `CREATE VIEW marker_view AS SELECT space, core_hash FROM _prisma_marker`, then `db migrate`:

```
✘ [MIGRATION.PRECHECK_FAILED] The records Prisma keeps for itself in this database could not be brought up to date
  why: No view or trigger may name table "_prisma_marker", which the release candidates of Prisma 8 created, because Prisma drops it once its rows are moved into its own tables, and SQLite would drop a trigger on it with it and leave a view over it broken. Drop each such view or trigger, then create it again over Prisma's own tables once the command has run.
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
exit 2
```

Nothing changed (`.dump` identical). After `DROP VIEW marker_view`, the next `db migrate` succeeded.

## Findings

1. **Defect (usability): the view and trigger message does not name the view or trigger.** "Drop each such view or trigger" leaves the user to search `sqlite_master` themselves. On PostgreSQL the same stop names each object (`view public.marker_view`) and lists them in `blockingObjects`, and the PostgreSQL script counts naming the view as part of passing. The SQLite check is one SQL precheck that returns true or false, so it cannot name the object as written.
2. **Wording: the `prisma_config` message** has the clause "while table \"prisma_signatures\" does not hold Prisma's contract signatures", which does not make sense to a user on a fresh database (scenario 3).
3. **Wording: "Follow the upgrade instructions"** is the next action on both stops above, including on a fresh database that was never upgraded.
4. **Docs: `docs/reference/error-reference.md`** does not describe SQLite in two places. Under `CONTRACT.PRISMA_SPACE_BEHIND`, `releaseCandidateSchema` is described only for PostgreSQL (`prisma_contract`), though SQLite reports the same `situation` for `_prisma_marker` and `_prisma_ledger`. Under `MIGRATION.PRECHECK_FAILED`, only PostgreSQL's first migration of Prisma's tables is described, not SQLite's checks (a project's table of one of the names, a release candidate's table with extra columns, a view or trigger over the old tables).

Not about this change: the same contract emits a different storage hash in rc.14, rc.25 and this branch, so a release candidate's migration folder does not match this branch's (see Setup). `migration log` also prints its tab-separated rows on both output streams, so with `2>&1` they appear twice.
