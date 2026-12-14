# Map: MongoDB, and the framework plumbing that adds provided capabilities at emit

Read-only research on branch `tml-capabilities-provided-apart` (equal to origin/main at af32d5340a). Paths are relative to the repository root. Read first: `wip/mozart/pg-reference.md` and `docs/architecture docs/adrs/ADR 335 - A contract lists the capabilities it requires.md`, plus `ADR 222 - Version support policy.md` for MongoDB's floor.

## Part 1: MongoDB

### Short answer

MongoDB has no capability today that a contract could require. No MongoDB component declares one, no MongoDB code reads `contract.requiredCapabilities`, the client offers no transactions, and nothing reads the server's version or topology outside `prisma orm init --probe-db`. Every MongoDB contract stores `requiredCapabilities: []`, because the one function every route builds through hard-codes the empty list.

### What MongoDB contracts store, and why

- All three MongoDB routes build through `buildMongoContractFromDefinition` (`packages/2-mongo-family/2-authoring/contract-ts/src/build-contract.ts:52`):
  - TypeScript `defineContract`: `contract-ts/src/contract-builder.ts:1641`.
  - Prisma schema (`mongoContract`): `contract-psl/src/interpreter.ts:1514`.
  - Prisma 6 schema (`prisma6Contract`): `contract-prisma6/src/interpreter.ts:439`.
- That function sets the list to empty at `build-contract.ts:146-147` (comment: "Contracts carry no capabilities when built; emit adds the stack's…"), stores it at line 167 and hashes it at 169-171.
- The contract type says the same: `requiredCapabilities: readonly never[]` (`contract-ts/src/contract-builder.ts:661`).
- Emit adds nothing, because every MongoDB component declares an empty list or none:
  - Target: `capabilities: []` in `packages/3-targets/mongo/1-target/src/core/descriptor-meta-runtime.ts:19`, spread into the pack (`descriptor-meta.ts:14`, typed `readonly []` in `exports/pack.ts:14`), the control target (`core/migrations/control-target.ts:50-51`) and the runtime target (`exports/runtime.ts:17`).
  - Driver: `capabilities: []` in `3-driver/src/core/descriptor-meta.ts:9`, spread into the control driver (`exports/control.ts:27`) and runtime driver (`exports/runtime.ts:14`).
  - Adapter: the control descriptor (`2-adapter/src/exports/control.ts:15-`) and runtime descriptor (`2-adapter/src/exports/runtime.ts:12-39`) have no `capabilities` member at all.
- Reading a stored contract: the schema allows `'requiredCapabilities?': 'string[]'` (`packages/2-mongo-family/1-foundation/mongo-contract/src/contract-schema.ts:439`). The serializer refuses the earlier forms (`capabilities`, or the grouped object) with `CONTRACT.VALIDATION_FAILED` (`9-family/src/core/ir/mongo-contract-serializer-base.ts:63-78`, called at 191). Any list of strings is read as written; the test reads `['db.transactions']` and `['mongo.changeStreams']` (`9-family/test/mongo-contract-required-capabilities.test.ts:27-73`). Neither key is declared or provided anywhere; they are test values only.

### Does any MongoDB code read a capability?

No. A search of `packages/2-mongo-family/*/*/src` and `packages/3-targets/mongo/*/src` finds `requiredCapabilities` only in the three places above (schema, builder type, builder). Nothing in the query builder, ORM, runtime or facade reads it.

- The query builder's "capability markers" (`5-query-builders/query-builder/src/markers.ts:1-25`) are type-level state of a pipeline chain (`UpdateEnabled`, `FindAndModifyEnabled`, `LeadingMatch`), unrelated to contract capabilities.
- The framework's runtime core reads no capability either (no `requiredCapabilities` reader under `packages/1-framework` except hashing, canonicalization, `.d.ts` generation and `enrichContract`).

### Transactions and replica sets

