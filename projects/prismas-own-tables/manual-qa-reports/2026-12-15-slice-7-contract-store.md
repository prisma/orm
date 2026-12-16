# Manual QA run, 2026-12-15: storing contracts in the database is a capability with a setting (slice 7)

Branch `cervantes-60/slice-7-contract-store` at `d1856f5504`. Script: `projects/prismas-own-tables/manual-qa.md`, last section, scenarios 1 to 8. Spec: `projects/prismas-own-tables/slices/7-contract-store/spec.md`.

Result: all eight scenarios pass. There are wording findings in the two new errors, in the warning, and one gap: when a snapshot is missing under `true`, the refusal does not say which file to restore.

| Scenario | Result |
| --- | --- |
| 1. The default on PostgreSQL | Pass |
| 2. Turned off on PostgreSQL | Pass |
| 3. Required on PostgreSQL | Pass, with wording findings. The missing-snapshot refusal does not name the snapshot's path |
| 4. The default on PostgreSQL with an unreadable snapshot | Pass, with a wording finding |
| 5. Required on SQLite | Pass, with a wording finding |
| 6. The default and `false` on SQLite | Pass |
| 7. A wrong value | Pass |
| 8. The upgrade instructions | Pass, with two small findings |

## Setup

- **Build:** not run, as briefed. The build was already current.
- **CLI:** `./node_modules/.bin/prisma`, run through `mise exec --`, in scratch projects under `wip/qa/s7/`. PostgreSQL projects link `node_modules` to `examples/prisma-8-demo/node_modules`. SQLite projects link to `examples/prisma-8-demo-sqlite/node_modules`. Config: `definePrismaConfig` from `@prisma/cli-engine` around `defineConfig` from `@prisma/orm-postgres/config` (or `@prisma/orm-sqlite/config`), with a PSL contract at `src/prisma/contract.prisma`.
- **PostgreSQL project** `wip/qa/s7/base`: v1 is `User { id Int @id @default(autoincrement()), email String @unique }` (`89b425ae…`). v2 adds `name String?` (`20f81b5c…`). Migrations: `20261215T0951_initial` (∅ → `89b425ae`) and `20261215T0951_add_name` (`89b425ae` → `20f81b5c`). The second plan needed `--from 89b425ae…` because no `db` ref existed yet.
- **SQLite project** `wip/qa/s7/sqbase`: the same model. v1 is `9dac384c…` and v2 is `c7fb380b…`. Migrations: `20261215T0952_initial` and `20261215T0952_add_name`.
- **Database server:** a new cluster, Homebrew PostgreSQL 15.16, created with `initdb -D wip/qa/pgdata -U postgres -A trust`. I started it with `pg_ctl -D wip/qa/pgdata -l wip/qa/s7/pg.log -o "-p 55437 -c unix_socket_directories=''" start`. It uses TCP only, because the worktree path is too long for a Unix socket. I stopped it at the end with `pg_ctl -D wip/qa/pgdata stop`, and `status` then said "no server running". Each scenario used a new database, `qa7_*`, and a fresh copy of the project, `wip/qa/s7/<scenario>`.
- **Transcripts:** `wip/qa/s7/s1.log` to `s7.log`, with sub-runs `s1b`, `s2a` to `s2c`, `s3a` to `s3d`, `s5a`, `s5b` and `s6.log`. The helper is `wip/qa/s7/lib.sh`.
- **Unreadable snapshot:** `printf '{ nope' > migrations/snapshots/<v1 hash>/contract.json`. That is the snapshot where `…_initial` ends.

## Scenario 1: the default on PostgreSQL — Pass

The config has no `storeContracts`.

**1a. `db init`, then `db migrate`** (database `qa7_s1`). `db init` creates the schema from the current contract, so `db migrate` then has nothing to apply:

