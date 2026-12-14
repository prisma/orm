# Architect review, round 1: slice-provided-apart.md

Reviewer persona: architect (naming, typology, layer placement, conceptual integrity). Read-only review of `projects/capabilities-by-database-version/slice-provided-apart.md`.

Read for this review: the design; ADR 335 in full; ADR 222 in full; the parts of ADR 330 on Early Access and of ADR 332 on the profile hash; ADR 331's scope (format version, which the design leaves unchanged); the glossary entries Capability, Adapter, Driver, Target; the rules `never-change-the-framework-domain`, `no-target-branches`, `import-validation`; the spec and plan; the deferred list; `wip/mozart/pg-reference.md` and the three maps. Checked against the code: `framework-components/src/control/database-capabilities-not-provided.ts`, `framework-components/src/shared/{capabilities,framework-components}.ts`, `sql-contract/src/{capability-providers,contract-errors}.ts`, `sql-schema-ir/src/ir/sql-schema-ir.ts`, `family-sql/src/core/{control-target-descriptor.ts,diff/database-capabilities-not-provided.ts}`, `contract-ts/src/{contract-types,contract-lowering,build-contract}.ts`, `contract-psl/src/{provider,sources-given-no-capabilities}.ts`, PostgreSQL's `server-version*.ts`, `database-capabilities-not-provided.ts`, `postgres-database-schema-node.ts`, `runner.ts`, `exports/control.ts`, facade `contract-capabilities.ts`, `required-capabilities-list.ts`, `contract-entry-nodes.ts`, `define-config.ts`, `required-capabilities-not-listed.ts`, both `prisma-tables.config.ts`, SQLite's `diff-database-schema.ts` and `runner.ts`, MariaDB's driver package, and the docs that mention the adapter's fixed list.

Where a map was wrong I say so. One map claim I checked and found wrong: the Mongo/framework map says PostgreSQL's runner does not pass the hook to its post-apply verification. It does, through `family.verifySchema` (`postgres/1-target/src/core/migrations/runner.ts` ~278), so decision 8's "as PostgreSQL's path does" for SQLite's `diff-database-schema.ts` is correct.

## Findings

### A01. The contract's type still adds what the target and adapter provide

**What is wrong.** Decision 1 removes four additions, all at the value level. A fifth addition is at the type level: `DerivedCapabilities` in `packages/2-sql-family/2-authoring/contract-ts/src/contract-types.ts` (~99-120) types a contract's `requiredCapabilities` as the union of the target pack's keys, the adapter contribution's keys and the definition's keys. Its comment says it joins them "as `prisma contract emit` and the build join them". The input type that feeds it, `adapter?: Partial<CapabilityContributor>` (`contract-dsl.ts` ~2222, `CapabilityContributor` in `contract-definition.ts` ~330), also stays.

**Why it matters.** Goal 1 is that no code adds a provided capability to a required list. After the slice the value is the author's list while the type can still claim more. Today the MySQL, MariaDB and SQLite target packs declare `[]` and the design removes the adapter contributions' `capabilities`, so the type happens to add nothing. That is the same convention-not-guarantee the design's "Why" section says it is removing. A target pack that declares a key would make the contract type offer a method whose capability the stored contract does not list, which the runtime then refuses.

**Fix.** Add to decision 1: `DerivedCapabilities` becomes the definition's keys alone (`DefinitionRequiredCapabilities`), `ExtractPackCapabilities` and `DefinitionAdapter` go if nothing else uses them, `CapabilityContributor` and the `capabilities` member of the lowering input's `adapter` are removed (it keeps `types`), and a type test shows that a target pack and adapter that declare keys add nothing to the contract's type. Add it to acceptance criterion 1.

### A02. On SQLite the "database version" is the library in the process, and the framework's wording assumes a server