- The MongoDB client offers no transactions. The runtime says so: "Mongo has no transactions, so every activity is finalized right after it ends" (`7-runtime/src/mongo-middleware.ts:24`), and "When MongoRuntimeImpl grows connection()/transaction() surfaces…" (`7-runtime/src/mongo-runtime.ts:168`). The driver opens no sessions (no `startSession`/`withTransaction` anywhere in MongoDB sources). The facade's client (`9-facade/src/runtime/mongo.ts:42-80`) exposes `orm`, `query`, `raw`, `contract`, `enums`, `context`; no `transaction`.
- The init quick reference tells users that multi-document transactions and change streams need a replica set, that a standalone `mongod` rejects `withTransaction()`, and that `db.transaction(...)` is on the roadmap under TML-2313; until then users drive transactions through their own `MongoClient` passed as `mongoClient` (`9-facade/src/init/init-quick-reference.md:92-107`). The generated `.env` comment says the same (`9-facade/src/init/templates.ts:133-134`).
- The migration runner does not use transactions either: DDL bypasses them even on replica sets, so the cross-space run is resumable instead (`1-target/src/core/migrations/control-target.ts:87-95`; `mongo-plan-text.ts:54`).
- ADR 335's Consequences already names "a MongoDB server that is not part of a replica set" as a refusal that would need a new finding kind and wording in the framework.

### Does any server version or topology fact gate a feature?

No, except the init probe, which only warns.

- `MONGO_MIN_SERVER_VERSION = '8.0'` (`1-target/src/core/server-version.ts:2`, exported by `exports/server-version.ts`). Its only users are init: `9-facade/src/init/init-contribution.ts:61` (`serverRequirement.minVersion`, `checkCommand: 'db.runCommand({ buildInfo: 1 })'`) and `templates.ts:131` (a comment line). The framework's `probeServerVersion` (`packages/1-framework/3-tooling/cli/src/commands/init/probe-db.ts:107-`) compares it with the probed version and gives a `below-minimum` warning; init continues.
- The probe reads `buildInfo.version` as text (`9-facade/src/init/probe.ts:50-57`). Nothing else reads a server version: the schema IR has no version (`packages/2-mongo-family/3-tooling/mongo-schema-ir/src/schema-ir.ts:6-28`: collections and `fromDatabase` only), introspection does not read it, and the runner does not read it.
- No code reads the topology (`hello`, `setName`, replica set) anywhere.

### Which server versions are supported

ADR 222: the floor is 8.0; tests run 8.2.x through `mongodb-memory-server` 11.x; 8.0 itself is not run; the MongoDB packages are Early Access (`ADR 222 - Version support policy.md` lines 15, 24, 51). There is no list of supported versions and no table by version, only the floor constant.

### What the facade takes today

- `defineContract` (`packages/3-targets/mongo/9-facade/src/contract/define-contract.ts:54-97`) takes models, value objects, enums, roots, extensions and `defaultControlPolicy`; no `requiredCapabilities`. The input types are `ContractInput`/`ContractScaffold` (`contract-ts/src/contract-builder.ts:950-961`), `BoundDefinitionInput` (`:1657-1669`) and `DslContractInput` (`contract-ts/src/contract-lowering.ts:27-36`); none has a capability member. It calls `buildBoundContract(mongoFamilyPack, mongoTargetPack, input)` (`contract-builder.ts:1686-`) with no adapter contribution (unlike the SQL facades).
- `defineConfig` (`9-facade/src/config/define-config.ts:16-80`): `contract: string | ContractConfig`. There is no contract entry object (`{ path, requiredCapabilities }`). A `.ts` path becomes `typescriptContractFromPath`; any other path becomes `mongoContract(path, { target, extensionPacks, output, enumInferenceCodecs })` (lines 30-45).
- `mongoContract` options (`packages/2-mongo-family/2-authoring/contract-psl/src/provider.ts:35-66`): `target`, `extensionPacks`, `output`, `enumInferenceCodecs`. Its `interpret` never reads `context.capabilities`.
- `prisma6Schema(path)` (`9-facade/src/config/prisma6-schema.ts:9-11`) takes only the path; `prisma6Contract` (`contract-prisma6/src/provider.ts:85-150`) never reads `context.capabilities`.
- Init: the contribution has no `contractEntry` (`9-facade/src/init/init-contribution.ts:50-66`), so init writes a plain path; the TypeScript templates write `defineContract(` with no list (`templates.ts:30-32`, `75-77`).
- Client: `mongo({ contract, url | uri | dbName | mongoClient | binding, extensions, mode, middleware, log })` (`9-facade/src/runtime/mongo.ts:57-80`). There is no `verifyContractSignature` option.

