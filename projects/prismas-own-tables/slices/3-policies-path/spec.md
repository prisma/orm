# Slice 3: commands read the database's config on its own

Part of [the plan](../../plan.md). Read [ADR 320](../../../../docs/architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md) (the policies), [ADR 021](../../../../docs/architecture%20docs/adrs/ADR%20021%20-%20Contract%20Signature%20Storage.md) (the marker and `prisma.config`), and slice 2's [spec](../2-postgres-signatures-config/spec.md) first. The design is strong guidance and our best effort, not a fixed specification. Its purpose is fixed: before `8.0.0`, the framework reads and checks a database's policies as the database's, not as a field of one space's marker, so no target has to present them as one. Where the code shows the mechanism wrong, say so with evidence.

## Where it stands today

The framework reads the policies from the application space's marker record, as `meta.policies` (`databasePoliciesOf(marker)` in `framework-components/src/control/database-policies.ts`). On SQLite, MySQL, MariaDB and MongoDB that is where they are stored. On PostgreSQL they are in `prisma.config`, and the adapter joins that table onto the application's row of `prisma.signatures` and presents its value as `meta.policies`. That has three effects:

- A PostgreSQL database with no application row in `prisma.signatures` reads as having the default policies, whatever `prisma.config` records, because the join has no row to hang off.
- Every marker read on PostgreSQL reads `prisma.config`, so `db verify`, which does not use the policies, needs `SELECT` on it, and fails with `CONTRACT.MARKER_READ_FAILED` without it.
- Messages name the marker: corrupt policies say "correct meta.policies in the marker" and name `prisma.signatures`; refusals say "The marker records change: migrate".

## What is true when this slice is done

1. **The family instance reads the database's config on its own.** `ControlFamilyInstance` gains `readDatabaseConfig({ driver })`, which returns one record for the whole database. (Signatures are read separately, per contract space, with `readMarker` and `readAllMarkers`; the config is not per space.) The record has one field today, `policies`: the value the database records, or none. A per-database setting added later becomes another field of this record, not another method every family implements; ADR 320 expects such settings ("other kinds of change control later"). The framework parses `policies`, as today: it owns the stored form, the parser and the defaults (ADR 320). Each target reads the record from its own storage:
   - PostgreSQL: the row of `prisma.config`, whatever `prisma.signatures` holds.
   - SQLite, MySQL, MariaDB, MongoDB: built from the application space's marker, whose `meta.policies` holds the policies, until slice 5 moves them. The interface does not change when it does.
2. **Marker reads no longer carry the config.** `readMarker` and `readAllMarkers` return signatures only; on PostgreSQL they no longer read `prisma.config`. So `db verify` and every other command that does not use the policies needs no access to `prisma.config`.
3. **Every reader of the policies reads them from the config record:** `db migrate`, `db migrate --show`, `db update`, `db sign`, `migration status`, the runner's check under its lock (SQL family's `checkDatabasePoliciesHeld`, MongoDB's `checkDatabasePolicies`), and `db sign`'s check in `signSpaces`. `databasePoliciesOf` takes the config record, not a marker.
4. **A database with no application signature still has its policies.** On PostgreSQL, `config` is read whether or not `signatures` has an application row. On the other targets nothing changes: a database with no application marker records no policies, so adopting one with `db sign` is never refused (ADR 320). So the corrupt-signature error's recovery (delete the row, then `db sign`) is refused on a PostgreSQL database whose change policy does not permit `reconcile`. The refusal stays: a deleted row must not loosen the database's policy. That `db sign` refusal (`MIGRATION.CHANGE_POLICY_FORBIDS`) already says the policy does not permit signing; the corrupt-signature error's advice (`CONTRACT.MARKER_ROW_CORRUPT`) adds that `db sign` needs a change policy that permits `reconcile`, and to report the row to whoever owns the database when it does not. Neither offers `--force` (ADR 332).
5. **Messages name where the policies are recorded.** The family instance gives a `databaseConfigLocation` for messages beside `markerLocation`: "the table prisma.config" on PostgreSQL, so nobody reads it as the project's `prisma.config.ts` file, the application space's marker (with its table or collection) elsewhere. Corrupt policies get an error of their own, not the marker's, saying which location to correct. A role that may not read `prisma.config`, or that row-level security applies to on it, gets that error too, naming the policies, not "the contract marker". Refusals say "The database records change: migrate", not "The marker records".
6. **On PostgreSQL the `config` row has one writer.** Policies written with a run still reach the writer through `MarkerDestination.databasePolicies` on the application space's marker write, because MongoDB, which has no transaction around a run, must write them in the same guarded write as the application marker (ADR 320). A run that changes only the policies writes no marker, so each SQL adapter has `recordDatabasePolicies` for it, called by its runner through the SQL family instance. On PostgreSQL that method is the only code outside the Prisma space's migrations that writes `config`. On SQLite, MySQL and MariaDB it sets the application marker's `meta.policies`, which the marker write also sets; those two writers of one field stay until slice 5 gives those targets a config table. MongoDB has no such method: its policies-only write is its guarded marker write. `RECORD_DATABASE_POLICIES_SQL` is no longer exported.
7. **The decision records say what the code does.** ADR 320 loses its sentence about the adapter presenting `prisma.config` as `meta.policies` and its note about a database with no application row; ADR 021's security section says only commands that read the policies need `SELECT` on `prisma.config`. The error reference documents the new error codes.

