# Manual QA run, 2026-11-30: commands read the database's policies from its config (slice 3)

Branch `own-tables-policies-path` at `19762d2afd`. Script: `projects/prismas-own-tables/manual-qa.md`, second part, scenarios 1 to 7, with the corrected error codes `CONTRACT.DATABASE_POLICIES_READ_FAILED` and `CONTRACT.DATABASE_POLICIES_CORRUPT`.

Result: 5 pass, 2 pass with a gap, 1 fail.

| Scenario | Result |
| --- | --- |
| 1. Set a migrate-only policy | Pass, with a gap: `migration status` and `db migrate --show` show the policy only when a ref is named with `--to` and that ref's policy differs from the database's |
| 2. App signature row deleted | Pass. The refusal's advice is confusing (see below) |
| 3. Corrupt signature row | **Fail.** The plain-text output leaves out the advice the script checks for. Only `--json` has it. A user following the visible advice ends up stuck |
| 4. Role that reads signatures only | Pass, with a gap: plain `migration status` gives no warning; `migration status --to db` does |
| 5. Corrupt policies | Pass (`migration status` warns only with `--to`, as in scenario 4) |
| 6. A run that changes only the policies | Pass |
| 7. Extension upgrade instructions | Pass, with minor wording notes |

## Setup

- **Build:** `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock mise exec -- pnpm build`, once. Exit 0, 103 of 103 tasks, 88 from cache (log `wip/qa/s3/build.log`).
- **CLI:** `./node_modules/.bin/prisma`, run through `mise exec --`, in scratch projects under `wip/qa/s3/`. Each project's `node_modules` is a symlink to `examples/prisma-8-demo/node_modules`, as in earlier runs. Config: `definePrismaConfig` from `@prisma/cli-engine` around `defineConfig` from `@prisma/orm-postgres/config`, with the connection from `DATABASE_URL`.
- **Project:** `wip/qa/s3/base`. v1 `User { id, email @unique }` (storage hash `89b425ae…`); v2 adds `name String?` (`20f81b5c…`). Two migrations: `20261130T1115_initial` (∅ → `89b425ae`) and `20261130T1115_add_name` (`89b425ae` → `20f81b5c`). The second `migration plan` needed `--from 89b425ae…`, because no `db` ref existed yet. Each scenario used a copy, `wip/qa/s3/sN`.
- **Database server: same deviation as earlier runs.** The repository's integration-test server (`@prisma/dev`, PGlite) runs every connection as one superuser, so it cannot give scenario 4 a second role. Earlier runs' cluster was in another worktree, so I made a new one: Homebrew PostgreSQL 17.11, `initdb -D wip/qa/pgdata -U postgres -A trust` (it needs `LC_ALL`/`LANG=en_US.UTF-8`). I started it with `pg_ctl -D wip/qa/pgdata -l wip/qa/s3/pg.log -o "-p 55433 -c unix_socket_directories=''" start`, TCP only, because the worktree path is longer than the 103-byte limit on Unix socket paths (process 53943). I stopped it at the end with `pg_ctl -D wip/qa/pgdata stop`; process 53943 is gone.
- **Databases:** `qa5_s1` set up in scenario 1. `qa5_s2` to `qa5_s6` are `CREATE DATABASE … TEMPLATE qa5_s1`, copies of scenario 1's database once its policy was set.
- **Transcripts:** `wip/qa/s3/sN.log`. The helper is in `wip/qa/s3/lib.sh`.
- **Table shapes for the SQL checks:** `prisma.signatures(space, core_hash, profile_hash, invariants, signed_at)`, `prisma.config(id boolean check(id), policies jsonb)` and `prisma.ledger(id, created_at, space, migration_name, migration_hash, origin_core_hash, destination_core_hash, …)`.

## Scenario 1: set a migrate-only policy — Pass, with a gap

```
$ prisma db init
The records Prisma keeps for itself in this database were brought up to date.
▸ Introspecting database schema
✔ Introspecting database schema
▸ Planning migration
✔ Planning migration
▸ Initialising database across spaces
✔ Initialising database across spaces
│  contract:  src/prisma/contract.json
│  database:  postgres://****@localhost:55433/qa5_s1

✔ Applied 2 operation(s) across 1 contract space

App space
├─ Create table "User"
├─ Add unique constraint on "User" (email)
└─ marker 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509

✔ Advanced ref "db" → 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
→ Confirm the space is up to date: prisma migration status
exit 0
```

Afterwards: `signatures` holds `_prisma|a09d7307…|41c00c32…` and `app|20f81b5c…|f4faf93e…`. `config` has no row. `ledger` holds `_prisma` (empty → `a09d7307`) and `app` (→ `20f81b5c`).

I added `"policies": { "change": ["migrate"] }` to `migrations/app/refs/db.json`.

```
$ prisma db migrate --to db
✘ [MIGRATION.POLICY_MISMATCH] The ref's policies differ from the database's
  why: db declares change: migrate; the database has change: migrate, reconcile.
→ Nothing runs while db declares policies that differ from the database's. Report the difference to whoever owns the database.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.POLICY_MISMATCH
exit 2

$ prisma db migrate --to db --permit-policy-change
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55433/qa5_s1
│  to:          db

✔ Policies updated: change: migrate

App space
├─ (no operations)
└─ marker 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509

✔ Advanced ref "db" → 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
→ Check every space against the database: prisma migration status
exit 0
```