### Signing hook and connection check: MongoDB equivalents

- **Signing hook.** None. `MongoControlTargetDescriptor` (`packages/2-mongo-family/9-family/src/core/control-target-descriptor.ts:22-26`) has `contractSerializer` and `schemaVerifier` only. The SQL hook is family-level, not framework-level: `SqlControlTargetDescriptor.databaseCapabilitiesNotProvided?` (`packages/2-sql-family/9-family/src/core/control-target-descriptor.ts:104`), read in `control-instance.ts:617-621` and passed to `verifySqlSchema` at `:972`, which calls it in `diff/schema-verify.ts:273-335`. What is framework-level is the finding data and its wording (`packages/1-framework/1-core/framework-components/src/control/database-capabilities-not-provided.ts:21-80`: kinds `missing-capabilities`, `unrecognized-capabilities`, `older-than-supported`, `version-not-read`), the issue builder, and the CLI's handling (`cli/src/orm/db/verification.ts:157-178, 287`; `cli/src/orm/db/sign.ts:225, 238`; `cli/src/utils/runner-failure-advice.ts:822`). MongoDB's `verifySchema` (`9-family/src/core/control-instance.ts:399-411`) calls `verifyMongoSchema` with contract, schema, strict and components, nothing about capabilities.
- **Profile hash in signing.** MongoDB's verify already compares the signed profile hash with the contract's and fails with "The database is signed for other capabilities" (`9-family/src/core/control-instance.ts:378-386`), and signing records it. Today that is the hash of an empty list.
- **Runner check.** None. The MongoDB runner reads no version (contrast the PostgreSQL runner, `3-targets/postgres/1-target/src/core/migrations/runner.ts:906-915`).
- **Connection check.** None. The MongoDB runtime (`7-runtime/src/mongo-runtime.ts`) does not verify the signature at all and has no capability comparison; there is no `StackProvides` type in the Mongo facade. The SQL check lives in the SQL family (`packages/2-sql-family/5-runtime/src/stack-capabilities.ts`, called from `sql-runtime.ts:128`), and its key prefixes `db`/`conn` and `capabilityKeysProvidedBy` live in the SQL family too (`packages/2-sql-family/1-core/contract/src/capability-providers.ts:1-33`). MongoDB packages cannot import them across families.

### The 17 points, MongoDB against PostgreSQL

