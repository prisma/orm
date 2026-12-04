# Deferred: capabilities by database version

Work this project found and did not do. Each item says what is wrong today and what done looks like.

## Docs that still describe capabilities as negotiated when the client connects

ADR 335 decides that a contract lists the capabilities it requires, that signing checks the database, and that the client checks only its connection. These files still say an adapter reports or negotiates capabilities at connect time, or show a PostgreSQL contract or config with no `requiredCapabilities`. Each needs its body edited in place to say what is true now.

- Decision records: ADR 010, 016, 105, 114, 115, 116, 117, 118, 123, 157, 202, 210, 252, 261, 313.
- Subsystem docs: `3. Query Lanes.md`, `6. Ecosystem Extensions & Packs.md`, and the parts of `5. Adapters & Targets.md` outside "Adapter capabilities and discovery". In `5. Adapters & Targets.md` that includes the lines that say extension packs add capability flags, the glossary and startup diagram that show the adapter advertising and negotiating capabilities, and example capabilities that are in no list (`transactionalDDL`, `savepoints`).

## A contract source given no capabilities is not refused

A config built without the PostgreSQL package's `defineConfig` that forgets `requiredCapabilities` in the source options, or gives an empty list, emits a contract with no capabilities, and nothing refuses it. Refusing it needs the SQL family to know that a target expects some. Done is a refusal at emit that names the missing option.

## What the ORM client does without interactive transactions

A contract that does not list `sql.interactiveTransactions` gets a refusal from `db.transaction(...)`. The ORM client's own implicit transactions for writes that take several statements, and `connection().transaction()`, are not refused. No driver without interactive transactions exists yet. Done, with the first such driver, is a decision and a refusal or a documented non-atomic behaviour.

## `init` writes the newest version, not the server's

`init` writes the newest PostgreSQL version's list into a new project, because `--probe-db` is optional and runs after the files are written and the driver installed. All four versions' lists are equal today. When they differ, a user on an older server gets a refusal at signing that names the capabilities to remove. Done is `init` writing the list for the server's version when `--probe-db` is given, which needs the probe to run before the config is written or the config to be rewritten after it.

## The CLI's general advice after a drift guesses the workflow

After `db verify` or `db sign` finds a database that differs from the contract (a missing table, a wrong column type), the CLI suggests `db update` or changing the contract to describe the database. Both guess how the project changes its database. A project that uses migrations should write a migration, and the database is not always the truth. Done is advice that follows from what the project does, or none where the CLI cannot tell.

## The database refusal travels as a schema issue

Verification reports a database that lacks capabilities as one more issue in its list of schema differences, with its own cause, and the CLI filters it out of the drift output in several places. It is a verdict on the server, not a difference in the schema. Done is a field of its own on the verification result, beside the schema issues, which the CLI and the runner read the same way.

## "Capability" also names an optional family feature

ADR 207 calls an optional method on a family instance a capability (`SchemaViewCapable`, `PslContractInferCapable`), a different concept from the capabilities a contract requires. One user-facing message carries it: `contract infer`'s refusal says "The configured family does not implement the PslContractInferCapable capability". Found in [terminology-review.md](terminology-review.md); outside this project, which is about what a contract requires.

## ADR 065's schema and the subsystem docs' older capability examples

ADR 065's "Capability schema" section and its profile hash formula describe an earlier design: a versioned schema with `schemaVersion` and enum and number values. A contract stores a sorted list of capability keys, and the profile hash is ADR 004's. `5. Adapters & Targets.md` still lists keys that exist nowhere (`join.lateral`, `index.partial` and others, in its examples after the capability list) and a "Capability stability contract" with reserved namespaces that the code does not have. Done is each describing what the code does, edited in place. Found by the review of this project's documentation; outside what this project changes.

## A driver instance that does not declare its capabilities

The compile-time check reads a driver's descriptor and the runtime check reads its instance (`SqlDriver.capabilities`, optional). A third-party driver whose descriptor declares a connection capability but whose instance does not gets a type check that passes and a warning at run time that is wrong. It is never silent, and Prisma's own drivers declare both from one constant. Making the field required would change every driver class and about 50 test files for that case, so it is left optional, and the SQL runtime README says the two must match.