SQL: `select count(*) from prisma.config` → `1`. The row is `t|{"change": ["migrate"], "dataProtection": {"dataLoss": "data-loss-with-consent", "accessWidening": "access-widening-with-consent"}}`. `signatures` and `ledger` are unchanged.

```
$ prisma db update
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db update may not move it.
→ The database is already at `20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509` and records every invariant it requires, so there is no migration to apply.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CHANGE_POLICY_FORBIDS
exit 2
```

The refusal says "The database records", not "The marker records". Good.

```
$ prisma migration status
│  migrations:  migrations
│  database:    postgres://****@localhost:55433/qa5_s1

○   20f81b5  @contract @db (db)
│↑  20261130T1115_add_name  89b425a → 20f81b5  1 ops
○   89b425a
│↑  20261130T1115_initial         ∅ → 89b425a  3 ops
○   ∅

✔ Up to date
(tab-separated rows)
exit 0

$ prisma db migrate --show
…same graph…
ℹ Already up to date — nothing to run
exit 0
```

**Gap:** neither command shows the policy, and `migration status --json` has no policy field either. The code (`status.ts`) shows the policies only as differences from a ref named with `--to`. To see whether the policy is read at all, I edited the ref to declare `change: ["migrate", "reconcile"]` without applying it:

```
$ prisma migration status            → same as above, no mention of policies
$ prisma db migrate --show           → same as above, no mention of policies
$ prisma migration status --to db
…
differences:
  change: ref declares migrate, reconcile, database has migrate

⚠ Up to date; policies differ from db
exit 0

$ prisma db migrate --show --to db
✘ [MIGRATION.POLICY_MISMATCH] The ref's policies differ from the database's
  why: db declares change: migrate, reconcile; the database has change: migrate.
→ Nothing runs while db declares policies that differ from the database's. Report the difference to whoever owns the database.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.POLICY_MISMATCH
exit 2
```

So both commands read the database's policy from `prisma.config`, but only report it when it differs from a ref named with `--to`. Plain `migration status` lists the ref as `(db)`, yet it does not compare the ref's policies. I put the ref back afterwards.