| # | PostgreSQL | MongoDB today | What would have to change |
| --- | --- | --- | --- |
| 1 | Target table of `db.` keys by version, version range constants, pinned by a test | Floor constant `MONGO_MIN_SERVER_VERSION = '8.0'` only; no table, no newest-version constant | A table from each supported version (8.0, 8.2, …; ADR 222 sets only the floor) to a frozen list of `db.` keys, and a newest-version constant; a test pinning each row and that the first row is the floor. Every row may be empty, since no MongoDB feature needs a capability yet. |
| 2 | Driver declares `['conn.interactiveTransactions']` | Driver declares `[]` | The driver's list. With no transactions in the client, it would be `[]` until `transaction()` exists (TML-2313). |
| 3 | Adapter declares `[]` | Adapter descriptors have no `capabilities` member | Nothing needed for emit (absent means none); add `[]` only for symmetry. |
| 4 | Control target, adapter, driver declare `[]` | Already true (target `[]`, driver `[]`, adapter absent) | Nothing. |
| 5 | Facade exports `postgres15..18` and `postgresDriver` | Nothing | Export each version's row and the driver's list from `@prisma/orm-mongo/contract-builder` and `/config`. |
| 6 | `defineContract({ requiredCapabilities })`, literal type flows into the contract type | No option; type is `readonly never[]` | Add the option to the Mongo `ContractInput`/`BoundDefinitionInput`/`DslContractInput`, pass it through lowering into `buildMongoContractFromDefinition` (which today hard-codes `[]`), and type the result as PostgreSQL's (`readonly string[] & readonly (keys)[]`). |
| 7 | Config contract entry `{ path, requiredCapabilities }` → `prismaContract(…, { requiredCapabilities })` | `contract: string | ContractConfig`, no entry object; `mongoContract` takes no list | Add the entry form to `MongoConfigOptions` and a `requiredCapabilities` option to `mongoContract`, passed to the interpreter and on to the builder. |
| 8 | `prisma7Schema(path, { requiredCapabilities })` | `prisma6Schema(path)`; `prisma6Contract` takes no list | Same option on `prisma6Schema` and `prisma6Contract`. |
| 9 | `requiredCapabilitiesFor` refuses missing, non-array, empty, non-string | None | Equivalent validation. The PostgreSQL helper is in the Postgres facade (`9-facade/src/contract/contract-capabilities.ts` and callers), so MongoDB needs its own or a shared one. |
| 10 | Missing list gets a default and one warning until 8.0 | Not applicable | Only if MongoDB projects on release candidates must keep emitting unchanged. MongoDB packages are Early Access (ADR 222), so the policy allows requiring the list at once; that is a decision, not a fact. |
| 11 | `init` writes the list (config entry nodes, `defineContract` template) | Init writes a plain path and `defineContract(` with no list; no `contractEntry` hook | A `contractEntry` for the contribution and the list in the TypeScript templates. |
| 12 | Emit adds nothing; stored list is the author's | Emit adds nothing today because nothing is declared | Nothing in emit. The change is in the builder (point 6). |
| 13 | SQL family hook `databaseCapabilitiesNotProvided`; schema carries `server_version_num` | No hook; schema IR has no version; introspection does not read one | A hook on `MongoControlTargetDescriptor`, called by MongoDB's `verifySchema`, and a server version on `MongoSchemaIR` read during introspection (`buildInfo`, as the init probe does, giving text such as `8.0.4`; `versionArray` would give numbers). A replica-set check would need a new finding kind in the framework (ADR 335, Consequences). |
| 14 | Framework finding data and wording; `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`; no drift advice | Not used | Reuse the framework types as they are; MongoDB's schema verification must produce the issue through `databaseCapabilitiesNotProvidedIssue` so the CLI's existing handling in `verification.ts` and `sign.ts` applies. |
| 15 | Runner reads the version once and checks every space first | Runner reads no version | Same check in the MongoDB runner before any space's operations. |
| 16 | Builder and ORM offer a feature only when its key is in the list | No MongoDB feature is gated | Nothing until a gated feature (such as `transaction()`) exists. |
| 17 | Runtime compares `conn.` keys with adapter and driver, warns once; `PostgresStackProvides` at compile time | No signature check, no capability check, no `verifyContractSignature` option | A MongoDB equivalent of `warnOfCapabilitiesNotProvided` and `StackProvides`. The SQL ones sit in the SQL family, so either a MongoDB copy or a move of the comparison (and the `db`/`conn` prefixes) to the framework. The MongoDB client has no `verifyContractSignature` to turn it off with. |

## Part 2: framework and SQL plumbing that adds provided capabilities to required ones

There are three additions, plus a fourth on the TypeScript route of the SQL facades.

### Addition A: the control stack's `capabilities`, passed to sources as `context.capabilities`

**Producer.** `createControlStack` sets `capabilities: unionCapabilityKeys(capabilityKeysDeclaredBy(target), adapter === undefined ? [] : capabilityKeysDeclaredBy(adapter))` (`packages/1-framework/1-core/framework-components/src/control/control-stack.ts:775-778`). The member is declared at `:114`. Extensions and the driver are not included.

**The context type.** `ContractSourceContext.capabilities: readonly string[]` is required (`packages/1-framework/1-core/config/src/contract-source-types.ts:62`).

**Every place that builds a context** (a search for `resolvedInputs:` in sources finds exactly these three):

1. CLI: `askSource` in `packages/1-framework/3-tooling/cli/src/control-api/operations/load-contract-source.ts:327-340`, `capabilities: stack.capabilities` at `:338`. This is the path for `contract emit`, `contract print` and every command that loads the source.
2. Language server: `resolveInterpretation` in `packages/1-framework/3-tooling/language-server/src/config-resolution.ts:108-132`, `capabilities: stack.capabilities` at `:129`. Only for sources with a PSL interpreter; the editor's diagnostics come from `interpret`.
3. PSL binding helper: `contractSourceContextFromControlStack` in `packages/1-framework/2-authoring/psl-parser/src/bind-psl-schema.ts:14-32`, `capabilities: stack.capabilities` at `:28`. Exported only from the test entry (`psl-parser/src/exports/test.ts:4`); used by about 28 test files.

