# Architect review, round 2: slice-provided-apart.md

Reviewer persona: architect. Read-only review of the rewritten `projects/capabilities-by-database-version/slice-provided-apart.md`, against my round 1 (`design-review-architect-r1.md`) and the code.

Read again for this round: the rewritten design in full; `architecture.config.json` (plane rules, and the planes of `@internal/family-sql`'s entries, `@internal/framework-components`' entries and the PostgreSQL facade's `src/config/**` and `src/contract/**`); `sql-contract/package.json` and `capability-providers.ts`; `framework-components/src/exports/control.ts` (where `DatabaseVersion` is exported); the PostgreSQL facade's `contract-capabilities.ts`, `required-capabilities-list.ts`, `contract-entry-nodes.ts`, `define-config.ts` and `required-capabilities-not-listed.ts` (their imports); the plan's "Direction settled on 2026-11-27"; the adapters' `exports/adapter.ts`; MongoDB's `1-target/src/exports/pack.ts`.

On the coordinator's note: removing the public adapter lists is what A14 recommended, so that is not a departure. For A08 I recommended barring the member by type (`capabilities?: never`) and named removal as the alternative. The rewrite removes it. That is the stronger of the two, and I accept it: no member at all means nothing can declare one, and the only readers (the connection check) see it on the runtime adapter and driver descriptor types, where it now lives.

## Round 1 findings

| Finding | Status | Where |
| --- | --- | --- |
| A01, the type-level addition | Resolved | "Why", item 5; decision 1, "Removed from the SQL family" (`DerivedCapabilities`, `CapabilityContributor`, `ContractInput.adapter`); acceptance criterion 2 |
| A02, SQLite has no server | Resolved | Decision 6, "SQLite's version is the library's"; decision 7, "One framework wording change"; decision 16, ADR 335 |
| A03, shape of the tables | Resolved, with a new problem (A2-02, A2-03) | Decision 4 |
| A04, reading, parsing, label, comparison | Resolved | Decision 6 (reader, parser, label table); decision 7 (missing part counts as 0) |
| A05, names | Resolved, one asymmetry left (A2-07) | Decision 6 (`databaseVersion`); decision 7 (`databaseCapabilitiesNotProvidedByVersion` in the existing file); decision 5 (constants) |
| A06, types and refusal messages | Resolved, one gap left (A2-05) | Decisions 9 and 10 |
| A07, refusal resting on a temporary record | Resolved | Non-goals (no ready `ContractConfig` for these three); decision 2 ("Only PostgreSQL uses the record") |
| A08, unread fields and helpers | Resolved | Decision 1 (`ComponentMetadata.capabilities` removed, member moves to runtime adapter and driver descriptors; `unionCapabilityKeys` removed; files listed) |
| A09, Prisma's own tables | Resolved | Decision 13 |
| A10, what `init` shares | Partly: the sharing is settled, but the new entry point is in the wrong plane (A2-01) | Decision 11 |
| A11, MariaDB's driver list and the shared client factory | Resolved | Decision 3 (MariaDB exports MySQL's list); decision 12 (type parameters on `createMysqlClient`) |
| A12, SQLite floor and ADR 222 | Resolved | Decision 5, paragraph on the SQLite floor; decision 16, ADR 222 |
| A13, ADR 335's function-per-version sentence | Resolved | Decision 5, last paragraph |
| A14, adapter lists emptied or removed | Resolved, one hedge left (A2-08) | Decision 3, last bullet |
| A15, docs | Resolved | Decision 16 |
| A16, open phrasings | Resolved | Decision 5 (unread keys stated as fact); decision 10 (`contractError`) |
| A17, the new refusal for 8.0-based services | Resolved | Decision 15, "The support floor becomes enforced" |

## New findings

### A2-01. The shared `init` entry point is in the migration plane, but shared-plane code imports it

**What is wrong.** Decision 11 moves `RequiredCapabilitiesList`, `exportOf`, `CapabilityListModuleExports`, `TypeScriptContractEntry` and `PrismaSchemaContractEntry` to a new entry point `@internal/family-sql/init`, "in the migration plane". These are not only used by `init`:

