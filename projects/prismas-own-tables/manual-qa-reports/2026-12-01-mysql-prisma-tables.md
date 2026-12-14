# Manual QA run, 2026-12-01: Prisma's own tables on MySQL and MariaDB

Branch `mysql-prisma-space` at `e73ff38d86`. Brief: four scenarios, run as a user with the built command-line tool against MySQL 8.4 and MariaDB 10.11, with the upgrade scenario on both. Spec: `projects/prismas-own-tables/slices/5-other-targets/spec.md`. Model: the SQLite report of the same day.

Result: all four scenarios pass on both databases. No defect found. Three wording findings, one of them new to MySQL (the message for a move that stopped part way names a table that is already gone).

| Scenario | Result |
| --- | --- |
| 1. A fresh database (`db init`, and `db migrate` with two migrations) | Pass |
| 2. A database made by real release candidates: MySQL rc.21 and rc.25, MariaDB rc.24 and rc.25, and a MySQL move that stopped part way | Pass, with a wording finding |
| 3. A project table named `prisma_config`, and a project constraint named `prisma_config_single_row` | Pass |
| 4. A view over `_prisma_marker` on a release candidate's database (MySQL and MariaDB) | Pass, with a usability finding |

## Setup

- **Build:** the dist of `@prisma/orm-toolchain` was older than the last source change, so I ran `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock mise exec -- pnpm build` once. Exit 0, 103 of 103 tasks, 91 from cache (`wip/qa-mysql/build.log`).
- **New release:** `./node_modules/.bin/prisma` through `mise exec --`, in scratch projects under `wip/qa-mysql/`, each with `node_modules` linked to `examples/prisma-8-demo-mysql/node_modules` (or `prisma-8-demo-mariadb` for MariaDB). Config: `definePrismaConfig` from `@prisma/cli-engine` around `defineConfig` from `@prisma/orm-mysql/config` (or `@prisma/orm-mariadb/config`), with the connection set to a fresh database per scenario.
- **Release candidates, real published packages,** installed with `pnpm install --ignore-workspace` through the lock:
  - `wip/qa-mysql/rc21`: `@prisma/orm-mysql@8.0.0-rc.21` (its first release; there is no rc.20) with `prisma@8.0.0-rc.29`, the CLI release that depends on `@prisma/orm-toolchain@8.0.0-rc.21`. It has no change policies.
  - `wip/qa-mysql/rc25`: `@prisma/orm-mysql@8.0.0-rc.25` with `prisma@8.0.0-rc.36`.
  - `wip/qa-mysql/mrc24`: `@prisma/orm-mariadb@8.0.0-rc.24` (its first release) with `prisma@8.0.0-rc.34`. No change policies.
  - `wip/qa-mysql/mrc25`: `@prisma/orm-mariadb@8.0.0-rc.25` with `prisma@8.0.0-rc.36`.
  - All four create the same `_prisma_marker` and `_prisma_ledger` (MariaDB shows its own defaults, `current_timestamp(3)` and `'{}'`).
- **Contracts:** v1 `User { id Int @id @default(autoincrement()), email String @unique }`, v2 adds `name String?`, v3 adds `bio String?`. Migrations `initial` and `add_name` planned with the new release in `wip/qa-mysql/base` (MySQL) and `wip/qa-mysql/basem` (MariaDB).
- **Transcripts:** `wip/qa-mysql/<project>.log`, one per project. Helpers: `wip/qa-mysql/lib.sh` and `wip/qa-mysql/upgrade-flow.sh`. The host's MySQL 9.6 client cannot log in to MariaDB, so SQL on MariaDB went through the container's `mariadb` client.

### The storage-hash difference, handled as on SQLite

The release candidates emit different hashes for the same contract source. v1 on MySQL: rc.21 and rc.25 `926a29c4…` with profile `5212eb1a…`, this branch `65d1cc85…` with profile `cb30990c…`. v1 on MariaDB: rc.24 and rc.25 `9bf6c0ee…` with profile `c3165876…`, this branch `65d1cc85…` with profile `24cb4428…`. So a migration folder planned by a release candidate does not line up with what this branch emits. This is a difference between releases, not part of moving the tables. As on SQLite, after the release candidate wrote its rows I set the `app` row's `core_hash` and `profile_hash`, and the destination of the app's first ledger row, to this branch's v1 hashes, and replaced the migration folder with the one planned by this branch. Nothing else in the release candidate's tables was edited. One side effect: `migration status` afterwards shows `initial` without "applied", because the ledger row carries the hash of the migration the release candidate planned.