**What is wrong.** Decision 6 reads `sqlite_version()`, and decision 7 says "No framework type or wording changes". But SQLite has no server: the version is that of the SQLite library linked into whichever process opens the file (Node's bundled copy, or a system copy when Node is built with `--shared-sqlite`). Signing therefore checks the library of the process that runs `prisma db sign`, not the one the application runs. The framework's text in `database-capabilities-not-provided.ts` also says "Check that the connection reaches a SQLite server" (`version-not-read`) and "Upgrade the database to SQLite 3.38 or later" (`older-than-supported`), which point the user at a server that does not exist. The SQLite map raised this as its first open question; the design does not answer it.

**Why it matters.** ADR 335's argument that "the signature is the one check of the database" rests on the database being one thing that every client shares. For SQLite that premise does not hold, and the design neither accepts the gap with a reason nor closes it. A user who reads "reaches a SQLite server" cannot act on it.

**Fix.** Decide and record it in decision 6 and in ADR 335: on SQLite the database's version is the version of the SQLite library in the process that signs or migrates; this is accepted because Node 24, Prisma's minimum, bundles a SQLite newer than the table's first row, so the check catches the case that matters (a Node linked to an old system SQLite). Change the `version-not-read` wording so it names no server (for example "Check that the connection reaches a {database} database, and that {query} returns its version there"), and say in decision 7 that this is a wording change to framework text and nothing else. State whether "Upgrade the database to SQLite 3.38" stays as is; I recommend it does, with the ADR's note explaining what upgrading means for SQLite.

### A03. The shape of the new tables is not specified, and the same concept would have two shapes

**What is wrong.** Decision 3 names `mysqlCapabilitiesByVersion`, `mariadbCapabilitiesByVersion` and `sqliteCapabilitiesByVersion` but not their type. PostgreSQL's is `Readonly<Record<number, DatabaseCapabilities>>` keyed by major. Decision 7's shared function takes rows `{ version, label, capabilities }`, and PostgreSQL converts its record to rows. One builder will write the new tables as records keyed `'8.4'`, another as row arrays. Decision 8's `createMysqlMigrationRunner` "takes the table as PostgreSQL's factory does" without saying which type, and the row type itself has no name or home.

**Why it matters.** "A table of what each version provides" is one concept across four targets. Two shapes for it is conceptual debt the next reader pays: the PostgreSQL target keeps a conversion that exists only because its table predates the others.

**Fix.** Name the row type and its list, for example `DatabaseCapabilitiesRow` and `CapabilitiesByVersion = readonly DatabaseCapabilitiesRow[]` (oldest first, each row holding every key of the row before it), in `@internal/sql-contract/capability-providers` beside `DatabaseCapabilities`, so target, facade and family all import it from the shared plane. Declare the three new tables in that shape. Decide PostgreSQL's table explicitly: either it moves to the same shape in this slice (the facade's `postgres15`…`postgres18` then read rows by version), or it keeps its record and the design records the conversion as known debt. I recommend moving it: the change is small and the facade exports and pin tests already name each row.

### A04. How a version is read, parsed and printed is left open

**What is wrong.** Four points two builders would decide differently:

1. **The label of the server's version.** Decision 7 gives the server version as `{ version, label }` and PostgreSQL's label as `'15.4'`. For MySQL, MariaDB and SQLite the label is not specified. If it is the raw text, a MariaDB message reads "this database runs MariaDB 10.11.6-MariaDB-1:10.11.6+maria~ubu2204".
2. **Where the parse lives.** Decision 8 says each target's hook parses `schema.serverVersion` "by decision 6", and each runner reads the version too. Whether the regular expression is written once in the family or three times is not said.
3. **Where the reader lives.** PostgreSQL has one reader in the target, `readPostgresServerVersionNumber` (`1-target/src/core/server-version-number.ts`), used by both the adapter's introspection and the runner. Decisions 6 and 8 have the adapter and the runner each run "its statement", which invites two copies of the statement per database.
4. **Comparing versions of different lengths.** "Compared part by part" does not say what happens when lengths differ, and PostgreSQL's server becomes `[major]` while rows of other targets are `[x, y]`.