```
$ prisma db init
The records Prisma keeps for itself in this database were brought up to date.
…
✔ Applied 2 operation(s) across 1 contract space

App space
├─ Create table "User"
├─ Add unique constraint on "User" (email)
└─ signed with contract 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509

✔ Advanced ref "db" → 20f81b5c…
→ Confirm the space is up to date: prisma migration status
exit 0
$ prisma db migrate
✔ Already up to date
…
exit 0
```

```
SQL> select core_hash, length(contract_json::text) from prisma.contract
20f81b5c…|1836
SQL> select space, migration_name, origin_core_hash, destination_core_hash from prisma.ledger order by id
_prisma|20261126T1200_create_prisma_tables|empty|a09d7307…
app|||20f81b5c…
```

**1b. `db migrate` with both migrations, on a new database** (`qa7_s1b`):

```
$ prisma db migrate
The records Prisma keeps for itself in this database were brought up to date.
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55437/qa7_s1b

✔ Applied 2 migration(s) (4 operation(s)) across 1 contract space(s)

App space
├─ Create schema "public"
├─ Create table "User"
├─ Add unique constraint on "User" (email)
├─ Add column "name" to "User"
└─ signed with contract 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509

✔ Advanced ref "db" → 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
→ Check every space against the database: prisma migration status
app	20261215T0951_initial		89b425ae…	3
app	20261215T0951_add_name	89b425ae…	20f81b5c…	1
exit 0
```

```
SQL> select core_hash, length(contract_json::text) from prisma.contract order by created_at
89b425ae…|1811
20f81b5c…|1994
SQL> select space, migration_name, origin_core_hash, destination_core_hash from prisma.ledger order by id
_prisma|20261126T1200_create_prisma_tables|empty|a09d7307…
app|20261215T0951_initial|empty|89b425ae…
app|20261215T0951_add_name|89b425ae…|20f81b5c…
```

`prisma.contract` has one row for each contract the project's migrations reached. It has no row for the Prisma contract space's contract `a09d7307…`, which is in the ledger's `_prisma` row. The output has the same form as in the slice 4 run (`2026-12-01-slice-4-opus-runner.md`). `migration status` shows both migrations as applied.

## Scenario 2: turned off on PostgreSQL — Pass

The config has `db: { connection: …, storeContracts: false }`.

- **2a, `db init` then `db migrate`** (`qa7_s2`): the output is the same as in 1a. `select count(*) from prisma.contract` gives `0`. The ledger has the `_prisma` row and the `app` row from `db init`.
- **2b, `db migrate` on a new database** (`qa7_s2b`): "✔ Applied 2 migration(s) (4 operation(s)) across 1 contract space(s)", exit 0. The ledger has `_prisma|20261126T1200_create_prisma_tables`, `app|20261215T0951_initial` and `app|20261215T0951_add_name`. `prisma.contract` has 0 rows.
- **2c, the `…_initial` snapshot made unreadable, on a new database** (`qa7_s2c`): `db migrate` applied both migrations with exit 0, and its output is the same as in 2b. It gave no warning about an unrecorded contract. `prisma.contract` has 0 rows, and the ledger has all three rows.

## Scenario 3: required on PostgreSQL — Pass, with wording findings

The config has `db: { connection: …, storeContracts: true }`.

**3a. A new database** (`qa7_s3`): `db migrate` applied both migrations, exit 0, with the same output as 1b. `prisma.contract` has `89b425ae…` and `20f81b5c…`. The ledger has the `_prisma` row and both `app` rows.

I also ran `db init` with `true` on a new database (`qa7_s3d`). It exit 0, and `prisma.contract` has `20f81b5c…`.

**3b. The `…_initial` snapshot made unreadable** (`qa7_s3b`):

