# Slice 3: plan

The contract is in [spec.md](spec.md). Two dispatches, in order, by one implementer, each reviewed before the next starts. The orchestrator writes the decision records and the pull request text.

## Dispatch 1. The config read, below the command line

- `ControlFamilyInstance` gains `readDatabaseConfig({ driver })` and `databaseConfigLocation`; the framework gets the config record's type; `databasePoliciesOf` and `compareMarkerDatabasePolicies` take the recorded value.
- The SQL and MongoDB families implement the read. PostgreSQL reads the row of `prisma.config`; the other targets build the record from the application space's marker.
- `readMarker` and `readAllMarkers` stop reading `prisma.config` on PostgreSQL.
- The runner's checks under its lock (SQL `checkDatabasePoliciesHeld`, MongoDB `checkDatabasePolicies`) read the config record.
- PostgreSQL's `config` row has one writer, the adapter's `recordDatabasePolicies`; `RECORD_DATABASE_POLICIES_SQL` and `RELEASE_CANDIDATE_MARKER_TABLE` stop being exports if nothing outside the package needs them.
- The two new error codes, `CONTRACT.DATABASE_POLICIES_CORRUPT` and `CONTRACT.DATABASE_POLICIES_READ_FAILED`.
- Callers in the CLI are changed only as far as they must be to compile and keep their tests passing.

Checked by: unit tests of the changed files in each package; the PostgreSQL adapter and runner integration test files that cover marker reads and the policy check under the lock.

## Dispatch 2. The commands and what users read

- `db migrate`, `db migrate --show`, `db update`, `db sign`, `migration status` read the policies through `readDatabaseConfig`.
- Messages: refusals say "The database records", corrupt and unreadable policies name `databaseConfigLocation`, and the corrupt-signature advice says what `db sign` needs (spec point 4).
- The PostgreSQL integration tests the spec lists under "How it is checked".
- The error reference, API break records (`api-breaks.json`, `pnpm api:update`), upgrade instructions for extension authors who implement `ControlFamilyInstance`, the shipped skill where it quotes changed messages.

Checked by: the CLI unit test files of the changed operations; each new integration test file run alone.

## After dispatch 2

The orchestrator updates ADR 320 and ADR 021 in place, runs the drive code review on the whole diff, then manual QA ([../../manual-qa.md](../../manual-qa.md)) against a real PostgreSQL database.