## Scenario 1: a fresh database — Pass

Project `s1`, contract v1:

```
$ prisma db init
The records Prisma keeps for itself in this database were brought up to date.
…
✔ Applied 1 operation(s) across 1 contract space

App space
├─ Create table User
└─ signed with contract 65d1cc859fb821a7412fc3d7cce1c2cd0b8013ad560e00fddc00ea8970383288
exit 0
```

Tables: `User`, `prisma_config`, `prisma_ledger`, `prisma_signatures`. No `_prisma_marker` or `_prisma_ledger`.

- `prisma_signatures`: `space varchar(191)` primary key, `core_hash`, `profile_hash`, `invariants text DEFAULT '[]'`, `signed_at datetime(3) DEFAULT now(3)`. Rows `_prisma | c9b8c352…` and `app | 65d1cc85…`.
- `prisma_config`: `id int DEFAULT 1` primary key with check `prisma_config_single_row (id = 1)`, `policies text DEFAULT '{}'`. No row.
- `prisma_ledger`: as before, without `contract_json_before` or `contract_json_after`, `operations` is `json`. Rows `_prisma | 20261201T1800_create_prisma_tables` and the app's `db init` row.

`db verify`: "✔ The database's contract signature and schema match the contract", exit 0. `migration status`: "(no migrations) ✔ No migrations found", exit 0. `migration log`: one `app` row, no `_prisma` row. A second `db init`: "Database already matches contract", no "brought up to date" line.

Project `s1b`, contract v2 with both migrations, `db migrate` on a fresh database: "brought up to date", then "✔ Applied 2 migration(s)", exit 0. The ledger holds `_prisma`, `initial` and `add_name`. `db verify` passes, `migration status` shows both applied and "✔ Up to date", `migration log` shows both. A second `db migrate`: "✔ Already up to date".

## Scenario 2: a database made by a release candidate — Pass

### MySQL rc.25, with a real change policy (project `s2`)

With rc.25: `db migrate` applied `initial`. I added `"policies": { "change": ["migrate"] }` to `migrations/app/refs/db.json` and ran rc.25's `db migrate --to db --permit-policy-change` ("✔ Policies updated: change: migrate"). By SQL I added an extension row `qa-ext` (invariants `["qa-ext:seeded"]`) and a ledger row for it. Before the upgrade:

```
_prisma_marker:
app     65d1cc85…  cb30990c…  NULL NULL 2026-12-01 09:23:46.649 NULL {"policies":{"change":["migrate"],"dataProtection":{"dataLoss":"data-loss-with-consent","accessWidening":"access-widening-with-consent"}}} []
qa-ext  1111…      2222…      NULL NULL 2026-12-01 09:23:53.670 NULL {} ["qa-ext:seeded"]
_prisma_ledger:
1  2026-12-01 09:23:42.731  app     20261201T0923_initial   empty → 65d1cc85
2  2026-12-01 09:23:53.670  qa-ext  20261101T0000_ext_init  empty → 11111111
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

A dump of every table, its definition and its rows was identical before and after all seven. As a user, the message is true, names the right tables and says what to run.

**The client's check on first use** (project `s2d`, a small script with `@prisma/orm-mysql/runtime`): the client logs a warning with code `CONTRACT.PRISMA_SPACE_BEHIND` and the message "…Run the command the project already uses to change its database: `prisma db migrate` …, `prisma db update` …, or `prisma db sign` …", then runs the query. That is how the client reports every signature problem today, on every target.

**`db migrate`** with v2 and both migrations:

```
The records Prisma keeps for itself in this database were brought up to date.
✔ Applied 1 migration(s) (1 operation(s)) across 1 contract space(s)