```
$ prisma db migrate
The records Prisma keeps for itself in this database were brought up to date.
✘ [MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE] A migration's contract cannot be stored
  why: The project asks for each migration's contract to be stored in the database (`db.storeContracts: true` in prisma.config.ts), and the migration "20261215T0951_initial" cannot be stored, because its contract snapshot at "/Users/…/wip/qa/s7/s3b/migrations/snapshots/89b425ae1a2919ae7c5592b57b061126dc6da9f58239ba66b7dfd98c8da67ea9/contract.json" cannot be read: Failed to parse "/Users/…/wip/qa/s7/s3b/migrations/snapshots/89b425ae1a2919ae7c5592b57b061126dc6da9f58239ba66b7dfd98c8da67ea9/contract.json": Expected property name or '}' in JSON at position 2 (line 1 column 3). None of the project's migrations was applied.
→ Restore the snapshot from version control. Or set `db.storeContracts` to `false` in prisma.config.ts, or remove it, for this run: the migration is then applied without its contract.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE
exit 2
```

```
SQL> select count(*) from prisma.contract
0
SQL> select space, migration_name from prisma.ledger order by id
_prisma|20261126T1200_create_prisma_tables
SQL> select space, core_hash from prisma.signatures
_prisma|a09d7307…
SQL> select to_regclass('public."User"')
(null)
```

The error names the migration and the snapshot's path. No row from the project's migrations was written, and no table was created. The Prisma contract space was brought up to date first, as the error reference says it may be. With `--json`, the error's `meta` is `{spaceId, dirName, path, reason}`.

**3c. The `…_initial` snapshot folder deleted** (`qa7_s3c`):

```
$ prisma db migrate
The records Prisma keeps for itself in this database were brought up to date.
✘ [MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE] A migration's contract cannot be stored
  why: The project asks for each migration's contract to be stored in the database (`db.storeContracts: true` in prisma.config.ts), and the migration "20261215T0951_initial" cannot be stored, because its contract snapshot is missing. None of the project's migrations was applied.
→ Restore the snapshot from version control. Or set `db.storeContracts` to `false` in prisma.config.ts, or remove it, for this run: the migration is then applied without its contract.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE
exit 2
```

It wrote 0 rows to `prisma.contract`, wrote only the `_prisma` row to the ledger, and created no `User` table. The `--json` meta is `{"spaceId":"app","dirName":"20261215T0951_initial"}`.

**Can a user act on the fix?** Mostly. The findings:

- **The missing case does not say which file to restore.** The fix says "Restore the snapshot from version control", but the message names neither the path nor the hash. A user must work out that the snapshot is `migrations/snapshots/<destination hash of that migration>/` and find the hash in the migration's `migration.json`. The path is known: in 3b the same error names it.
- "the migration "20261215T0951_initial" cannot be stored": a migration is not what gets stored, its contract is. The summary line has it right: "A migration's contract cannot be stored".
- In 3b the absolute path appears twice, once after "at" and once inside the parser's "Failed to parse …". That makes the line very long. The warning in scenario 4 gives the path relative to the project, so the two messages are not consistent.
- "set `db.storeContracts` to `false` in prisma.config.ts, or remove it, for this run": "for this run" is easy to miss, and a config file is not set per run. The error reference says it more clearly: "run the command, and put the setting back". The fix also does not say what is lost (Studio and the Console cannot show that migration). The error reference does say this.
- "None of the project's migrations was applied" comes straight after "The records Prisma keeps for itself in this database were brought up to date." That is true, but a user may read the two lines as saying the database changed and then did not. This is minor.

## Scenario 4: the default on PostgreSQL with an unreadable snapshot — Pass, with a wording finding

The config has no setting. The `…_initial` snapshot is unreadable, on a new database (`qa7_s4`):

```
$ prisma db migrate
The records Prisma keeps for itself in this database were brought up to date.
Could not read the contract snapshot migrations/snapshots/89b425ae1a2919ae7c5592b57b061126dc6da9f58239ba66b7dfd98c8da67ea9/contract.json, where the migration app/20261215T0951_initial ends: Failed to parse "/Users/…/wip/qa/s7/s4/migrations/snapshots/89b425ae…/contract.json": Expected property name or '}' in JSON at position 2 (line 1 column 3). db migrate applies that migration, but the database records no contract for it. Restore the file from version control.
…
✔ Applied 2 migration(s) (4 operation(s)) across 1 contract space(s)
…
exit 0
```