**Every reader of `context.capabilities`:**

1. SQL Prisma schema source `prismaContract`: `packages/2-sql-family/2-authoring/contract-psl/src/provider.ts:116-119`. With `options.requiredCapabilities` undefined it uses `context.capabilities` alone; otherwise `unionCapabilityKeys(context.capabilities, options.requiredCapabilities)`. When the option is undefined it also records the source in the "given no capabilities" set (`:234`).
2. SQL Prisma 7 source `prisma7Contract`: `packages/2-sql-family/2-authoring/contract-prisma7/src/provider.ts:190-193`, same rule; records at `:222`.
3. SQL test helper `sqlContextInput`: `packages/2-sql-family/2-authoring/contract-psl/src/test.ts:30`, `requiredCapabilities: context.capabilities`. Exported from the package's `test` entry; used only by tests (about 48 test files across postgres, sqlite and integration).
4. PostgreSQL release-candidate stopgap: `withDefaultCapabilities` in `packages/3-targets/postgres/9-facade/src/config/required-capabilities-not-listed.ts:103-108` writes a new context whose `capabilities` is `context.capabilities` plus `defaultRequiredCapabilities`, and `sourceWithDefaultCapabilities` (`:117-131`) loads and interprets the source with it. It is applied by `defaultRequiredCapabilitiesOfReadySource` (`:140-160`) when `isSourceGivenNoCapabilities(contract.source)` is true, from `9-facade/src/config/define-config.ts:136-143`. So the stopgap for a ready `prismaContract`/`prisma7Contract` given no list works only through `context.capabilities`.
5. MongoDB sources (`mongoContract`, `prisma6Contract`, `typescriptContractFromPath`) and the SQL `typescriptContract` sources do not read it.

**Where the list goes inside the SQL interpreters.** `interpretPslDocumentToSqlContract` takes `requiredCapabilities` (`contract-psl/src/interpreter.ts:214`), uses it as the `capabilities` the model and field checks read (`:2843` → `:534`, `:666`; `psl-field-resolution.ts:112, 259`), and writes it into the contract through `buildSqlContractFromDefinition` (`:3169-3171`). Two authoring checks read it: `@@check` needs `db.checkConstraint` (`interpreter.ts:1013-1016`) and a scalar list needs `db.scalarList` (`psl-field-resolution.ts:339-342`). The Prisma 7 interpreter takes `requiredCapabilities` (`contract-prisma7/src/interpreter.ts:158-159`) and passes it on at `:648`.

### Addition B: `enrichContract` at emit

**Function.** `packages/1-framework/3-tooling/cli/src/control-api/contract-enrichment.ts:85-116`. It does three things:

1. Capabilities (`:89-94`): `unionCapabilityKeys(ir.requiredCapabilities, ...components.filter(kind !== 'extension').map(capabilityKeysDeclaredBy))`. Not sorted here; `computeProfileHash` sorts (`packages/1-framework/0-foundation/contract/src/hashing.ts:64-73`) and canonicalization sorts the stored list (`0-foundation/contract/src/canonicalization.ts:125`).
2. Profile hash (`:111-113`): recomputed from the list it writes. If it stopped adding, this would equal the hash every builder already computes (SQL `build-contract.ts:545`, Mongo `build-contract.ts:169`), since both sort.
3. Extension pack metadata (`:96-106`, helper `extractExtensionPackMeta` at `:61-80`): for each extension component it writes `{ kind, id, familyId, targetId, version, types }` into `contract.extensions[id]`, keeping only the `types` members listed in `CONTRACT_TYPES_KEYS_WITH_OMITTED_MEMBERS` (`:40-51`: `aggregateDescriptors`, `codecTypes` without import specs and function-holding members, `operationTypes` and `queryOperationTypes` without `import`), then sorts the extensions deeply (`:114`). This must stay.

**Callers.**