Wording:
- `MIGRATION.POLICY_MISMATCH` never mentions `--permit-policy-change`. A user setting a policy for the first time has nothing that tells them how to apply the ref's policy. This may be deliberate, because the flag is not offered in advice.
- `db migrate --show --to db` is a preview, yet it ends in an error rather than showing the difference.
- The output still says `└─ marker 20f81b5c…` (the rename of "marker" is slice 4's work).

## Scenario 2: the application's signature row is gone — Pass

`qa5_s2`: `delete from prisma.signatures where space = 'app'` → `DELETE 1`. `config` still holds the migrate-only policy.

```
$ prisma db update
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db update may not move it.
→ Migrations on disk already lead from the database to `20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509`, so a migration planned now would be a second path between the same two contracts, and `db migrate` applies only one of them. The database has no marker, so `db migrate` applies every migration on disk from the first, which fits only an empty database. A database that is not empty needs adopting first: record the contract it is at with `prisma db sign <contract>`, naming the migration whose result it matches (`prisma migration list` shows them), and `db migrate` then applies only the migrations after it. Apply them with `prisma db migrate --to 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509`, which names the migration.ts to change if one of them fails.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CHANGE_POLICY_FORBIDS
exit 2

$ prisma db sign
▸ Connecting to database...
✔ Connecting to database...
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db sign may not sign it.
→ (same advice paragraph as db update)
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CHANGE_POLICY_FORBIDS
exit 2

$ prisma db sign 20261130T1115_add_name        (following the advice literally)
…same refusal, same advice…
exit 2

$ prisma migration status
○   20f81b5  @contract (db)
│↑  20261130T1115_add_name  89b425a → 20f81b5  1 ops  ⧗ pending
○   89b425a
│↑  20261130T1115_initial         ∅ → 89b425a  3 ops  ⧗ pending
○   ∅  @db

⚠ 2 pending — run `prisma db migrate --to 20f81b5c3244`
exit 0
```

With the ref edited (not applied) to declare `migrate, reconcile`, `migration status --to db` printed `change: ref declares migrate, reconcile, database has migrate`. So the migrate-only policy is still read with no application row; that is the point of the slice. Without `--to`, the policy is not mentioned, as in scenario 1.

SQL after: no `app` row in `signatures` (`count = 0`). `config` and `ledger` are unchanged. Nothing was signed. No message offers `--force` or `--permit-policy-change`.

Wording a user will stumble on:
- The `db sign` refusal advises "record the contract it is at with `prisma db sign <contract>`", which is the command that was just refused, under the same policy. Following it gives the same refusal. The policy-specific part of the advice is missing: on this database, signing needs a change policy that permits `reconcile`, or the database's owner.
- `migration status` says "2 pending — run `prisma db migrate --to 20f81b5c3244`". On this database, which already has the `User` table, that would replay `initial` over existing tables. The `db update` advice says this fits "only an empty database", but `migration status` gives no such warning.

## Scenario 3: a corrupt signature row on a migrate-only database — Fail

`qa5_s3`. First try: `update prisma.signatures set core_hash = '' where space = 'app'`. The reader accepts an empty string, and `db verify` reports `CONTRACT.MARKER_MISMATCH` ("Hash mismatch"), not a corrupt row. Second try, which the reader rejects: `alter table prisma.signatures alter column core_hash drop not null; update prisma.signatures set core_hash = null where space = 'app'`.

```
$ prisma db verify
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying database marker...
✘ Verifying database marker...
✘ [CONTRACT.MARKER_ROW_CORRUPT] Marker row is corrupt or incompatible
  why: Invalid contract marker row: core_hash must be a string (was null)
→ Write a fresh marker: prisma db sign --db <url>
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.MARKER_ROW_CORRUPT
exit 2
```

**Failure:** the plain-text output does not say to delete the row first, does not say `db sign` needs a change policy that permits `reconcile`, and does not say to report the row to the database's owner. That advice exists, but only in the `nextActions[].reason` field, which `--json` shows:

```
"nextActions":[{"kind":"run-command","label":"Write a fresh marker","command":"prisma db sign --db <url>","reason":"Delete the invalid prisma.signatures row for space \"app\" first — this command then writes a valid one. It needs a change policy that permits reconcile; if the database's does not, report the row to whoever owns the database instead."}]
```

The error's `fix` text (in `errorMarkerRowCorrupt`, `packages/1-framework/1-core/errors/src/execution.ts`) also carries it, but the plain-text renderer prints only the next action's label and command.

Following the visible advice literally:

```
$ prisma db sign --db postgres://postgres@localhost:55433/qa5_s3
▸ Connecting to database...
✔ Connecting to database...
✘ [CONTRACT.MARKER_ROW_CORRUPT] Marker row is corrupt or incompatible
  why: Invalid contract marker row: core_hash must be a string (was null)
→ Write a fresh marker: prisma db sign --db <url>
  docs: …/CONTRACT.MARKER_ROW_CORRUPT
exit 2
```

The command loops back to itself. Then the JSON advice: `delete from prisma.signatures where space='app'` → `DELETE 1`.

```
$ prisma db sign --db postgres://postgres@localhost:55433/qa5_s3
▸ Connecting to database...
✔ Connecting to database...
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db sign may not sign it.
→ Migrations on disk already lead from the database to `20f81b5c…`, … A database that is not empty needs adopting first: record the contract it is at with `prisma db sign <contract> --db <url>`, … Apply them with `prisma db migrate --to 20f81b5c… --db <url>`, …
  docs: …/MIGRATION.CHANGE_POLICY_FORBIDS
exit 2

$ prisma db verify
…
✘ [CONTRACT.MARKER_MISSING] Database not signed
  why: No database signature (marker) found
→ Sign the database: prisma db sign --db <url>
  docs: …/CONTRACT.MARKER_MISSING
exit 4
```

SQL after: no `app` row in `signatures`. `config` still holds `{"change": ["migrate"], …}`. `ledger` is unchanged. The refusal is correct: a deleted row did not loosen the policy.

**Does the user end up knowing what to do?** No. In plain-text output, every message points at `db sign`: the corrupt-row error, the `db sign` refusal's advice and the `MARKER_MISSING` error. Each run of `db sign` is refused. Nothing visible says that this database's policy needs its owner. Only a user who reads `--json` learns "report the row to whoever owns the database". The user has also now deleted the row on advice that, for this database, could not work.

## Scenario 4: a role that reads signatures only — Pass, with a gap

`qa5_s4`, as `postgres`: `create role qa5_reader login; grant usage on schema prisma to qa5_reader; grant select on prisma.signatures to qa5_reader; grant usage on schema public to qa5_reader; grant select on public."User" to qa5_reader`. All succeeded. Then, as `qa5_reader`:

```
$ prisma db verify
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
│  database:  postgres://****@localhost:55433/qa5_s4

✔ Database marker and schema match contract

storageHash:  20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
profileHash:  f4faf93e1cddab09bdeafc949a76b457e79e08c78c276f7a8a57a5997d19b622
exit 0

$ prisma db migrate
✘ [CONTRACT.DATABASE_POLICIES_READ_FAILED] Database error while reading the database's policies
  why: The role that runs this command may not read the table prisma.config, which records the database's policies. Grant it SELECT on the table prisma.config.
→ Could not read the database's policies from the table prisma.config. Verify read permissions, connectivity, and locks, then retry.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.DATABASE_POLICIES_READ_FAILED
exit 2

$ prisma migration status
…graph…
✔ Up to date
exit 0                                   (no warning)

$ prisma migration status --to db
│  migrations:  migrations
│  database:    postgres://****@localhost:55433/qa5_s4
│  ref:         db
…graph…
✔ Up to date

⚠ [CONTRACT.DATABASE_POLICIES_READ_FAILED] Database error while reading the database's policies
  why: The role that runs this command may not read the table prisma.config, which records the database's policies. Grant it SELECT on the table prisma.config.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.DATABASE_POLICIES_READ_FAILED
(tab-separated rows)
exit 0

$ prisma db migrate --show
✘ [CONTRACT.DATABASE_POLICIES_READ_FAILED] … (same as db migrate)
exit 2
```

`db verify` passes and `db migrate` fails with the right code, naming the table `prisma.config` and the policies. `migration status` warns and prints the rest of its report, but **only with `--to`**. Plain `migration status` gives no warning, because without a ref it never compares the policies.

Wording:
- The summary "Database error while reading the database's policies" calls a missing grant a "database error". The `why` line is right and clear. The `→` line then repeats it more vaguely ("Verify read permissions, connectivity, and locks"), which a user may read as a sign of a network problem.

## Scenario 5: corrupt policies — Pass

`qa5_s5`, as the owner: `update prisma.config set policies = '{"change":["sideways"]}'`. The row is now `t|{"change": ["sideways"]}`.

```
$ prisma db migrate
✘ [CONTRACT.DATABASE_POLICIES_CORRUPT] The database's policies cannot be read
  why: The policies the database records are not a valid policy declaration: change[0] must be "migrate" or "reconcile" (was "sideways")
→ Ask whoever owns this database to correct the policies recorded in the table prisma.config.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.DATABASE_POLICIES_CORRUPT
exit 2

$ prisma db update        → the same error, exit 2
$ prisma db sign          → "Connecting to database..." then the same error, exit 2
$ prisma db migrate --show → the same error, exit 2

$ prisma migration status
…graph…
✔ Up to date
exit 0                    (no warning without --to)

$ prisma migration status --to db
…graph…
✔ Up to date

⚠ [CONTRACT.DATABASE_POLICIES_CORRUPT] The database's policies cannot be read
  why: The policies the database records are not a valid policy declaration: change[0] must be "migrate" or "reconcile" (was "sideways")
→ Ask whoever owns this database to correct the policies recorded in the table prisma.config.
  docs: …/CONTRACT.DATABASE_POLICIES_CORRUPT
exit 0

$ prisma db verify
…
✔ Database marker and schema match contract
exit 0
```

The error names the table `prisma.config`, says to correct the policies and does not say to delete them. The "Do not delete them" sentence in the error's `fix` text is not shown in plain text (the same renderer behaviour as in scenario 3), but nothing says to delete them either. `migration status` warns and carries on only with `--to`, as in scenario 4. SQL after: nothing changed.

Wording: "Ask whoever owns this database" also goes to the owner, who is not told how to correct it. The error does not give the valid values for `change` beyond the one rejected element, nor say whether a run with `--permit-policy-change` would rewrite the policies. I did not test that, because the script does not call for the flag here.

## Scenario 6: a run that changes only the policies — Pass

`qa5_s6`. Before: `md5` over all `signatures` rows `ba69ac827013a0a49ae22fae8e08f59e`, over all `ledger` rows `b7f5cd07a494959285acae7ccb6385f3`. I changed the ref to `"change": ["migrate", "reconcile"]`.

```
$ prisma db update
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db update may not move it.
→ The database is already at `20f81b5c…` and records every invariant it requires, so there is no migration to apply.
  docs: …/MIGRATION.CHANGE_POLICY_FORBIDS
exit 2

$ prisma db migrate --to db --permit-policy-change
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55433/qa5_s6
│  to:          db

✔ Policies updated: change: migrate, reconcile

App space
├─ (no operations)
└─ marker 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509

✔ Advanced ref "db" → 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
→ Check every space against the database: prisma migration status
exit 0
```

SQL: `count(*)` of `config` is `1`, and the row is `t|{"change": ["migrate", "reconcile"], "dataProtection": {"dataLoss": "data-loss-with-consent", "accessWidening": "access-widening-with-consent"}}`. The `signatures` md5 is still `ba69ac82…` and the `ledger` md5 is still `b7f5cd07…`, so no row moved.

```
$ prisma db update
▸ Introspecting database schema
✔ Introspecting database schema
▸ Planning migration
✔ Planning migration
▸ Updating database across spaces
✔ Updating database across spaces
│  contract:  src/prisma/contract.json
│  database:  postgres://****@localhost:55433/qa5_s6

✔ Database already matches contract across 1 contract space
⚠ control policy suppressed: namespace "__unbound__" — namespace '__unbound__' has effective control 'external' but declared 'external'

App space
├─ (no operations)
└─ marker 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509

✔ Advanced ref "db" → 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
→ Confirm the space is up to date: prisma migration status
exit 0

$ prisma migration status --to db   → "✔ Up to date", no differences, exit 0
```

`db update` is now allowed.

Wording: `⚠ control policy suppressed: namespace "__unbound__" — namespace '__unbound__' has effective control 'external' but declared 'external'`. This is an internal name, and the sentence contradicts itself ("external but declared external"). It is not from this slice: it is the other kind of "control policy", not the change policy. A user would not know what to do with it.

## Scenario 7: the upgrade instructions for extension authors — Pass

I read `upgrade-instructions/pending/database-config-read/extension/instructions.md` against the source and the public API listings (`packages/9-public/@prisma/*/api.txt`). Every name it gives exists, with the signature it describes:

- `ControlFamilyInstance.readDatabaseConfig({ driver })` and `databaseConfigLocation`, and `DatabaseConfigRecord { policies: unknown }`, from `@prisma/orm-framework/components/control`.
- `SqlControlAdapter.databaseConfigLocation`, `readDatabaseConfig(driver)` and `recordDatabasePolicies(driver, policies)`, from `@prisma/orm-family-sql/family/control-adapter`. `SqlControlFamilyInstance.recordDatabasePolicies({ driver, policies })` and `checkDatabasePoliciesHeld`, from `/family/control`.
- `MongoControlAdapter` and `MarkerOperations` each have `databaseConfigLocation` and `readDatabaseConfig`, from `@prisma/orm-family-mongo/family/control-adapter`. The MongoDB family instance has no `recordDatabasePolicies`, which matches the text.
- `compareDatabasePolicies(config, checked)`, `DatabasePoliciesComparison`, `databasePoliciesOf(config)`, `DATABASE_POLICIES_META_KEY` and `APP_SPACE_ID` are exported. The old names (`compareMarkerDatabasePolicies`, `MarkerDatabasePoliciesComparison`, `errorMarkerPoliciesCorrupt`) are gone from the source.
- `errorDatabasePoliciesCorrupt({ why, databaseConfigLocation })` and `errorDatabasePoliciesReadFailed({ why, databaseConfigLocation, cause })` are exported from `@prisma/orm-framework/errors/execution`, with the codes the text gives.
- `ControlClient.readDatabaseConfig()` is in `@prisma/orm-toolchain` `./cli/control-api`.
- The SQLite example matches `packages/3-targets/sqlite/2-adapter/src/core/control-adapter.ts`. Its `recordDatabasePolicies` refuses when there is no application marker, as the text says.

Minor notes, none of them wrong enough to fail the scenario:
- "Rename `compareMarkerDatabasePolicies` … and `MarkerDatabasePoliciesComparison` … Both now take the database's config". The second is a type and takes nothing.
- The family example calls `getControlAdapter()`, a helper of the built-in families that an outside author does not have. A sentence saying "your own way of reaching your adapter" would help.
- The detection lists `MongoControlFamilyInstance`, but the text never says what changes for it (it gets the two new members from `ControlFamilyInstance`).
- The SQLite snippet uses `MARKER_TABLE` and `APP_SPACE_ID` without saying where they come from.

## Wording a user may stumble on

1. **Scenario 3:** the plain-text `CONTRACT.MARKER_ROW_CORRUPT` shows only "→ Write a fresh marker: prisma db sign --db <url>". The "delete the row first", "needs a change policy that permits reconcile" and "report the row to whoever owns the database" parts appear only in `--json`. This is the failure.
2. **Scenarios 2 and 3:** on a database with no application signature under `change: migrate`, the `db sign` refusal advises "record the contract it is at with `prisma db sign <contract>`", which is the command just refused. `db verify` then says "Sign the database: prisma db sign". Every visible path leads back to `db sign`.
3. **Scenario 2:** `migration status` says "2 pending — run `prisma db migrate --to 20f81b5c3244`" on a database that already has the tables.
4. **Scenarios 1, 4 and 5:** plain `migration status` and `db migrate --show` never show the policy and never warn about unreadable or corrupt policies. Only `migration status --to <ref>` does.
5. **Scenario 4:** "Database error while reading the database's policies" for a missing grant, followed by "Verify read permissions, connectivity, and locks".
6. **Scenario 1:** `MIGRATION.POLICY_MISMATCH` gives no way forward for someone who means to change the policy.
7. **Scenario 6:** `control policy suppressed: namespace "__unbound__" — … effective control 'external' but declared 'external'` (not from this slice).
8. Output still says `marker` (`└─ marker …`, "Marker row is corrupt", "Write a fresh marker"). Slice 4 covers this.

## Not covered

- Whether `db migrate --to <ref> --permit-policy-change` repairs corrupt policies (scenario 5). The script does not call for the flag there.
- SQLite, MySQL and MongoDB. The script is PostgreSQL only.
- The repository's integration-test database server, for the reason in Setup.

# Re-run after f2ac43a9db

Scenarios 2, 3 and 4, at `f2ac43a9db`, with the corrected script (its `migration status` expectations say `--to <ref>`). No build was run; the coordinator said the worktree's build is current for this commit, and every changed message below appears in the output. Same cluster, started again with `pg_ctl -D wip/qa/pgdata -l wip/qa/s3/pg.log -o "-p 55433 -c unix_socket_directories=''" start` (process 344), and stopped at the end; process 344 is gone. Fresh databases `qa5_r2`, `qa5_r3` and `qa5_r4` were made as before, with `CREATE DATABASE … TEMPLATE qa5_s1` (scenario 1's database, migrate-only policy, unchanged since scenario 1). Projects are copies of `s1` as `wip/qa/s3/rN`. Transcripts are in `wip/qa/s3/rN.log`.

