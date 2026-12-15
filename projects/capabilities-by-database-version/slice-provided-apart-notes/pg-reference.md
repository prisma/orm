# The PostgreSQL capability design (the reference every database must match)

Paths are relative to the repository root, on origin/main at 13ac47d1ea. Decision record: `docs/architecture docs/adrs/ADR 335 - A contract lists the capabilities it requires.md`.

## Who declares what

1. **Target: what each database version provides.** `packages/3-targets/postgres/1-target/src/core/server-version.ts` holds `postgresCapabilitiesByVersion`, a table from each supported major version (15..18) to a frozen `as const` list of `db.` keys, typed `DatabaseCapabilities`. Version range constants in `server-version-range.ts` (`POSTGRES_MIN_SERVER_VERSION`, `POSTGRES_NEWEST_VERSION`). A test pins each row as literals, and checks the first row is the minimum supported version.
2. **Driver: what its connection provides.** `packages/3-targets/postgres/3-driver/src/core/capabilities.ts`: `postgresDriverCapabilities = ['conn.interactiveTransactions']`, typed `ConnectionCapabilities`. The runtime driver descriptor and instance carry it (`descriptor-meta.ts`, `exports/runtime.ts`).
3. **Adapter: nothing.** `postgresAdapterCapabilities = []`. Runtime adapter profile carries the empty list.
4. **Control descriptors (target, adapter, driver): `capabilities: []`.** They migrate the database; they are not the stack the application runs on. Comment in `2-adapter/src/exports/control.ts` and `3-driver/src/exports/control.ts`. The runtime target descriptor also has `capabilities: []`.

## What the author writes

5. **Facade exports the lists.** `packages/3-targets/postgres/9-facade/src/contract/contract-capabilities.ts`: `postgres15`..`postgres18` (the table's rows) and `postgresDriver` (the driver's list), exported from `@prisma/orm-postgres/contract-builder` and `@prisma/orm-postgres/config`.
6. **TypeScript contract:** facade `defineContract({ requiredCapabilities: [...postgres17, ...postgresDriver], ... })` (`contract/define-contract.ts`). Literal type flows into the contract type.
7. **Prisma schema contract:** the config's contract entry `{ path: './prisma/contract.prisma', requiredCapabilities: [...] }` (`config/define-config.ts`), passed to the SQL family's `prismaContract(..., { requiredCapabilities })`.
8. **Prisma 7 schema:** `prisma7Schema(path, { requiredCapabilities })` (`config/prisma7-schema.ts`), passed to `prisma7Contract`.
9. **Validation:** `requiredCapabilitiesFor(list, where)` refuses a list that is missing, not an array, empty, or holds a non-string, with `CONTRACT.ARGUMENT_INVALID`.
10. **Release-candidate stopgap (removed at 8.0):** a missing list gets `defaultRequiredCapabilities` (newest version + driver) and `prisma contract emit` warns once (`CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`, `config/required-capabilities-not-listed.ts`), with the line and import to add. Each declaration carries "Prisma 8.0 removes" in its doc comment.
11. **`prisma orm init`** writes the list into the new project: `default-required-capability-lists.ts` names `postgres<newest>` and `postgresDriver`; `required-capabilities-list.ts` (`RequiredCapabilitiesList`, a `TsExpression`) renders `[...postgres18, ...postgresDriver]` with its imports; `config/contract-entry-nodes.ts` writes the config entry for a Prisma schema and a Prisma 7 schema; `init/templates.ts` writes `defineContract({ requiredCapabilities: ... })` for a TypeScript contract.

## Emit

12. The facade's control descriptors declare nothing, so the framework's three additions (control stack `context.capabilities`, `buildContract` adding `definition.target`'s list, `enrichContract`) add nothing. The stored `requiredCapabilities` is exactly the author's list, sorted and de-duplicated; the profile hash is the hash of it.

## Signing (control plane)

13. The SQL family's target descriptor has an optional hook `databaseCapabilitiesNotProvided({ contract, schema })` (`packages/2-sql-family/9-family/src/core/control-target-descriptor.ts`). PostgreSQL implements it in `1-target/src/exports/control.ts` via `postgresDatabaseCapabilitiesNotProvidedByTable(contract.requiredCapabilities, schema.serverVersionNumber)` (`1-target/src/core/database-capabilities-not-provided.ts`). The introspected schema node carries the server version (`server_version_num`), read by the adapter during introspection.
14. Findings are data (framework type `DatabaseCapabilitiesNotProvided` in `packages/1-framework/1-core/framework-components/src/control/database-capabilities-not-provided.ts`): capabilities the version lacks with the first version providing each, capabilities no known version provides, server older than supported, version unreadable. The framework renders the text. Schema verification fails with `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`; `db verify` and `db sign` run it. The CLI gives no drift advice for it.
15. The migration runner (`1-target/src/core/migrations/runner.ts`) reads the version once and checks every contract space before running anything, failing with `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`.

## Client (runtime)

16. The runtime keeps the contract's list as it is. The SQL builder and ORM client offer a feature only when its key is in `contract.requiredCapabilities`.
17. Connection check: `packages/2-sql-family/5-runtime/src/stack-capabilities.ts` compares the contract's `conn.` keys with what the adapter and driver declare; warns once per runtime with `CONTRACT.CAPABILITIES_NOT_PROVIDED`; turned off with `verifyContractSignature: false`. At compile time, the facade's `PostgresStackProvides` (`9-facade/src/runtime/stack-capabilities.ts`) makes a client of a known contract type whose driver lacks a required `conn.` key a type error.