App space
├─ Add column name on User
└─ signed with contract 92b4f8bbffd06d9eb524b755660cca72326e2d6aef80ec39831259b18b59535b
exit 0
```

After:

- Tables: `User`, `prisma_config`, `prisma_ledger`, `prisma_signatures`. The old tables are gone.
- `prisma_signatures`: `app | 92b4f8bb…` (moved on by `add_name`), `qa-ext | 1111… | 2222… | ["qa-ext:seeded"] | 2026-12-01 09:23:53.670` (unchanged, with its old time), `_prisma | c9b8c352…`.
- `prisma_config`: `1 | {"change": ["migrate"], "dataProtection": {"dataLoss": "data-loss-with-consent", "accessWidening": "access-widening-with-consent"}}`. The same policies; MySQL's JSON functions re-spaced the text, and the framework reads it, as the next step shows.
- `prisma_ledger`: rows 1 and 2 unchanged with the same ids and times, then `3 | _prisma | 20261201T1800_create_prisma_tables`, then `4 | app | 20261201T0923_add_name | 65d1cc85 → 92b4f8bb`. So `add_name` was applied on top of `initial`, not planned from an empty database. `User` has the column `name`.

**A second `db migrate`:** "✔ Already up to date", no "brought up to date" line, and the dump is identical. `migration log` then lists `app`, `qa-ext`, `app` and no `_prisma` row. `db verify` exits 4 on the `qa-ext` row ("delete the orphan contract signature row for \"qa-ext\""), which is right: that extension is not in the config.

**The moved policy is obeyed.** With v3 (adds `bio`):

```
$ prisma db update
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db update may not move it.
→ Author a migration with `prisma migration plan --from 92b4f8bb…`, run `node <migration directory>/migration.ts` for the directory it writes, and apply it with `prisma db migrate`.
exit 2
```

`db sign` is refused the same way ("so db sign may not sign it"). The dump did not change.

### MySQL rc.21, the first release (project `s2b`)

rc.21 has no change policies (`--permit-policy-change` is not a flag there), so I wrote the same `meta.policies` into the `app` row by SQL, as if a later release candidate had set them. Same results as rc.25: the seven reading commands report `CONTRACT.PRISMA_SPACE_BEHIND` and change nothing; `db migrate` moves every row, puts the policies in `prisma_config`, drops both old tables and applies `add_name` on top of `initial`; a second `db migrate` changes nothing; `db update` and `db sign` are refused by the policy.

### A MySQL move that stopped part way (project `s2c`)

MySQL commits each statement as it runs, so a stopped first migration leaves part of its work. On an rc.25 database with a migrate-only policy, I ran the first migration's own statements by hand up to and including `DROP TABLE _prisma_ledger` (create the three tables, copy the ledger, drop the old ledger), so `_prisma_marker` was left beside the new tables and `prisma_signatures` and `prisma_config` were empty. Then with this branch:

- `db verify`, `migration status` and `migration log` each report `CONTRACT.PRISMA_SPACE_BEHIND` (exit 2) and change nothing. None reads the half-moved tables as done.
- `db migrate` finishes the move ("brought up to date"), applies `add_name`, and leaves `prisma_signatures` with `_prisma` and `app`, `prisma_config` with `{"change": ["migrate"]}`, the ledger rows in order, and no old tables. `db verify` then passes.

The `why` of that message still says the records "are in the tables `_prisma_marker` and `_prisma_ledger`", though `_prisma_ledger` is gone and the ledger is already in `prisma_ledger` (finding 1).

### MariaDB rc.25, with a real change policy (project `m2`)

The same steps as MySQL rc.25, with `@prisma/orm-mariadb`. rc.25's own `db migrate --to db --permit-policy-change` set the policy. With this branch: the seven reading commands report `CONTRACT.PRISMA_SPACE_BEHIND` and change nothing; `db migrate` printed "brought up to date" and "✔ Applied 1 migration(s)", exit 0. After:

```
prisma_signatures:
app      92b4f8bb  24cb4428  []                 2026-12-01 09:30:02.746
qa-ext   11111111  22222222  ["qa-ext:seeded"]  2026-12-01 09:29:57.332
_prisma  c9b8c352  cb30990c  []                 2026-12-01 09:30:02.722
prisma_config:
1  {"change": ["migrate"], "dataProtection": {"dataLoss": "data-loss-with-consent", "accessWidening": "access-widening-with-consent"}}
prisma_ledger:
1  app      20261201T0929_initial               empty → 65d1cc85
2  qa-ext   20261101T0000_ext_init              empty → 11111111
3  _prisma  20261201T1800_create_prisma_tables  empty → c9b8c352
4  app      20261201T0929_add_name              65d1cc85 → 92b4f8bb
```

No old tables. A second `db migrate`: "✔ Already up to date", dump identical. `db update` and `db sign` refused with `MIGRATION.CHANGE_POLICY_FORBIDS`, nothing changed.

### MariaDB rc.24, the first release (project `m2b`)

No policies in that release, and I left it without them. Reading commands report `CONTRACT.PRISMA_SPACE_BEHIND` and change nothing; `db migrate` moves everything and applies `add_name`; `prisma_config` has no row, so the defaults apply; a second run changes nothing.

Not this change: the MySQL facade `@prisma/orm-mysql@8.0.0-rc.25` pointed at MariaDB fails on its own first `db migrate` with "Unknown column 'EXPRESSION' in 'SELECT'", because MariaDB has no `STATISTICS.EXPRESSION`. MariaDB has its own facade from rc.24, which is what the runs above use.

## Scenario 3: a project table named `prisma_config` — Pass

Project `s3`, a fresh MySQL database with `CREATE TABLE prisma_config (key varchar(100) PRIMARY KEY, value text)` and one row:

```
$ prisma db init
✘ [MIGRATION.PRECHECK_FAILED] Table "prisma_config" has columns `key` and `value`, which Prisma did not create and does not keep.
  why: Table "prisma_config" must have no columns but Prisma's, `id`, `policies`, because Prisma keeps its own records in a table of this name and never mixes them with a project's own, so a table "prisma_config" with other columns is the project's own. Rename it with RENAME TABLE `prisma_config` TO <other table>, change the contract and every other place that names it to the new name, then run the command again. In this database, those objects are table column `prisma_config`.`key` and table column `prisma_config`.`value`.
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
exit 2
```

The dump was identical before and after. Following the advice, `RENAME TABLE prisma_config TO app_config`, then `db init` succeeded, created Prisma's tables and left `app_config` with its row. `db verify` passed. As a user: true, names the table and its columns, says what to do, and doing it works. The SQLite report's puzzling clause about `prisma_signatures` is gone here.

Also checked on MySQL (project `s3b`): a project table `settings` with a check constraint named `prisma_config_single_row`. `db init` stops with "Table \"prisma_config\" cannot be created while table `settings` has a constraint named `prisma_config_single_row`.", says to drop and re-add the constraint under another name, and changes nothing. Doing that, the next `db init` succeeded.

## Scenario 4: a view over `_prisma_marker` — Pass, with a usability finding

Project `s4`, an rc.25 MySQL database with `CREATE VIEW marker_view AS SELECT space, core_hash FROM _prisma_marker` and an unrelated `CREATE VIEW my_prisma_marker_view AS SELECT id, email FROM User`. Then with this branch:

```
$ prisma db migrate
✘ [MIGRATION.PRECHECK_FAILED] Table "_prisma_marker" cannot be dropped while view `marker_view` depends on it.
  why: No view, trigger, routine or scheduled event may name table "_prisma_marker", which the release candidates of Prisma 8 created, and no trigger may be on it or foreign key reference it, because Prisma drops it once its rows are moved into its own tables, and MySQL would drop a trigger on it with it, leave a view, routine or event that names it pointing at nothing, and refuse to drop a table a foreign key references. Drop each such view, trigger, routine or event, then create it again over Prisma's own tables once the command has run; drop each such foreign key with ALTER TABLE <table> DROP FOREIGN KEY <name>. In this database, those objects are view `marker_view`.