1. `ControlClient.emit` in `packages/1-framework/3-tooling/cli/src/control-api/client.ts:769`, with `this.frameworkComponents`, built at `:140-149` from `[target, adapter, ...extensions]` (no driver).
2. `validateLoadedContract` in `operations/validate-loaded-contract.ts:16-31`, components `[config.target, config.adapter, ...config.extensions]` at `:22-27`. Called by `contract-emit.ts:140` and `contract-print.ts:64`.
3. Re-exported from `@internal/cli/control-api` (`cli/src/exports/control-api.ts:25`). No other source caller.

### Addition C: `buildContract` adds the target pack's list

`packages/2-sql-family/2-authoring/contract-ts/src/build-contract.ts:539-544`: `[...unionCapabilityKeys(definition.requiredCapabilities ?? [], capabilityKeysDeclaredBy(definition.target))].sort(compareCodeUnits)`, then the profile hash at `:545-547`. Every SQL target pack declares `capabilities: []` (postgres, sqlite and mysql `1-target/src/core/descriptor-meta-runtime.ts`; mariadb spreads mysql's), so this adds nothing today. It runs on every SQL route, because the PSL and Prisma 7 interpreters call `buildSqlContractFromDefinition` too. MongoDB's builder has no such addition.

### Addition D: the SQL facades pass the adapter's contributions to `buildBoundContract`

- `requiredCapabilitiesOf` in `packages/2-sql-family/2-authoring/contract-ts/src/contract-lowering.ts:1427-1434` unions `definition.requiredCapabilities` with `definition.adapter.capabilities`; used at `:1458`. The input member is `adapter?: Partial<CapabilityContributor>` (`contract-dsl.ts:2221-2222`; `CapabilityContributor` at `contract-definition.ts:329-332`). The type side is `DerivedCapabilities` (`contract-types.ts:99-118`), the union of target pack, adapter and definition keys.
- Facades:
  - PostgreSQL: `adapter: postgresAdapterContractContributions` (`3-targets/postgres/9-facade/src/contract/define-contract.ts:237`), which has no `capabilities` (`2-adapter/src/core/contract-contributions.ts:7-12`, only aggregate descriptors).
  - SQLite: `adapter` = `sqliteAdapterContractContributions` (`sqlite/9-facade/src/contract/define-contract.ts:37, 172`), `capabilities: sqliteAdapterCapabilities` (`sqlite/2-adapter/src/core/contract-contributions.ts:9`).
  - MySQL: `createMysqlDefineContract({ target, adapter })` (`mysql/1-mysql/9-facade/src/contract/define-contract.ts:162-215`), `capabilities: mysqlAdapterCapabilities` (`mysql/1-mysql/2-adapter/src/core/contract-contributions.ts:7`).
  - MariaDB: `adapter: mariadbAdapterContractContributions` (`mysql/2-mariadb/9-facade/src/contract/define-contract.ts:14`), `capabilities: mariadbAdapterCapabilities` (`mysql/2-mariadb/2-adapter/src/core/contract-contributions.ts:7`).
  - MongoDB: no adapter passed.
- The same contributions object also carries `types.aggregateDescriptors`, which must keep flowing.

### Component descriptor types

- `ComponentMetadata.capabilities?: readonly string[]` (`packages/1-framework/1-core/framework-components/src/shared/framework-components.ts:21`). `ComponentDescriptor` extends it (`:99`), so every control descriptor (`control/control-descriptors.ts:24, 44, 66, 84, 110`) and runtime descriptor (`execution/execution-descriptors.ts:30, 41, 59`) has it. `PackRefBase` extends it too (`:236-237`).
- Extensions are barred: `ExtensionPackRef.capabilities?: never` (`:271`) and `ExtensionDescriptor.capabilities?: never` (`:386`); type test `framework-components/test/extension-capabilities.types.test-d.ts`.
- The doc comment at `:17-19` says adapters must declare capabilities on the descriptor "so they are emitted into the contract" and keep them in sync with `adapter.profile.capabilities`; that targets "typically do not declare capabilities"; and that a contract's required capabilities are "what its author writes and its target and adapter provide". The last two statements describe the additions above and would be wrong once they go.
- `unionCapabilityKeys` and `capabilityKeysDeclaredBy`: `shared/capabilities.ts:5-9` and `:14-31` (the second refuses a non-list with `CONTRACT.PACK_CONTRIBUTION_INVALID`). Exported at `exports/components.ts:26`. Callers:
  - `capabilityKeysDeclaredBy`: control stack (`control-stack.ts:776-777`), `enrichContract` (`contract-enrichment.ts:93`), SQL `buildContract` (`build-contract.ts:542`), SQL runtime connection check (`stack-capabilities.ts:52-53`, on the runtime adapter and driver).
  - `unionCapabilityKeys`: the same three plus the SQL PSL provider (`provider.ts:119`), Prisma 7 provider (`provider.ts:193`), SQL lowering (`contract-lowering.ts:1433`), and the PostgreSQL stopgap (`required-capabilities-not-listed.ts:106`).

### Does anything read a control descriptor's `capabilities` for another purpose?

No. Every reader of a control descriptor's `capabilities` puts the keys into a contract: the control stack (to `context.capabilities`, then the source's list) and `enrichContract`. The one indirect effect is that, on routes where the source reads `context.capabilities`, the SQL PSL interpreter's two authoring checks (`@@check` needs `db.checkConstraint`, scalar lists need `db.scalarList`) see the adapter's keys, because they read the list being built.

