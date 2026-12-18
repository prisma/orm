# Slice: remove the warnings for a contract that leaves out its connection's capabilities

Replaces slice 6 ([slice-connection-capabilities-left-out.md](slice-connection-capabilities-left-out.md), merged in prisma/orm#31471) and the planned slice 7.

## Why

Slice 6 added two warnings for a contract that requires no `conn.` capability: `CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED` when a command loads the contract source (`prisma contract emit`), and `CONTRACT.CAPABILITIES_NOT_REQUIRED` once per client when the client's runtime is created and its driver provides a `conn.` key the contract does not require. Slice 7 was to add a way to quiet them for an author who leaves the connection's capabilities out on purpose.

Its motivating case was wrong. A transaction-mode pooler (PgBouncer's transaction mode, Supabase's port 6543, the pooled address of Prisma Postgres) gives a client one server connection for the whole of a transaction, so interactive transactions work behind it; such a pooler breaks session state, such as prepared statements and `SET`. Only statement-mode pooling disallows multi-statement transactions. The remaining cases for leaving the driver's list out on purpose are rare, and every way to quiet the warnings adds state to the contract or the client.

The warnings are also not needed. A contract without the driver's list already tells its author at the point of use: calling `transaction()` is a type error when the contract's type is known, and otherwise refused with "`transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. To enable it, add `conn.interactiveTransactions` to your contract's required capabilities." `prisma orm init` writes the driver's list into every new project. And a start-up log is the wrong place for a fault in how the contract was written.

## What changes

1. Both warnings are removed, with their codes, their wording, their tests and every doc that describes them. `CONTRACT.CAPABILITIES_NOT_PROVIDED` (the contract requires a `conn.` key the client's connection lacks) stays: that feature would fail.
2. Code that exists only for those warnings is removed: the SQL family's `connection-capabilities` module and its public export path `@prisma/orm-family-sql/family/connection-capabilities`, the `CapabilityListPlace` kinds and value set, and the facades' wiring of the driver list's name into the warning. Where slice 6 changed a shared shape to serve the warning, such as MySQL's `capabilityLists: { newestVersion, driver }` in place of the ordered `requiredCapabilityLists`, it goes back unless something else now relies on it; a reverted break also drops its record in `api-breaks.json`. Nothing slice 6 added is in a release: it merged after 8.0.0-rc.29 was published.
3. Docs:
   - The capabilities decision record drops the section on these warnings. It says a contract that leaves out the connection's capabilities is told at the point of use, by the type error and the feature-unavailable refusal, and lists the warnings under alternatives with the reason above.
   - The claim that a transaction-mode pooler cannot hold a transaction open is corrected everywhere. The rule is that the author includes the list for their connection path; for every path Prisma supports today, including a transaction-mode pooler, that is the driver's list. Statement-mode pooling is the example of a path that provides no interactive transactions, and Prisma supplies no list for it.
   - The error reference, the subsystem docs, the PostgreSQL, Supabase and runtime READMEs and the Prisma 8 skill drop what they say about the warnings.
   - The pending upgrade instructions slice 6 added are deleted, since nothing they describe ships.
4. The MySQL, MariaDB and SQLite clients refuse `transaction()` for a contract that does not require `conn.interactiveTransactions`, as the PostgreSQL clients already do: `ORM.CAPABILITY_MISSING` with the feature-unavailable message, before a connection is taken, and a type error when the contract's type is known. It belongs here because that refusal is what replaces the warnings: with them gone, it is how an author learns the driver's list is missing. ADR 335 already promised it on every SQL database, but only PostgreSQL had it. The test contracts that call `transaction()` on those databases now require the capability, and a pending upgrade instruction says what applications and extensions change.
5. The plan: slice 6 is replaced by this slice, and slice 7 is dropped.

Two things slice 6 added stay, because they serve more than the removed warnings:

- The runtime option that says whether a runtime reports the capabilities its connection lacks, renamed `reportsCapabilitiesNotProvided` to match `warnOfCapabilitiesNotProvided`, and `postgresServerless`'s use of it. It makes `postgresServerless` give `CONTRACT.CAPABILITIES_NOT_PROVIDED` once per client. Without it, a `connect()` per request would log that warning on every request.
- `besideTheContractPath` and the `path` parameter of `requiredCapabilitiesBesideSchemaFor`. The refusals of an empty list beside a schema path, in every SQL database's config, and the Prisma schema interpreter's refusal of a list written twice use them, so the phrase is written once.

## Acceptance criteria

- AC1: `prisma contract emit` on a contract that requires no `conn.` key prints no warning, on PostgreSQL, MySQL, MariaDB and SQLite.
- AC2: Creating a client whose driver provides a `conn.` key the contract does not require logs nothing, including `postgresServerless` across several `connect()` calls.
- AC3: A contract that requires a `conn.` key the client's connection lacks still logs `CONTRACT.CAPABILITIES_NOT_PROVIDED`, once per client, including `postgresServerless` across several `connect()` calls.
- AC4: On PostgreSQL, calling `transaction()` on a client whose contract lacks `conn.interactiveTransactions` is still refused with the feature-unavailable message, and is a type error with a typed contract.
- AC4b: On MySQL, MariaDB and SQLite, calling `transaction()` on a client whose contract lacks `conn.interactiveTransactions` is refused with `ORM.CAPABILITY_MISSING` and the same message, before a connection is taken, and is a type error with a typed contract; a contract that lists the driver's capabilities still runs transactions.
- AC5: No source, doc, skill or test names `CONTRACT.CONNECTION_CAPABILITIES_NOT_LISTED`, `CONTRACT.CAPABILITIES_NOT_REQUIRED` or the removed export path, except the decision record's alternatives.
- AC6: No doc says a transaction-mode pooler cannot hold a transaction.
- AC7: API compatibility against 8.0.0-rc.29 passes with no record for anything this slice removes.