**Fix.** State: each target has one reader, `read<Database>Version(driver): Promise<string | undefined>`, in `1-target/src/core/server-version-text.ts` beside the table (MariaDB uses MySQL's), called by the adapter's introspection and by the runner. The family exports one parser beside the shared comparison, returning `{ version, label } | undefined`, matching `^(\d+)\.(\d+)(?:\.(\d+))?`, with `label` the matched numbers only (`8.4.3`, `10.11.6`, `3.53.4`). Versions compare part by part with a missing part counted as 0.

### A05. Names: a server word for SQLite, a name whose meaning PostgreSQL already uses the other way, and unnamed constants

**What is wrong.**

1. `SqlSchemaIR.serverVersion` (decision 6) names a server on a node SQLite also builds, where there is none. PostgreSQL's root calls its field `serverVersionNumber` because it is `server_version_num`. The framework's own word for the concept is `DatabaseVersion` ("A version as the database reports it"), and the findings use `databaseVersion`.
2. Decision 7 names the shared table-taking function `databaseCapabilitiesNotProvidedByTable`. In PostgreSQL, `postgresDatabaseCapabilitiesNotProvidedByTable` is the wrapper that does **not** take a table (it uses PostgreSQL's fixed one), and `postgresDatabaseCapabilitiesNotProvided` is the one that does. Since PostgreSQL's functions stay (its tests "pass unchanged"), the two `…ByTable` names would mean opposite things side by side.
3. It goes in a new file, `diff/database-capabilities-by-table.ts`, beside the family's existing `diff/database-capabilities-not-provided.ts`, which already holds the hook's type and the verification code for this concept.
4. The oldest- and newest-version constants of the three new `server-version-range.ts` files are not named. ADR 222 makes the oldest one each target's source of truth for its floor, and PostgreSQL's is `POSTGRES_MIN_SERVER_VERSION`; `SQLITE_MIN_SERVER_VERSION` would again name a server.

**Fix.** Name the field `databaseVersion: string | undefined` (text as the database reports it), matching the framework's `DatabaseVersion`; the shared function's input likewise `databaseVersion`. Name the shared function `databaseCapabilitiesNotProvidedByVersion` (it compares against a table of versions) and put it in the existing `diff/database-capabilities-not-provided.ts`; or, if `ByTable` is kept, rename PostgreSQL's wrapper in the same change. Name the constants: `MYSQL_MIN_SERVER_VERSION` / `MYSQL_NEWEST_VERSION`, `MARIADB_MIN_SERVER_VERSION` / `MARIADB_NEWEST_VERSION`, `SQLITE_MIN_VERSION` / `SQLITE_NEWEST_VERSION`, with their types (PostgreSQL's minimum is the string `'15'`).

### A06. "No release-candidate default" and "the same types as PostgreSQL's" contradict each other

**What is wrong.** Decision 9 says these packages get "the state PostgreSQL reaches at 8.0, not its stopgap". It also says `defineConfig` takes the contract entry "with the same types as PostgreSQL's `ContractEntry`". PostgreSQL's types are the stopgap's: `PostgresContractEntry.requiredCapabilities` is optional, and `contract` accepts any `string`, including a bare `.prisma` path. Decision 9 does not say whether `defineContract`'s `requiredCapabilities` is required or optional in the type. And "refused with the same message as PostgreSQL's refusal" has no PostgreSQL precedent for a bare `.prisma` path or a ready source with no list: PostgreSQL defaults those and warns, so there is no `where` text to copy.

**Why it matters.** Two builders would produce different public types. A refusal that the type system could make at compile time would only happen at run time.

**Fix.** State the types: a Prisma schema entry is `{ path; requiredCapabilities: RequiredCapabilities }` with the list required; a bare string is accepted only when it ends in `.ts` (`${string}.ts`); `defineContract`'s `requiredCapabilities` is required. Keep the run-time refusals for JavaScript callers and write out each `where` text: for the entry, PostgreSQL's (`beside the contract path '…' in the config`); for a bare path and for a ready source, the exact sentences. Acceptance criterion 6 then names a type test as well as the run-time refusals.

### A07. A permanent refusal rests on a mechanism documented as temporary

**What is wrong.** Decision 9 finds a ready `prismaContract(...)` built with no list through `rebuildOfSourceGivenNoCapabilities`. That record (`contract-psl/src/sources-given-no-capabilities.ts`) is marked "Prisma 8.0 removes it", and decision 2 keeps that mark. When it goes at 8.0, the MySQL, MariaDB and SQLite refusal of such a source goes with it, and the source silently writes an empty list (decision 1 makes an undefined option an empty list). The non-PostgreSQL facades also never call the `rebuild` function they would be reading; they only need to know the list was missing.

**Why it matters.** The 8.0 removal is done by searching for the phrase "Prisma 8.0 removes it" (plan, "Before 8.0"). A reader removing the record has no way to see that three facades depend on it for a rule that must outlive it.

**Fix.** Say what replaces the record at 8.0: `prismaContract` and `prisma7Contract` refuse a missing list themselves through `requiredCapabilitiesFor` (now in `@internal/sql-contract`), and the three facades' refusal of a ready source moves there. Add that line to the plan's "Before 8.0" list, and give the record's doc comment the non-PostgreSQL use so the removal cannot miss it.

### A08. Fields and helpers that nothing reads after decision 1, and the framework files it touches

**What is wrong.** After decision 1, nothing reads the `capabilities` of a control descriptor or of a target pack ref (`PackRefBase` extends `ComponentMetadata`). The design still requires every control descriptor to declare `capabilities: []`, which then guards nothing: a control descriptor could declare `['db.returning']` with no effect, and the type would allow it. `unionCapabilityKeys` in `framework-components/src/shared/capabilities.ts` loses every caller except possibly `buildContract`'s de-duplication, and the design does not say whether it stays. The repository rule asks that a framework change name every framework file and type it touches; decision 1 names most writers but not `shared/capabilities.ts`, `exports/components.ts` or the pack-ref types.

**Why it matters.** A field every target must set to a value no code reads tells a fresh contributor that it matters. The new doc comment ("a control descriptor declares none") would be a convention again, which is what the slice sets out to remove.

**Fix.** Either bar the field by type on control descriptors and pack refs, as `ExtensionPackRef` and `ExtensionDescriptor` already do (`capabilities?: never`), so "a control descriptor declares none" is structural and the per-target `[]` overrides and their tests go; or drop the requirement to declare `[]` and say the field is unread there. I recommend the type bar; it narrows types like the rest of decision 1. Say that `unionCapabilityKeys` is removed and `buildContract` de-duplicates with a `Set`. List every framework file and export touched in decision 1.

### A09. Decision 12 describes Prisma's own tables on databases that have none, and leaves SQLite's list open

**What is wrong.** Decision 12 says each target's Prisma-tables contract space (`prisma-tables.config.ts` in the adapter) lists its capabilities. Only PostgreSQL and SQLite have one; the MySQL and MariaDB packages have no `prisma-tables.config.ts` and no contract space. For SQLite it says the list "may be none", without deciding. SQLite's `contract.prisma` uses no `@@check` and no scalar list, so it needs no key, and the config must then pass `requiredCapabilities: []` explicitly, which ADR 335's "a list that is written must not be empty" otherwise forbids. Decision 12 also re-emits the space's snapshot, while decision 13 says snapshots are history and keep their lists.

**Fix.** Rewrite decision 12 for SQLite only: its `prisma-tables.config.ts` passes `requiredCapabilities: []` to `prismaContract`, which does not validate it; ADR 335 notes that a contract space Prisma ships may require nothing, and that the runner's older-than-supported check still protects it (the tables need 3.38). Say MySQL and MariaDB have no such space. Say whether SQLite's `create_prisma_tables` snapshot is re-emitted (it is Prisma's own and its destination contract changes) and state that this is the exception to decision 13's rule.

### A10. What `init` shares and what it copies is not settled

**What is wrong.** Decision 10 moves `RequiredCapabilitiesList` to `@internal/family-sql/required-capabilities-list`. The same PostgreSQL file also holds `exportOf` and `CapabilityListModuleExports`, which `contract-entry-nodes.ts` imports. The entry classes `TypeScriptContractEntry` and `PrismaSchemaContractEntry` differ between databases only by the config module, yet MySQL and SQLite are told to do "as PostgreSQL's `contract-entry-nodes.ts` does", which reads as copying. The new entry point also needs a plane in `architecture.config.json`.

**Fix.** Move the whole file (`RequiredCapabilitiesList`, `exportOf`, `CapabilityListModuleExports`) and the two entry classes, parameterised by the config module, to the family; or state that each facade copies the entry classes, and why. Name the plane of the new entry point.

### A11. MariaDB's driver list and the compile-time check through MySQL's shared factory

**What is wrong.** MariaDB's driver is MySQL's (`2-mariadb/3-driver` wraps `createMysqlRuntimeDriverDescriptor`, and the instance is `MysqlDriver`). Decision 3's table gives MariaDB its own `mariadbDriverCapabilities` in its driver package's `src/core/capabilities.ts`. If that is a separate literal, it can drift from the list the shared factory puts on the instance; if it is MySQL's constant, the rule against re-exporting outside `exports/` applies. Decision 11 says `MysqlStackProvides` and `MariadbStackProvides` are built "exactly as" PostgreSQL's, but the MySQL client factory is generic over the target and receives the adapter and driver typed broadly (`9-facade/src/runtime/mysql.ts` ~241-251), so the concrete types cannot reach the check without a change to that factory's type parameters.

**Fix.** State that the MariaDB facade's `mariadbDriver` is MySQL's driver list, imported from `@internal/driver-mysql/capabilities`, with no MariaDB driver constant; or that MariaDB's driver package exports it from `exports/capabilities.ts`. State that `createMysqlClient`'s factory gains type parameters for the runtime adapter and driver descriptors, which `mysql()` and `mariadb()` fill.

### A12. The SQLite floor contradicts ADR 222's rule that a floor is a version the tests run

**What is wrong.** ADR 222: "the supported floor for each dependency is a version our tests run against", and "A declared floor must never claim broader compatibility than our own test infrastructure actually exercises". MySQL 8.4 and MariaDB 10.11 meet it. SQLite 3.38 does not: CI runs Node 24.22, which bundles SQLite 3.53. Decision 14 adds the floors to ADR 222 without saying this.

**Why it matters.** A decision that departs from a recorded decision must say so. Here the departure is reasonable (a floor at the tested 3.53 would refuse Node 24.0's bundled SQLite), but it must be written down.

**Fix.** In decision 4 and in the ADR 222 edit, say that the SQLite floor is not run by the tests, why (it is the version Prisma's own tables need, below every bundled SQLite of a supported Node), and that the packages are Early Access, so this is a gap to close before General Availability, as ADR 222 already says for MongoDB.

### A13. ADR 335's sentence about a function per version is dropped without a word

**What is wrong.** ADR 335's "Other targets" consequence ends: "A target whose features arrive in patch releases exports a function that returns a version's list in place of a name per version." SQLite's features arrive in minor releases (3.24, 3.35, 3.38), the case that sentence was written for, and the SQLite map raised it. Decision 5 chooses a name per row (`sqlite3_38`) and decision 14 replaces the paragraph that holds the sentence.

**Fix.** Say in decision 5 why names per row fit SQLite (one row today; a new row is added only when a feature needs it, so the list of names stays short), and say in decision 14 whether the sentence is removed or kept for a future target.

### A14. Whether the adapter's list is emptied or removed

**What is wrong.** Decision 3 keeps each adapter's `capabilities.ts` as an empty frozen list carried by its runtime profile. Decision 13 tells users to "replace imports of the removed adapter lists (`mysqlAdapterCapabilities`, …)". PostgreSQL keeps `postgresAdapterCapabilities = []` exported only as a release-candidate import path, which these Early Access packages do not need.

**Fix.** State: the public exports `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed (recorded in each `api-breaks.json`); each adapter keeps an internal empty list for its runtime profile.

### A15. Docs made false by this slice that decision 14 does not list

**What is wrong.** Decision 14 lists ADR 335, ADR 222, the glossary's Capability entry, `docs/reference/capabilities.md`, the facade READMEs and the error reference. These also state that MySQL, MariaDB and SQLite take a fixed list from the adapter, and become false:

- glossary, entry "Adapter" ("The other databases' adapters still declare a fixed list");
- `docs/architecture docs/subsystems/5. Adapters & Targets.md` (~183, ~266, ~393, ~408, ~431);
- `docs/architecture docs/subsystems/4. Runtime & Middleware Framework.md` (~906);
- `docs/architecture docs/subsystems/1. Data Contract.md` (~411);
- `docs/architecture docs/patterns/capability-gating.md` (~10);
- `docs/reference/extensions-glossary.md` (~60);
- the doc comment of `ConnectionCapabilities` in `sql-contract/src/capability-providers.ts` ("or on MySQL, MariaDB and SQLite its adapter");
- `packages/3-targets/sqlite/2-adapter/README.md` and the MySQL and MariaDB adapter READMEs;
- `deferred.md`, entry "A driver instance that does not declare its capabilities", whose last sentence this slice resolves.

**Fix.** Add them to decision 14.

### A16. Two phrasings that leave the builder to decide

**What is wrong.**

1. Decision 4: "The building session greps for each before removing it; a key with a reader stays in its row." I checked: outside tests, `db.limit`, `db.orderBy`, `db.foreignKeys` and `db.enums` appear only in the three adapter lists (and in doc comments). The removal can be stated as settled.
2. Decision 9: `requiredCapabilitiesFor` throws "through the SQL family's own error helper". The helper is `contractError` in `sql-contract/src/contract-errors.ts`, which already lists `CONTRACT.ARGUMENT_INVALID`.

**Fix.** State both as facts.

### A17. A new refusal for MySQL-compatible services that report 8.0

**What is wrong.** Services that report a MySQL 8.0 version text, such as Aurora MySQL 3 (`8.0.mysql_aurora…`), TiDB (`8.0.11-TiDB-…`) and Vitess (`8.0.x-Vitess`), parse to `[8, 0]`, older than the first row, so `db sign`, `db migrate`, `db update` and `db init` start refusing them. The README already says "MySQL 8.4 and later", so this follows the stated support, but the design and the upgrade instructions do not mention it.

**Fix.** Add one line to decision 13's upgrade instructions and to ADR 335's consequences: a MySQL server, or a service reporting a version, older than 8.4 is now refused by signing and the migration commands.

## What is sound

- Removing the additions instead of relying on every component to declare nothing fixes the defect where it lives. It removes code and narrows types, and the design says plainly that it changes the framework domain and needs the operator.
- The shared comparison goes to the SQL family, not the framework: the framework keeps only the finding data and its text, as ADR 335 has it. Targets call it through the family's existing hook, so no code branches on the target.
- Who declares what (decision 3) matches ADR 335 and the glossary: the target's table for the database's version, the driver for the connection, the adapter nothing.
- Refusing a missing list at once on these Early Access packages, instead of building a stopgap to remove within weeks, is what ADR 330 allows.
- The stored format, format version and hash rules are untouched, consistent with ADR 331 and ADR 332; only lists and profile hashes change.
- Putting the version on the introspected tree and carrying it through SQLite's rebuilt roots follows PostgreSQL, and keeping it out of `isEqualTo` and `children()` keeps it out of the schema diff.
- The ADR 335 sentence about reading the version "never from display text" is changed openly, with the reason.
- MongoDB's non-goal is argued from the code: nothing declares or reads a MongoDB capability, so it already meets goal 1.
- Export names (`mysql8_4`, `mariadb10_11`, `sqlite3_38`, `mysqlDriver`, `sqliteDriver`) follow PostgreSQL's pattern, and the underscore is justified.

## Verdict

Not satisfied. A01 leaves a path by which a provided capability still reaches the contract's type, so goal 1 is not met as written. A02 to A07 are places where two builders would build different things, or where a decision rests on a premise that does not hold for SQLite. The rest are smaller corrections.