Result: all three pass. Each refusal now tells the user something true. Two messages still point at `db sign` on a database whose policy refuses it (see the end of this section).

## Scenario 2 again — Pass

`delete from prisma.signatures where space = 'app'` → `DELETE 1`.

```
$ prisma db update
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db update may not move it.
→ Migrations on disk already lead from the database to `20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509`, so a migration planned now would be a second path between the same two contracts, and `db migrate` applies only one of them. The database has no marker, so `db migrate` applies every migration on disk from the first, which fits only an empty database. This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database. Apply them with `prisma db migrate --to 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509`, which names the migration.ts to change if one of them fails.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CHANGE_POLICY_FORBIDS
exit 2

$ prisma db sign
▸ Connecting to database...
✔ Connecting to database...
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db sign may not sign it.
→ (same advice as db update)
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CHANGE_POLICY_FORBIDS
exit 2

$ prisma migration status
…
○   20f81b5  @contract (db)
│↑  20261130T1115_add_name  89b425a → 20f81b5  1 ops  ⧗ pending
○   89b425a
│↑  20261130T1115_initial         ∅ → 89b425a  3 ops  ⧗ pending
○   ∅  @db

⚠ 2 pending — run `prisma db migrate --to 20f81b5c3244`
exit 0

$ prisma migration status --to db
…same graph…
⚠ 2 pending — run `prisma db migrate --to db`
exit 0

$ prisma db verify
…
✘ [CONTRACT.MARKER_MISSING] Database not signed
  why: No database signature (marker) found
→ Sign the database: prisma db sign --db <url>
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.MARKER_MISSING
exit 4
```