## The framework change

This changes framework interfaces, which the repository allows only to name a concept the framework already defines. The policies are one: ADR 320 gives the framework their stored form, parser, comparison and defaults, and every family means the same by them. Files touched in `packages/1-framework`:

- `1-core/framework-components/src/control/control-instances.ts`: `readDatabaseConfig` and `databaseConfigLocation` on `ControlFamilyInstance`; `readMarker`/`readAllMarkers` documented as signatures only.
- `1-core/framework-components/src/control/`: the type of the database's config record (`DatabaseConfigRecord`, its one field `policies`).
- `1-core/framework-components/src/control/database-policies.ts`: `databasePoliciesOf` and `compareMarkerDatabasePolicies` take the recorded value; the corrupt-policies text names the location.
- `1-core/framework-components/src/control/marker-destination.ts`: the documentation of `databasePolicies` says where it is written.
- `1-core/errors/src/execution.ts`: the corrupt-policies and unreadable-policies errors, with their own codes.
- `3-tooling/cli/src/control-api/operations/` (`database-policies.ts`, `migrate.ts`, `migrate-show.ts`, `db-run.ts`, `db-sign.ts`), `3-tooling/cli/src/orm/migration/status.ts` and `status-findings.ts`, `3-tooling/cli/src/utils/policy-errors.ts`: read through the new method; messages.

- Also in the command-line tool, carrying the same concept and adding none: `3-tooling/cli/src/control-api/types.ts`, `client.ts` and `testing/fixture-client.ts` (`ControlClient` gains `readDatabaseConfig()`, which the commands call), `contract-space-aggregate-loader.ts`, `commands/json/schemas.ts`, `orm/migrate.ts`, `orm/db/sign.ts`, `control-operation-results.ts`; and `framework-components/src/exports/control.ts`, which exports the record's type.

`ControlFamilyInstance` gains a required member, so code that implements it outside this repository breaks; the break is recorded. In this repository only the SQL and MongoDB families implement it.

## Error codes

The codes say "database policies", the framework's name for the concept (`DatabasePolicies`), so they are not read as the row-level-security policies of `CONTRACT.POLICY_INVALID`.

- Corrupt policies: a new code, `CONTRACT.DATABASE_POLICIES_CORRUPT`, in place of `CONTRACT.MARKER_ROW_CORRUPT` for this case. `MARKER_ROW_CORRUPT` keeps meaning a marker row that cannot be decoded, whose advice (delete the row and sign again) is wrong for the policies.
- Policies that cannot be read: a new code, `CONTRACT.DATABASE_POLICIES_READ_FAILED`, in place of `CONTRACT.MARKER_READ_FAILED` for `prisma.config`.

Both are new codes before `8.0.0`, so no release has to keep the old meaning. The rename of the other "marker" codes stays in slice 4.

## Out of scope

- Moving the other targets' policies out of the marker (slice 5).
- Renaming "marker" to "signature" in the other codes and messages (slice 4).
- The SQL family's `parseMeta` reads a `meta` column that is not valid JSON as empty, so garbled policies on SQLite or MySQL read as the defaults rather than as corrupt. It is worth fixing; it is a separate defect, recorded for slice 5, which replaces that storage.

## How it is checked

- Unit tests of each command's policy read through the new method, on every target.
- PostgreSQL integration tests: a database with a `config` row and no application signature is refused by `db update` under `change: migrate`; `db verify` passes for a role with `SELECT` on `prisma.signatures` only; a role without `SELECT` on `prisma.config` gets `CONTRACT.DATABASE_POLICIES_READ_FAILED` from `db migrate`; corrupt `config` gets `CONTRACT.DATABASE_POLICIES_CORRUPT` naming `prisma.config`; the runner's check under its lock still catches a policy change mid-run.
- The existing policy tests on SQLite, MySQL and MongoDB pass unchanged apart from message text.

## Alternatives considered

- **Keep presenting the policies as `meta.policies` (today's design).** Rejected: the field does not exist on PostgreSQL, a database with no application row loses its policies, and every marker read needs access to `config`.
- **One read method per setting (`readDatabasePolicies`).** The first form of this design. Rejected: every later per-database setting would add a method every family implements, and the reads would not match the storage, which is one config record per database beside one signature per space.
- **A separate write method for the policies on the framework's family interface.** Not done (the SQL family has one for a run that changes only the policies; see point 6): MongoDB has no transaction around a run, so its policies must be written in the same guarded write as the application marker, and that write already carries them in `MarkerDestination`. A separate method would leave MongoDB's write split or special-cased.
- **Read the policies in the target adapter and have the CLI call the adapter directly.** Rejected: the CLI reaches databases only through the family instance, and the runner's check under its lock is family code.