- PostgreSQL's `src/config/define-config.ts` imports `PrismaSchemaContractEntry`, and `src/config/required-capabilities-not-listed.ts` and `src/config/prisma7-schema.ts` import the list and the entry classes. `architecture.config.json` puts `packages/3-targets/postgres/9-facade/src/config/**` and `src/contract/**` in the **shared** plane.
- Decision 10 renders the MySQL, MariaDB and SQLite refusals "with the shared `RequiredCapabilitiesList`", from `defineContract` (the `/contract-builder` entry) and `defineConfig` (the `/config` entry). Both are shared-plane entries.

The plane rules forbid the shared plane from importing the migration plane. `pnpm lint:deps` would reject it, or the builder would have to move the facades' config code into the migration plane. The name `init` also describes one consumer rather than what the module is: it holds the capability list and the config's contract entry, which the config and the contract builder use too.

**Fix.** Register the new entry point in the **shared** plane and name it after what it holds, for example `@internal/family-sql/required-capabilities-list`. Also check that the refusal in `defineContract` does not need `ts-render` in an application's import path: `defineContract` runs when the application imports its contract. If it would, give the refusal its line and import as plain strings, built from the same export names, and keep `RequiredCapabilitiesList` for the config and `init`.

### A2-02. The row type would import the framework's `DatabaseVersion` from the migration plane into the shared plane

**What is wrong.** Decision 4 declares `DatabaseCapabilitiesRow.label: DatabaseVersion` in `sql-contract/src/capability-providers.ts`. `DatabaseVersion` is exported only from `@internal/framework-components/control`, and `framework-components/src/control/**` is in the migration plane. `capability-providers.ts` is shared-plane code. The facades' `/contract-builder` and `/config` entries and the targets' `server-version.ts` import it as well.

**Fix.** Type the label in `capability-providers.ts` as `string | number`, with a doc comment saying it is passed on as the framework's `DatabaseVersion`. The two types are structurally the same, so it is assignable without a cast. Do not move `DatabaseVersion` to the framework's shared plane; that would be a framework change this slice does not need.

### A2-03. How the row exports keep their literal key types is not stated

**What is wrong.** Decision 4 says "the facade's `postgres15`…`postgres18` become the `capabilities` of the matching row, looked up by label". The same applies to `mysql8_4`, `mariadb10_11` and `sqlite3_38`. Each export must keep its literal key type, because ADR 335's rule that a method needing a capability exists only when its key is in the list depends on the list's literal type reaching the contract's type. A lookup by label at run time (`.find(...)`) gives a type that is either widened or the union of every row's keys. Today `postgresCapabilitiesByVersion[17]` keeps the exact tuple type, and the `satisfies Record<PostgresVersion, …>` check ties each supported version to a row. Neither guarantee is described for the row shape.

**Fix.** State that each table is declared `as const satisfies CapabilitiesByVersion` and that each export reads its row by position (`postgresCapabilitiesByVersion[2].capabilities`), or by a helper typed by label, so the export's type is that row's literal keys. Add a type test per facade that an export's type is its row's key union and not `string`. For PostgreSQL, say what replaces the `satisfies Record<PostgresVersion, …>` check: a test that the table's labels equal `postgresVersions`.

### A2-04. The example in the refusal reverses an earlier decision without saying so

**What is wrong.** Decision 10 gives `requiredCapabilitiesFor` an optional `fix` argument, and the MySQL, MariaDB and SQLite refusals print the exact line and import. The plan's "Direction settled on 2026-11-27" records: "The refusal shows no example; the docs say what to write." PostgreSQL keeps that ("PostgreSQL calls it without `fix`"). So the four SQL databases refuse a missing list with different messages, and the design does not say it is reopening the earlier decision.

**Why it matters.** The design's own rule is that a decision may be reopened with evidence and the reopening must be stated. The goal is also that these databases work as PostgreSQL does.

**Fix.** Either drop `fix` and keep PostgreSQL's messages, or say that this reverses the 2026-11-27 decision, give the reason (with no default and no warning, the refusal is the only place a user of these databases learns the line), and record in the plan's "Before 8.0" list that PostgreSQL's refusal gains the same example when its stopgap goes. I recommend the second.

### A2-05. Two cases of the config entry are not specified

**What is wrong.**