SQL: no `app` row in `signatures`; `config` still `{"change": ["migrate"], …}`; `ledger` unchanged. Nothing was signed. No message offers `--force` or `--permit-policy-change`. The refusals no longer offer `db sign`: they say it cannot adopt the database and to report it to the owner. With the ref's policy matching the database's, `migration status --to db` shows no differences, which is right.

Following each piece of visible advice literally:

- `db verify`'s "Sign the database: prisma db sign --db <url>" → `MIGRATION.CHANGE_POLICY_FORBIDS` again (exit 2). That advice still leads to a refusal.
- `migration status`'s "run `prisma db migrate --to 20f81b5c3244`":

```
$ prisma db migrate --to 20f81b5c3244
▸ Running migration plan across spaces
✔ Running migration plan across spaces
│  migrations:  migrations
│  database:    postgres://****@localhost:55433/qa5_r2
│  to:          20f81b5c3244

✔ Applied 2 migration(s) (1 of 4 operation(s); the other 3 had nothing to do, since their postchecks already held) across 1 contract space(s)

App space
├─ Create schema "public"
├─ Create table "User"
├─ Add unique constraint on "User" (email)
├─ Add column "name" to "User"
└─ marker 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509

✔ Advanced ref "db" → 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509
→ Check every space against the database: prisma migration status
exit 0
```