→ Follow the upgrade instructions: https://github.com/prisma/orm/tree/main/skills/prisma-8/upgrading/app
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
exit 2
```

Nothing changed (dump identical). After `DROP VIEW marker_view`, the next `db migrate` moved everything and applied `add_name`, exit 0. `my_prisma_marker_view` was left alone and still works. Unlike SQLite, the message names the view.

The same on MariaDB rc.25 (project `m4`): the same stop naming `marker_view`; after dropping it the run succeeded.

With a view on `_prisma_marker` and a trigger on `_prisma_ledger` (projects `t4mysql` and `t4maria`), on both databases the first run names only the view. After dropping it, the next run stops again and names the trigger ("Table \"_prisma_ledger\" cannot be dropped while trigger `ledger_touch` depends on it."). After dropping that too, the run succeeds (finding 2).

## Findings

1. **Wording: the message for a move that stopped part way names a table that is gone.** `CONTRACT.PRISMA_SPACE_BEHIND` always says the records "are in the tables `_prisma_marker` and `_prisma_ledger`". After a MySQL run that stopped after dropping `_prisma_ledger`, that is no longer true: the ledger is already in `prisma_ledger`. The advice is right and following it works. The text comes from `errorPrismaTablesFromEarlierRelease` in `packages/2-sql-family/9-family/src/core/migrations/prisma-tables.ts`, which has no way to say "partly moved".
2. **Usability: objects that block the move are named one old table at a time.** A view on `_prisma_marker` and a trigger on `_prisma_ledger` take two failed runs to find. The message says "Drop each such view, trigger, routine or event", so a user may expect the list to be complete. Seen on MySQL and MariaDB.
3. **Wording: "Follow the upgrade instructions"** is the next action on the `prisma_config` and constraint stops, including on a fresh database that was never upgraded. The same as finding 3 of the SQLite report.

Smaller: the constraint message tells a MySQL user that "MariaDB keeps them per table, so it passes there", which does not help them. `MIGRATION.PRECHECK_FAILED` links to `error-reference#MIGRATION.PRECHECK_FAILED` while other codes link to `error-reference/<code>`; the SQLite report shows the same.