## Signing does not notice a MySQL stack on a MariaDB server, or the reverse

The MySQL and MariaDB targets read the leading version numbers of `SELECT VERSION()`. A MariaDB server reports `10.11.6-MariaDB…`, which the MySQL target reads as version 10.11, newer than its newest row, so signing passes with MySQL's capabilities. Done is each target refusing a server of the other family, which needs a new kind of finding and its wording in the framework.

## MySQL, MariaDB and SQLite `init` set no `serverRequirement`

The PostgreSQL and MongoDB init contributions give `prisma orm init` the oldest supported version as `serverRequirement`, so `init --probe-db` reports a server that is too old. The MySQL, MariaDB and SQLite contributions set none, so `init` does not check their floor; the first check is at `db sign` or the first migration command. Done is each contribution reading `MYSQL_MIN_SERVER_VERSION`, `MARIADB_MIN_SERVER_VERSION` or `SQLITE_MIN_VERSION` for its `serverRequirement`, with a probe where the target has none.

## `db migrate` with nothing to apply keeps the old capability list in the signature

When the database is already at the contract's storage hash, `db migrate` applies nothing and leaves the signature as it is, even when its profile hash differs from the contract's. So a change to the required capabilities alone always needs a separate `db sign`, as the upgrade instructions say. `db migrate` records the new profile hash only when it applies a migration (`runner.ts` of each SQL target). This is behaviour every SQL target already had. Done is `db migrate` recording the contract's profile hash when it differs, with nothing to apply.

## Runtime adapters still carry an always-empty `capabilities` member

This slice moved the connection's capabilities to the drivers, so no adapter provides a capability any more. The member stays: `RuntimeAdapterDescriptor.capabilities`, `AdapterProfile.capabilities` and the `<db>AdapterCapabilities` constants (`postgresAdapterCapabilities`, `mysqlAdapterCapabilities`, `sqliteAdapterCapabilities`), each now an empty list. Removing it changes the framework's adapter interfaces, which is outside this slice's design. Done is the member removed, or ADR 335 saying why it stays.

## MySQL, MariaDB and SQLite clients do not check `conn.interactiveTransactions`

The PostgreSQL client refuses the callback form of `transaction()` when the contract does not list `conn.interactiveTransactions`: a type error through `InteractiveTransactionsListed`, and a run-time refusal through `assertInteractiveTransactionsListed` (`postgres-members.ts`, and Supabase's `supabase.ts`). The MySQL, MariaDB and SQLite clients have neither, so their `transaction()` works whatever the list holds, and the driver list in their contracts states a dependency nothing enforces. The upgrade instructions say so. Done is the same type-level and run-time check on those three clients as on PostgreSQL.

## PostgreSQL extension packs require all of `postgres15`

citext, pgvector, PostGIS and Supabase each spread the whole `postgres15` list into their contract's `requiredCapabilities`, even citext, which ships no tables. Signing checks every space's `db.` keys against the database's version, so an extension's list should state only what it uses; then a key a later release moves to a newer version row refuses only the extensions that use it. The other SQL databases' extension guide tells authors to list only what they use, and the built-in packs do not. Done is each pack listing the keys its own queries and schema use, or `[]` when it uses none.

## A refused fresh database still gets Prisma's own tables

`db init`, `db update`, `db migrate` and `db sign` first apply the target's own contract space (Prisma's tables) in a runner call of its own (`applyPrismaSpace` in the framework's CLI client, `packages/1-framework/3-tooling/cli/src/control-api/client.ts`), and only then run the application's spaces. That first run checks only the database's version, because Prisma's space requires no capability. So on a fresh PostgreSQL or SQLite database whose version lacks a key the application requires, or given a key no version provides, the command creates Prisma's tables and then refuses, and the refusal says "The failed apply changed nothing", which is false for that database. PostgreSQL has had this order since it gained the check; SQLite shows it from this slice on. MySQL and MariaDB have no such space and check first. The fix changes the order in the framework's client: check every space's database capabilities before applying Prisma's space, or apply it in the same runner call as the other spaces. Done is a refused database left without Prisma's tables, shown by a test on PostgreSQL and SQLite.