```
SQL> select core_hash from prisma.contract
20f81b5c…
SQL> select space, migration_name from prisma.ledger order by id
_prisma|20261126T1200_create_prisma_tables
app|20261215T0951_initial
app|20261215T0951_add_name
```

It warned once, named the migration, and applied both migrations. Only the second migration's contract was stored.

Wording finding: the warning has no `⚠` marker and is not set off from the progress lines, so it is easy to miss. It also does not say why a missing record matters to a user (Prisma Studio and the Console cannot show what that migration changed). The path is given twice, once relative and once absolute.

## Scenario 5: required on SQLite — Pass, with a wording finding

The config has `db: { connection: process.env['SQLITE_PATH']!, storeContracts: true }`.

**5a. A new database file** (`s5.db`). `db init`, `db init --dry-run`, `db update`, `db update --dry-run`, `db migrate` and `db migrate --show` each printed the following and exited 2:

```
✘ [MIGRATION.CONTRACT_STORE_UNSUPPORTED] This database cannot store contracts
  why: The project asks for each migration's contract to be stored in the database (`db.storeContracts: true` in prisma.config.ts), and the target "sqlite" cannot store contracts. The database was not changed.
→ Remove `db.storeContracts` from prisma.config.ts, or set it to `false`.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CONTRACT_STORE_UNSUPPORTED
exit 2
```

After each command, `sqlite3 s5.db .tables` printed nothing, so there was no `prisma_signatures` table. On another new path, `db migrate --show` did not create the file at all. In 5a the zero-byte `s5.db` was created by my own `sqlite3` check, not by Prisma.

**5b. Nothing pending.** With the setting unset, `db migrate` on `s5b.db` applied both migrations ("✔ Applied 2 migration(s) (2 operation(s)) …", exit 0). The tables were `User prisma_config prisma_ledger prisma_signatures`. I then set the value to `true` again and ran all six commands. Each refused with the same message and exit 2. The tables and the three ledger rows were unchanged. With `true` set:

- `db sign` printed "✔ app: unchanged, already signed with c7fb380b…" and "✔ Database signed", exit 0.
- `db verify` printed "✔ The database's contract signature and schema match the contract", exit 0.
- `migration status` printed "✔ Up to date", exit 0.

So the setting does not affect these commands.

Wording finding: the summary says "This database cannot store contracts", but the `why` says "the target "sqlite" cannot store contracts". It is the target, not this database, so the summary points the user at the wrong thing. The `why` also says "each migration's contract" for `db init` and `db update`, which apply no migrations. The fix itself is clear and can be acted on.

The docs anchor `### MIGRATION.CONTRACT_STORE_UNSUPPORTED` exists in `docs/reference/error-reference.md`, and so does `### MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE`.

## Scenario 6: the default and `false` on SQLite — Pass

There were six projects. For each value (unset, then `false`), I ran `db init` then `db migrate`, `db migrate` alone, and `db migrate` with the `…_initial` snapshot (`9dac384c…`) unreadable. Every run exited 0:

- `db init` gave "Applied 1 operation(s)", and `db migrate` then gave "Already up to date".
- `db migrate` gave "Applied 2 migration(s) (2 operation(s))".
- The tables were `User prisma_config prisma_ledger prisma_signatures`, and the ledger had the expected rows.

`grep -c "Could not read" s6.log` gives `0`, so no run warned about an unrecorded contract, including both runs with an unreadable snapshot.

## Scenario 7: a wrong value — Pass