Readers of `capabilities` on runtime objects are separate and stay: the SQL runtime connection check reads the runtime adapter and driver (`stack-capabilities.ts:47-57`); MySQL's runtime adapter copies its descriptor's list into its profile (`mysql/1-mysql/2-adapter/src/core/runtime/runtime-adapter.ts:69`, `mysql-adapter.ts:51`); SQLite's adapter profile carries its list (`sqlite/2-adapter/src/core/adapter.ts:97`); PostgreSQL's carries `[]` (`postgres/2-adapter/src/core/adapter.ts:54`). The SQL builder and Postgres renderer read the contract's list (`sql-builder/src/runtime/builder-base.ts:417`, `postgres/2-adapter/src/core/sql-renderer.ts:320-330`), not a descriptor.

### Which components declare something today, so what the additions actually add

| Target | Control target | Control adapter | Control driver | So emit adds |
| --- | --- | --- | --- | --- |
| PostgreSQL | `[]` | `[]` (`postgres/2-adapter/src/exports/control.ts:12`) | `[]` (`postgres/3-driver/src/exports/control.ts:67`) | nothing |
| SQLite | `[]` | adapter list (`sqlite/2-adapter/src/core/descriptor-meta.ts:11`) | `[]` | the adapter's list |
| MySQL | `[]` | adapter list (`mysql/1-mysql/2-adapter/src/core/descriptor-meta.ts:11`) | `[]` | the adapter's list |
| MariaDB | `[]` | adapter list (`mysql/2-mariadb/2-adapter/src/core/descriptor-meta.ts:10`) | — | the adapter's list |
| MongoDB | `[]` | none | `[]` | nothing |

The driver is never in the stack's union or in `enrichContract`'s components, so a driver's list never reaches a contract through emit.

### What a source given no list does on each route if the framework stops passing `context.capabilities`