Not about this change: the storage hashes differ between the release candidates and this branch (see Setup), and `migration log` prints its tab-separated rows on both output streams, so with `2>&1` they appear twice.

## Follow-up on c42c8db3f4

The branch moved on to `c42c8db3f4`, which includes `f12e9ab1e0`. I rebuilt once under the lock (exit 0, 103 of 103 tasks, 91 from cache, `wip/qa-mysql/build-2.log`) and ran four more checks on MySQL and MariaDB, with the same setup and the same hash alignment as above. Result: all four pass. Findings 1 and 2 above are fixed.

| Check | MySQL | MariaDB |
| --- | --- | --- |
| 1. A move stopped part way, at two points | Pass | Pass |
| 2. A release candidate runs again on an upgraded database | Pass | Pass |
| 3. A view on `_prisma_marker` and a trigger on `_prisma_ledger` together | Pass | Pass |
| 4. A project foreign key named `prisma_config_single_row` | Pass | Not run (MariaDB keeps constraint names per table) |

**1. A move stopped part way** (projects `f1a`, `f1b`, `f1mcopy`, `f1mdrop`). On an rc.25 database with a migrate-only policy, I ran the first migration's own statements by hand: once up to the copy of the ledger (`wip/qa-mysql/stop-after-copy.sql`), once up to and including `DROP TABLE _prisma_ledger` (`stop-after-drop.sql`). No `_prisma` row is written at either point. `db verify`, `migration status` and `migration log` each exit 2 with `CONTRACT.PRISMA_SPACE_BEHIND` and change nothing. After the copy, both old tables are still there:

```
  why: They were being moved from the tables `_prisma_marker` and `_prisma_ledger`, where the release candidates of Prisma 8 kept them, into `prisma_signatures`, `prisma_config` and `prisma_ledger`, and the move stopped part way, so this release cannot read which contract the database matches until it has finished.
```

After the drop, only `_prisma_marker` is left, and the message names only it: "They were being moved from the table `_prisma_marker`, …". The same text on MariaDB. In all four, `db migrate` then printed "brought up to date" and applied `add_name`. Afterwards no old table is left, `prisma_signatures` holds `_prisma` and `app`, `prisma_config` holds `{"change": ["migrate"]}`, the ledger rows keep their order, and `db verify` passes.

**2. A release candidate runs again on an upgraded database** (`f1a` with `f2rc`, `f1mcopy` with `f2mrc`). From a separate folder with the release candidate's packages and its own contract, I ran its `db sign` on the upgraded database. It signed ("(no marker before)") and created `_prisma_marker` with an `app` row. It did not create `_prisma_ledger`. Its `db update` wanted to drop `prisma_config` as a table no model stores, and stopped to ask for consent, which I did not give. So I created `_prisma_ledger` with the release candidate's own definition and one row by SQL. With both old tables beside the new ones, this branch's `db verify` passed, `migration status` said "✔ Up to date" and `migration log` listed the history, all exit 0, and nothing changed. `db migrate` said "✔ Already up to date". A new migration (`add_bio` on MariaDB; `add_bio` and `add_tag` on MySQL) was planned and applied normally, and `db verify` passed afterwards. The old tables are left as they are, with the release candidate's rows.

**3. A view and a trigger together** (`f3mysql`, `f3maria`). One run names both, on both databases, and changes nothing:

```
✘ [MIGRATION.PRECHECK_FAILED] Table "_prisma_marker" cannot be dropped while view `marker_view` depends on it, and table "_prisma_ledger" cannot be dropped while trigger `ledger_touch` depends on it.
  … In this database, those objects are view `marker_view` and trigger `ledger_touch`.
```

After dropping both, the next run brought the tables up to date. A small wording point: the `why` still begins "No view, trigger, routine or scheduled event may name table \"_prisma_marker\"", naming only the first table, though the summary and the list cover both.

**4. A foreign key named `prisma_config_single_row` on MySQL** (`f4`). On an rc.25 database with `pets.owner_id` referencing `owners.id` under that constraint name, `db migrate` brought the tables up to date and applied `add_name`, exit 0. The database then has both the project's foreign key and Prisma's check constraint under that name. `db verify` passes.