The config has `db: { …, storeContracts: 'yes' }`, on PostgreSQL. I ran `db init`, `db init --dry-run`, `db update`, `db migrate`, `db migrate --show`, `db sign`, `db verify`, `migration status`, `migration log`, `migration plan --name x` and `contract emit`. Each printed the following and exited 2:

```
✘ [CLI.CONFIG_SECTION_INVALID] The 'orm' section of /Users/…/wip/qa/s7/s7/prisma.config.ts is invalid.
→ Fix the reported problems in that section, then run the command again.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CLI.CONFIG_SECTION_INVALID

✘ [CLI.CONFIG_FIELD_INVALID] In the 'orm' section, db.storeContracts must be boolean (was "yes")
→ Correct orm.db.storeContracts in /Users/…/wip/qa/s7/s7/prisma.config.ts
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CLI.CONFIG_FIELD_INVALID
```

With `--json`, the diagnostic carries `meta: {section: "orm", field: "db.storeContracts"}`. The database got no `prisma` schema.

The type check also flags the value. `tsc --noEmit --strict --module nodenext --moduleResolution nodenext --skipLibCheck --types node prisma.config.ts` gives "prisma.config.ts(12,7): error TS2322: Type 'string' is not assignable to type 'boolean | undefined'." The same check on the `true` config passes.

Small wording point: "must be boolean" reads a little better as "must be `true` or `false`". This matches the other config errors, so it is not specific to this change.

## Scenario 8: the upgrade instructions — Pass, with two small findings

I read `upgrade-instructions/pending/contract-store-capability/extension/instructions.md` and `.../app/instructions.md` against the code.

- `SqlControlAdapter.writeLedgerEntry` (`packages/2-sql-family/9-family/src/core/control-adapter.ts`, exported from `@prisma/orm-family-sql/family/control-adapter`) no longer has `destinationContractJson`. **Correct.**
- `SqlControlAdapterDescriptor.contractStore?: SqlContractStore<T>` exists (`core/migrations/types.ts`, exported from `@prisma/orm-family-sql/family/control`), with `storeContract({ adapter, driver, storageHash, contractJson })` and `readContract({ adapter, driver, storageHash })`. The example's destructuring of `{ driver, storageHash, contractJson }` matches. PostgreSQL's descriptor sets `contractStore: postgresContractStore`. **Correct.**
- `ControlClient.readContract(storageHash): Promise<ReadContractResult>` returns `unsupported`, `missing` or `found` with `contractJson`, as described. `bringPrismaContractSpaceUpToDate(options?: { storeContracts? })` is as described. Both are exported from `@prisma/orm-toolchain/cli/control-api`. **Correct.**

Findings:

- The extension example types the descriptor as `SqlControlAdapterDescriptor<'my-target'>`, but does not say where to import it from. It comes from `@prisma/orm-family-sql/family/control`, while the change's summary names only `.../family/control-adapter`. Also, the family source has a second, unrelated interface called `SqlControlAdapterDescriptor` in `core/control-adapter.ts`, which has no `contractStore`. It is not exported from `family/control-adapter` today, so it is not a defect for users. It is confusing for anyone who reads the source.
- The detection pattern matches every `destinationContractJson`, including a target runner's call to the family instance's `writeLedgerEntry({ …, destinationContractJson })`, which stays correct. The text limits itself to adapter implementations, but it does not say that the runner should keep passing the contract to the family. An agent that follows the match could remove it, and then contracts would silently stop being stored.

## Wording problems, in one list

1. `MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE`, missing snapshot: the message does not name the snapshot's path or hash, yet tells the user to "Restore the snapshot".
2. The same error: "the migration "…" cannot be stored" should say the migration's contract cannot be stored.
3. The same error, unreadable snapshot: the absolute path appears twice. The warning uses a relative path.
4. The same error's fix: "set … to `false` …, or remove it, for this run" is unclear. The error reference's "run the command, and put the setting back" is clearer. The fix does not say what is lost.
5. `MIGRATION.CONTRACT_STORE_UNSUPPORTED`: the summary "This database cannot store contracts" blames the database. The `why` correctly blames the target. The text "each migration's contract" is also shown for `db init` and `db update`.
6. The unrecorded-snapshot warning has no warning marker, is easy to miss among the progress lines, and does not say what a missing contract costs the user.