- **PostgreSQL facade, path or entry in the config.** Unaffected: `contractConfigFromEntry` always passes `requiredCapabilities` (the author's list or the default) to `prismaContract` (`postgres/9-facade/src/config/define-config.ts:91-104`), so the provider takes the union branch, and the union with an empty context is the list itself. Same for `prisma7Schema`, which validates and passes its list.
- **PostgreSQL facade, a ready `prismaContract(...)` or `prisma7Contract(...)` the user built with no list.** Today the stopgap adds the default by rewriting `context.capabilities` (`required-capabilities-not-listed.ts:103-131`) and the provider reads it when its option is undefined. Without the context member the provider has nothing to read, and the default never reaches the contract; the stopgap would need another channel. The editor path (`interpret`) is affected the same way (test at `postgres/9-facade/test/config/required-capabilities.test.ts:314`).
- **SQLite, MySQL, MariaDB, Prisma schema.** Their `defineConfig` calls `prismaContract` with no `requiredCapabilities` (`sqlite/9-facade/src/config/define-config.ts:44`, `mysql/1-mysql/9-facade/src/config/define-config.ts:105`), so the provider writes `context.capabilities`, which is the adapter's list. Without it, the source writes an empty list, and the interpreter's `@@check` and scalar-list checks see no capabilities. `enrichContract` would still add the adapter's list at emit unless it changes too, but the editor and the authoring checks would not see it.
- **SQLite, MySQL, MariaDB, TypeScript.** Unaffected by the context change: the facade passes the adapter's contributions to `buildBoundContract` (addition D), and `enrichContract` adds the control adapter's list again at emit.
- **MongoDB, every route.** Unaffected: no Mongo source reads `context.capabilities`, and the stack's list is empty.
- **`isSourceGivenNoCapabilities` / `sources-given-no-capabilities`.** A process-wide `WeakSet` on `globalThis` (`contract-psl/src/sources-given-no-capabilities.ts:1-22`, own entry point `sources-given-no-capabilities` in `contract-psl/tsdown.config.ts:30`). `prismaContract` and `prisma7Contract` add their source when given no list; only the PostgreSQL facade reads it (`define-config.ts:136`). It is marked "Prisma 8.0 removes it". It records only that no list was given; the default itself flows through `context.capabilities`.

### Tests that assert the additions

- Control stack: `packages/1-framework/1-core/framework-components/test/control-stack.test.ts:1321-1346` (target and adapter, not extension), `:1408` (family and target only, the Mongo case).
- Helpers: `packages/1-framework/1-core/framework-components/test/capabilities.test.ts` (union, declared-by, refusal).
- `enrichContract`: `packages/1-framework/3-tooling/cli/test/control-api/contract-enrichment.test.ts:57, 66, 76, 89, 101, 116` (adds adapter's, target's and adapter's but not extension's, union with the source's, profile hash of the written list, refusal, extension metadata).
- SQL `buildContract` and lowering: `packages/2-sql-family/2-authoring/contract-ts/test/capability-defaults.test.ts:60-158` (target-contributed capabilities flow through, extension ignored, bound definition with its adapter's, refusal, profile hash).
- Providers: `packages/2-sql-family/2-authoring/contract-psl/test/provider.capabilities.test.ts:38` ("writes the capabilities of the context when given none"), `:42` (union with the context), `:52` (record of sources given none); `packages/2-sql-family/2-authoring/contract-prisma7/test/provider.capabilities.test.ts:41, 49`.
- Language server: `packages/1-framework/3-tooling/language-server/test/config-resolution.test.ts:79, 373` (`context.capabilities` is the stack's).
- PostgreSQL stopgap and "emit adds nothing": `packages/3-targets/postgres/9-facade/test/config/required-capabilities.test.ts:115` (control components declare none), `:254, 314, 319, 329` (default through the context, including the editor), and `prisma7-schema-required-capabilities.test.ts`.
- SQLite/MySQL/MariaDB contracts carrying the adapter's list: `packages/3-targets/mysql/2-mariadb/9-facade/test/define-contract.test.ts:7`, `config.test.ts:75`; `packages/3-targets/mysql/3-live-tests/test/contracts-agree.test.ts:8`; the generated fixture `packages/3-targets/mysql/1-mysql/9-facade/test/fixtures/generated/contract.json`; `packages/3-targets/sqlite/9-facade/test/sqlite.static.test.ts:27`; adapter lists pinned by `*/2-adapter/test/capabilities.unchanged-within-a-major.test.ts` for sqlite, mysql and mariadb.
- Tests that build a context from the stack: `test/integration/test/cli.emit-contract.test.ts:40`, `cli.emit-command.test.ts:585`, `packages/3-targets/mongo/9-facade/test/config/define-config.psl.test.ts:38`, `packages/2-mongo-family/2-authoring/contract-prisma6/test/support.ts:34`, and the users of `contractSourceContextFromControlStack` and `sqlContextInput`.
- MongoDB's empty list: `packages/2-mongo-family/2-authoring/contract-psl/test/interpreter.test.ts:1279-1288`; descriptor `capabilities: []` in `packages/3-targets/mongo/1-target/test/descriptor-meta.test.ts:18`; the many `readonly requiredCapabilities: readonly never[]` type fixtures (for example `packages/2-mongo-family/1-foundation/mongo-contract/test/contract-types.test-d.ts`, `packages/3-targets/mongo/9-facade/test/mongo.types.test-d.ts:89`).