1. Decision 9 types the Prisma schema entry as `{ readonly path: string; readonly requiredCapabilities: RequiredCapabilities }`. That type accepts `{ path: 'contract.ts', requiredCapabilities: […] }`. PostgreSQL refuses this, in the type through a conditional on the path and at run time with "The TypeScript contract … lists the capabilities it requires in defineContract". The new types and decision 10's table do neither.
2. Decision 10's refusal of a non-`.ts` string has its own text but no error code.

**Fix.** Use PostgreSQL's conditional for the entry's `path` (an entry whose path ends in `.ts` takes no `requiredCapabilities`), and add PostgreSQL's run-time message to decision 10's table. State that the non-`.ts` string refusal is `CONTRACT.ARGUMENT_INVALID` through the facade's error helper.

### A2-06. Runtime target descriptors and MongoDB's source also lose the member

**What is wrong.** Decision 1 keeps `capabilities` only on the runtime adapter and runtime driver descriptor types. Other places that set it today then also stop compiling, and the design does not name them:

- runtime **target** descriptors, such as PostgreSQL's (`capabilities: []`, in the reference) and every target's `descriptor-meta-runtime.ts` (decision 1 names these only as shared metas);
- MongoDB's source, not only its tests: `mongo/1-target/src/core/descriptor-meta-runtime.ts` (`capabilities: []`), the pack type `readonly capabilities: readonly []` in `mongo/1-target/src/exports/pack.ts`, and the MongoDB driver's descriptor meta.

The non-goal says MongoDB's "tests and types change only where decision 1 removes a framework member they use". That understates it: MongoDB's source changes too, although its behaviour does not.

**Fix.** Name runtime target descriptors in decision 1's list of deletions. Reword the MongoDB non-goal to say that MongoDB's descriptor metas, pack type and tests drop `capabilities`, and nothing else changes. Say whether MongoDB's runtime driver keeps `capabilities: []`; it may, since the member stays on runtime driver descriptors, but removing it is simpler.

### A2-07. The new floor constants drop "SERVER", unlike PostgreSQL's and MongoDB's

**What is wrong.** Decision 5 names `MYSQL_MIN_VERSION`, `MARIADB_MIN_VERSION` and `SQLITE_MIN_VERSION`. The existing constants are `POSTGRES_MIN_SERVER_VERSION` and `MONGO_MIN_SERVER_VERSION`, and ADR 222 describes each as the target's "database server floor". Dropping "SERVER" is right for SQLite, which has no server. For MySQL and MariaDB it makes three names for one concept with no stated reason.

**Fix.** Either name MySQL's and MariaDB's `MYSQL_MIN_SERVER_VERSION` and `MARIADB_MIN_SERVER_VERSION` and keep `SQLITE_MIN_VERSION` for the one database without a server; or keep all three without "SERVER" and say why (one name for the oldest supported version of any database), with ADR 222's edit using that wording. I recommend the first, because it matches the two existing constants.

### A2-08. A hedge left in decision 3

**What is wrong.** "The public exports `mysqlAdapterCapabilities` (if exported)". It is exported, from `mysql/1-mysql/2-adapter/src/exports/adapter.ts:1`, as `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are from theirs.

**Fix.** Remove "(if exported)".

## What is sound in the rewrite

- The five additions are named and removed, including the type-level one. Moving `capabilities` to the runtime adapter and driver descriptors makes "a component cannot declare one where nothing reads it" true of the types. That is a structural property, not a convention.
- One table shape for all four SQL targets, with PostgreSQL's labels kept numeric so its finding data does not change, removes the conversion the first version would have left.
- One reader per target, used by both introspection and the runner, and one parser in the family, mirror PostgreSQL's `readPostgresServerVersionNumber`.
- SQLite's library version is stated as such, the one framework wording change is limited to the word "server", and ADR 335 records both.
- The shared comparison sits in the family's existing `database-capabilities-not-provided.ts` under a name that no longer clashes with PostgreSQL's wrapper.
- The refusal cases are listed with their messages, and both the types and the run time refuse.
- Every departure from a decision record (ADR 222's tested floor, ADR 335's display-text rule and its function-per-version sentence) is stated, with the edit to make.

## Verdict

Not satisfied. 8 findings. A2-01 and A2-02 break the repository's plane rules as the design is written, and A2-03 leaves open how the exported lists keep the literal types that ADR 335's type-level check depends on. A2-04 reopens an earlier decision without saying so. The other four are small.