## Rerun at d9e5b5bdaa

This rerun was at `d9e5b5bdaa`, using the build already in the worktree (dist built at 12:39, after that commit at 12:37). It used the same cluster, project and helper as above. Transcripts are in `wip/qa/s7/rerun/`.

Result: pass. Every stored contract is now a contract document with `formatVersion`, including those from `db init` and `db update`. Both refusals under `true` now name the snapshot's path, and their fix is clearer. Three wording findings are left (below), plus one correction to scenario 5 above.

### The check

`wip/qa/s7/rerun/check-contracts.mjs`, run with `mise exec -- node check-contracts.mjs <database>`, reads every row of `prisma.contract`. For each row it prints:

- the row's `formatVersion`;
- whether `contract_json.storage.storageHash` equals `core_hash`;
- the result of `contractSerializer.deserializeContract(contract_json)` from the built `@prisma/orm-target-postgres/target/control`.

Control: on `qa7_s1`, the database that `db init` wrote in the first run, the check refuses the row:

```
rows: 1
20f81b5c…  formatVersion=undefined  storage.storageHash=20f81b5c…  matches core_hash=true  deserializeContract: REFUSED: The contract file has no format version
```

So the check can fail, and the first run's `db init` row was not a contract document.

### `db init`, then `db update` after a contract change

Each run used a new database. The project started at contract v1 (`89b425ae…`) and ran `db init`. I then added `name String?`, ran `contract emit` (v2, `20f81b5c…`) and ran `db update`. Both commands exit 0 with "✔ Applied 2 operation(s)" and then "✔ Applied 1 operation(s) across 1 contract space". The output is the same as before, with no warning.

| Setting | After `db init` | After `db update` |
| --- | --- | --- |
| unset (`qa7r_unset_init`) | 1 row: `89b425ae…`, formatVersion 1, hash matches, deserializes | 2 rows: `89b425ae…` and `20f81b5c…`, each formatVersion 1, hash matches, deserializes |
| `false` (`qa7r_false_init`) | 0 rows | 0 rows |
| `true` (`qa7r_true_init`) | 1 row, as unset | 2 rows, as unset |

Check output after `db update`, unset (the same lines under `true`):

```
rows: 2
89b425ae…  formatVersion=1  storage.storageHash=89b425ae…  matches core_hash=true  deserializeContract: ok (storageHash 89b425ae…)
20f81b5c…  formatVersion=1  storage.storageHash=20f81b5c…  matches core_hash=true  deserializeContract: ok (storageHash 20f81b5c…)
```

The ledger is the same in all three cases. It has `_prisma` (empty → `a09d7307…`), `app` (→ `89b425ae…`) and `app` (`89b425ae…` → `20f81b5c…`). `prisma.contract` never holds the `_prisma` contract.

### `db migrate` with the two migrations, each on its own new database

Each run exits 0 with "✔ Applied 2 migration(s) (4 operation(s)) across 1 contract space(s)". The ledger has `_prisma` and both `app` migrations.

| Setting | `prisma.contract` |
| --- | --- |
| unset (`qa7r_unset_mig`) | 2 rows, `89b425ae…` and `20f81b5c…`, each formatVersion 1, hash matches, deserializes |
| `false` (`qa7r_false_mig`) | 0 rows |
| `true` (`qa7r_true_mig`) | 2 rows, as unset |

### The two refusals under `true`

**Malformed snapshot** (`printf '{ nope' >` the `…_initial` snapshot, database `qa7r_true_bad`):