SQL after: `signatures app|20f81b5c…|f4faf93e…` is back. Ledger rows 3 (`initial`, empty → `89b425ae`) and 4 (`add_name`, `89b425ae` → `20f81b5c`) were added. `config` is unchanged and `User` still exists (0 rows, as before). On this database, whose schema matches the migrations exactly, the advice led somewhere true: the migrations' postchecks held, so they re-signed it. The refusal's text says this route "fits only an empty database", which is more cautious than what happened here. With drift, the result may differ; I did not test that.

## Scenario 3 again — Pass

`alter table prisma.signatures alter column core_hash drop not null; update prisma.signatures set core_hash = null where space = 'app'`, as before.

```
$ prisma db verify
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying database marker...
✘ Verifying database marker...
✘ [CONTRACT.MARKER_ROW_CORRUPT] Marker row is corrupt or incompatible
  why: Invalid contract marker row: core_hash must be a string (was null)
→ The prisma.signatures row for space "app" contains invalid data. Delete the row, then run `prisma db sign --db <url>` to write a fresh marker. db sign needs a change policy that permits reconcile; if the database's does not, report the row to whoever owns the database instead.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.MARKER_ROW_CORRUPT
exit 2
```

The plain-text output now carries the whole advice: delete the row first, `db sign` needs `reconcile`, and otherwise report the row to the owner. This was the failure in the first run; it is fixed.

Following it literally:

```
$ prisma db sign --db postgres://postgres@localhost:55433/qa5_r3       (row not yet deleted)
✘ [CONTRACT.MARKER_ROW_CORRUPT] … (same message)
exit 2

SQL> delete from prisma.signatures where space='app'
DELETE 1

$ prisma db sign --db postgres://postgres@localhost:55433/qa5_r3
▸ Connecting to database...
✔ Connecting to database...
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db sign may not sign it.
→ Migrations on disk already lead from the database to `20f81b5c…`, … This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database. Apply them with `prisma db migrate --to 20f81b5c… --db <url>`, which names the migration.ts to change if one of them fails.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CHANGE_POLICY_FORBIDS
exit 2

$ prisma db verify
…
✘ [CONTRACT.MARKER_MISSING] Database not signed
  why: No database signature (marker) found
→ Sign the database: prisma db sign --db <url>
exit 4

$ prisma migration status
…both migrations ⧗ pending…
⚠ 2 pending — run `prisma db migrate --to 20f81b5c3244`
exit 0
```