```
$ prisma db migrate
Prisma contract space updated.
✘ [MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE] A migration's contract cannot be stored
  why: The project asks for each migration's contract to be stored in the database (`db.storeContracts: true` in prisma.config.ts), and the contract of the migration "20261215T0951_initial" cannot be stored, because its contract snapshot cannot be read: Failed to parse "/Users/…/wip/qa/s7/r-true-bad/migrations/snapshots/89b425ae1a2919ae7c5592b57b061126dc6da9f58239ba66b7dfd98c8da67ea9/contract.json": Expected property name or '}' in JSON at position 2 (line 1 column 3). None of the project's migrations was applied.
→ Restore the snapshot from version control and run the command again. Or run the command once with `db.storeContracts` set to `false` in prisma.config.ts, then put the setting back. The migration is then applied without its contract, so Prisma Studio and the Console cannot show its schema.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE
exit 2
```

**Missing snapshot** (the `…_initial` snapshot folder deleted, database `qa7r_true_missing`):

```
$ prisma db migrate
Prisma contract space updated.
✘ [MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE] A migration's contract cannot be stored
  why: The project asks for each migration's contract to be stored in the database (`db.storeContracts: true` in prisma.config.ts), and the contract of the migration "20261215T0951_initial" cannot be stored, because its contract snapshot, migrations/snapshots/89b425ae1a2919ae7c5592b57b061126dc6da9f58239ba66b7dfd98c8da67ea9/contract.json, is missing. None of the project's migrations was applied.
→ Restore the snapshot from version control and run the command again. Or run the command once with `db.storeContracts` set to `false` in prisma.config.ts, then put the setting back. The migration is then applied without its contract, so Prisma Studio and the Console cannot show its schema.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CONTRACT_STORE_SNAPSHOT_UNAVAILABLE
exit 2
```

In both cases `prisma.contract` has 0 rows, the ledger has only the `_prisma` row, and there is no `User` table. With `--json`, the `meta` now carries `path` in both cases (an absolute path), and `reason` only for the malformed snapshot.

For comparison, the current `MIGRATION.CONTRACT_STORE_UNSUPPORTED` (SQLite, `db init`, `true`):

```
✘ [MIGRATION.CONTRACT_STORE_UNSUPPORTED] This target cannot store contracts in the database
  why: The project asks for contracts to be stored in the database (`db.storeContracts: true` in prisma.config.ts), and the target "sqlite" cannot store them. The database was not changed.
→ Remove `db.storeContracts` from prisma.config.ts, or set it to `false`.
```

Findings from the first run that are now fixed:

- the missing case did not name the snapshot;
- "the migration … cannot be stored";
- the path appeared twice;
- "for this run";
- the fix did not say what is lost;
- the unsupported summary blamed the database and spoke of "each migration's contract".

### Wording problems left

1. **"Prisma contract space updated."** This new first line, which replaced "The records Prisma keeps for itself in this database were brought up to date.", uses the internal term "Prisma contract space". A user who has never read Prisma's source does not know what it is. Right before an error that says "None of the project's migrations was applied", it also leaves unclear whether the database changed. The old sentence was plainer.
2. **The two refusals give the path in different forms.** The missing case gives it relative to the project. The malformed case gives it only inside the parser's message, as an absolute path.
3. **The unreadable-snapshot warning with the setting unset is unchanged** (database `qa7r_unset_bad`). It still has no ⚠ marker and gives the path twice. It also does not say what is lost, which the refusal's fix now does ("Prisma Studio and the Console cannot show its schema").

### Correction to scenario 5

Scenario 5 above says the zero-byte `s5.db` was made by my `sqlite3` check, not by Prisma. That holds only for `db migrate --show`. On a new path, `db init`, `db update` and `db migrate` under `true` each refuse and leave an empty (0-byte) database file behind (`wip/qa/s7/s5/r2.db`, checked one command at a time). There is no table in it, so "The database was not changed" holds for its contents. But a file appears where there was none.