SQL: no `app` row; `config` unchanged; `ledger` unchanged. The policy was not loosened. After the refusal, the user is told to report it to the owner, which is true. As in scenario 2, `db migrate --to 20f81b5c3244` (from `migration status`) applied 1 of 4 operations, re-signed `app` at `20f81b5c`, and `db verify` then passed ("✔ Database marker and schema match contract").

## Scenario 4 again — Pass

The grants on `qa5_r4` were the same as before (`qa5_reader` already existed): `USAGE` on `prisma`, `SELECT` on `prisma.signatures`, `USAGE` on `public`, `SELECT` on `public."User"`. As `qa5_reader`:

```
$ prisma db verify
…
✔ Database marker and schema match contract
exit 0

$ prisma db migrate
✘ [CONTRACT.DATABASE_POLICIES_READ_FAILED] Could not read the database's policies
  why: The role that runs this command may not read the table prisma.config, which records the database's policies.
→ Grant the role that runs this command SELECT on the table prisma.config, or run the command as a role that has it.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.DATABASE_POLICIES_READ_FAILED
exit 2

$ prisma db migrate --show
✘ [CONTRACT.DATABASE_POLICIES_READ_FAILED] … (same)
exit 2

$ prisma migration status
…
✔ Up to date
exit 0

$ prisma migration status --to db
│  migrations:  migrations
│  database:    postgres://****@localhost:55433/qa5_r4
│  ref:         db
…
✔ Up to date

⚠ [CONTRACT.DATABASE_POLICIES_READ_FAILED] Could not read the database's policies
  why: The role that runs this command may not read the table prisma.config, which records the database's policies.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.DATABASE_POLICIES_READ_FAILED
(tab-separated rows)
exit 0
```

The summary is now "Could not read the database's policies", and the next step is a concrete grant, not "connectivity, and locks". Following it literally, `grant select on prisma.config to qa5_reader` → `GRANT`; then `prisma db migrate` as `qa5_reader` → "✔ Already up to date", exit 0, and `migration status --to db` no longer warns.

## Wording a user may still stumble on

1. `CONTRACT.MARKER_MISSING` from `db verify` still says "Sign the database: prisma db sign --db <url>" on a database whose change policy refuses `db sign`. Following it gives a refusal (scenarios 2 and 3). The refusal itself then says what is true.
2. The `CHANGE_POLICY_FORBIDS` advice says "if it is not empty, report it to whoever owns the database", then "Apply them with `prisma db migrate --to …`". It is unclear whether the last sentence applies to a database that is not empty. When run on these databases, it worked, because the schema matched and the postchecks held. The earlier sentence says this route "fits only an empty database".
3. `CONTRACT.MARKER_ROW_CORRUPT` gives "Delete the row" before the condition about `reconcile`. A user who acts on the first sentence deletes the row before reading that, on this database, they should go to the owner instead.
4. In `migration status --to db`, the `DATABASE_POLICIES_READ_FAILED` warning has no "→ Grant …" line, unlike the same error from `db migrate`. The `why` line is enough to act on.

# Re-run after 4c4dc93219

Scenarios 2 and 3, plus a failing precheck on scenario 2's database. No build was run; the coordinator said the worktree's build is current for this commit, and the changed messages appear in the output. The cluster was started as before (process 38335) and stopped at the end; process 38335 is gone. Fresh databases `qa5_t2` and `qa5_t3` were made with `CREATE DATABASE … TEMPLATE qa5_s1`, and the projects are copies of `s1`. Transcripts are in `wip/qa/s3/t2.log` and `t3.log`.

Result: both scenarios pass, and the precheck advice no longer offers `db sign`. One thing is still hard for a user: the corrupt-row advice depends on the database's change policy, and nothing the user can run shows what that policy is.

## Scenario 2 again — Pass

`delete from prisma.signatures where space = 'app'` → `DELETE 1`.

```
$ prisma db update
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db update may not move it.
→ Migrations on disk already lead from the database to `20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509`, so a migration planned now would be a second path between the same two contracts, and `db migrate` applies only one of them. The database has no marker, so `db migrate` applies every migration on disk from the first, which fits only an empty database. This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database. On an empty database, apply them with `prisma db migrate --to 20f81b5c32441a1964f9d5f662d014f0dc4287e8e075232bda78f76838f89509`, which names the migration.ts to change if one of them fails.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.CHANGE_POLICY_FORBIDS
exit 2

$ prisma db sign
▸ Connecting to database...
✔ Connecting to database...
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db sign may not sign it.
→ (same advice as db update)
exit 2

$ prisma migration status
…both migrations ⧗ pending…
⚠ 2 pending — run `prisma db migrate --to 20f81b5c3244`
exit 0

$ prisma db verify
…
✘ [CONTRACT.MARKER_MISSING] Database not signed
  why: No database signature (marker) found
→ Sign the database: prisma db sign --db <url>
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.MARKER_MISSING
exit 4
```

SQL: no `app` row in `signatures`; `config` still `{"change": ["migrate"], …}`; `ledger` unchanged. Nothing was signed, and no message offers `--force` or `--permit-policy-change`.

The refusal now reads clearly. On a database that is not empty, report it to the owner. On an empty one, `db migrate --to …`. Both are true. Still stumbled on:

- `db verify`'s "Sign the database: prisma db sign --db <url>" still leads to this refusal. It is not new.
- `migration status`'s "run `prisma db migrate --to 20f81b5c3244`" does not carry the "on an empty database" condition. On this database, which matches the migrations, it worked in the last run, so it is not wrong here.

## A failing precheck on scenario 2's database — advice no longer offers `db sign`

The state was cheap to produce once I read the migrations' checks (`ops.json`). Only an operation whose postcheck fails and whose precheck also fails reaches a precheck failure. My first two attempts did not:

- I changed `User.email` to `integer` and dropped `User_email_key`. That gave `MIGRATION.SCHEMA_VERIFY_FAILED` (the column type mismatch after apply), not a precheck failure. Its advice is about re-planning `add_name` and does not mention `db sign`.
- I changed `email` back to `text` and inserted two rows with the same email. That gave `MIGRATION.EXECUTION_FAILED` ("could not create unique index "User_email_key""), not a precheck failure. Its advice: "Resolve the cause the failure names, then re-run `prisma db migrate`".

Third attempt: `delete from public."User"; alter table public."User" add constraint "User_email_key" unique (name)`. The constraint now has the right name but is on the wrong column, so the postcheck ("exists on (email)") fails and the precheck ("does not exist") fails.

```
$ prisma db migrate
▸ Running migration plan across spaces
✘ Running migration plan across spaces
✘ [MIGRATION.PRECHECK_FAILED] Operation unique.User.User_email_key failed during precheck: ensure constraint "User_email_key" does not exist
  why: Before operation unique.User.User_email_key runs, it checks: ensure constraint "User_email_key" does not exist. That check failed: the database already has constraint "User_email_key" on "User". The failed apply changed nothing.
→ The database has no migration marker, so `prisma db migrate` applies every migration from the first, and the database may already be ahead of this one. This database's change policy permits only migrations, so `db sign` cannot adopt it: if it is not empty, report it to whoever owns the database
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED
exit 2
```

SQL after: `signatures`, `config` and `ledger` are unchanged. The advice does not offer `db sign` and tells the user to go to the owner. Still stumbled on:

- The `why` says the database "already has constraint "User_email_key" on "User"", but not that it is on the wrong column (`name`). A user comparing it with the contract would see a constraint that looks right by name.
- The advice line has no full stop at the end, and the docs link uses `#MIGRATION.PRECHECK_FAILED` rather than `/MIGRATION.PRECHECK_FAILED` (this was noted in earlier runs).

## Scenario 3 again — Pass

`alter table prisma.signatures alter column core_hash drop not null; update prisma.signatures set core_hash = null where space = 'app'`.

```
$ prisma db verify
▸ Connecting to database...
✔ Connecting to database...
▸ Verifying database marker...
✘ Verifying database marker...
✘ [CONTRACT.MARKER_ROW_CORRUPT] Marker row is corrupt or incompatible
  why: Invalid contract marker row: core_hash must be a string (was null)
→ The prisma.signatures row for space "app" contains invalid data. Where the database's change policy permits reconcile, delete the row, then run `prisma db sign --db <url>` to write a fresh marker; where it does not, report the row to whoever owns the database.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/CONTRACT.MARKER_ROW_CORRUPT
exit 2

$ prisma migration status
✘ [CONTRACT.MARKER_ROW_CORRUPT] … (same message)
exit 2
```

The condition now comes first, so a user who reads to the semicolon does not delete the row by mistake. The advice is true on this database: its policy permits only `migrate`, so the right step is to report the row to the owner.

A user who does not know the policy and deletes the row anyway (`DELETE 1`) and runs `prisma db sign --db <url>` gets `MIGRATION.CHANGE_POLICY_FORBIDS` with the scenario 2 advice ("`db sign` cannot adopt it: if it is not empty, report it to whoever owns the database"). That is also true. The row stays deleted (`count = 0`) and the policy is not loosened.

Still stumbled on:

- **The user cannot easily find out the database's change policy, which the advice now depends on.** The message does not say what this database's policy is, though the command could read it. `migration status` stops on the same corrupt-row error. When it does run, it shows the policy only as a difference from a ref named with `--to`. A user has to read `migrations/app/refs/<ref>.json` (which may not match the database) or query `prisma.config` by hand. Saying "This database's change policy permits only migrations, so report the row to whoever owns the database" would remove the guess.
- "write a fresh marker" still says "marker" (slice 4).

## Wording a user may still stumble on, after 4c4dc93219

1. `CONTRACT.MARKER_ROW_CORRUPT` depends on a change policy that the user cannot see from the CLI in that state.
2. `CONTRACT.MARKER_MISSING` from `db verify` still says "Sign the database: prisma db sign --db <url>" on a database whose policy refuses it.
3. `MIGRATION.PRECHECK_FAILED` for a constraint with the right name on the wrong column says only that the constraint "already" exists.
