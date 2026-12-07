---
changes:
  - id: platform-paths-an-extension-uses
    summary: |
      The platform packages (`@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-postgres` and `@prisma/orm-toolchain`) no longer publish 57 of the paths release 8.0.0-rc.25 published, the ones nothing outside their own package imported, among them the package-level paths `@prisma/orm-target-postgres/target` and `/adapter`, `@prisma/orm-framework/utils` and `@prisma/orm-family-sql/family`. `@prisma/orm-family-sql/contract` and `@prisma/orm-toolchain/migration-tools` stay, with fewer names. `@prisma/orm-framework/utils/internal-error` is now `utils/invariant-error`, and the exported names that contained "internal" have new names: `InternalError` is `InvariantError`, `isInternalError` is `isInvariantError`, `PreparedStatementInternals` is `LoweredPreparedStatement`, `SqlParamRefMutatorInternal` is `SqlRuntimeParamRefMutator`, `MongoParamRefMutatorInternal` is `MongoRuntimeParamRefMutator`, `SupabaseInternalDb` is `SupabaseSchemasDb`, and `SupabaseExtensionContract` is `SupabaseSchemasContract`. Most names of the removed paths are no longer published anywhere. Run the `facade-paths-an-application-uses` script first, then this guide's colocated script, which sends each import whose names a kept path still exports to that path, renames the old names where they came from a Prisma import, and lists what it could not change. Then rewrite what it lists, as the guide says.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "['\"`]@prisma/orm-framework/(?:contract/resolve-domain-model|psl-parser/tokenizer|target-package-config|type-implementations|utils|utils/internal-error)['\"`]"
        - "['\"`]@prisma/orm-family-sql/(?:builder|contract-emitter|contract-psl|contract-psl/attribute-specs|contract-psl/default-table-name|contract-psl/diagnostics|contract-ts|contract/authored-check-naming|contract/factories|contract/index-type-validation|contract/validators|family|relational-core/functions|relational-core/middleware|schema-ir)['\"`]"
        - "['\"`]@prisma/orm-target-postgres/(?:adapter|adapter/sql-renderer|adapter/types|target|target/aggregates|target/contract-free|target/data-transform|target/ddl|target/default-normalizer|target/diff-database-schema|target/errors|target/issue-planner|target/marker-lock|target/native-type-normalizer|target/op-factory-call|target/planner|target/planner-ddl-builders|target/planner-identity-values|target/planner-produced-postgres-migration|target/planner-schema-lookup|target/planner-sql-checks|target/render-ops|target/render-typescript|target/schema-ir-annotations)['\"`]"
        - "['\"`]@prisma/orm-toolchain/(?:cli-telemetry|cli-telemetry/sender|cli/control-api/testing|cli/init-output|emitter|emitter/type-expression-safety|migration-tools/constants|migration-tools/contract-snapshot-store|migration-tools/errors|migration-tools/graph|migration-tools/metadata|migration-tools/migration-graph|migration-tools/ref-resolution)['\"`]"
        - "(?<![\\w$])(?:InternalError|isInternalError|PreparedStatementInternals|SqlParamRefMutatorInternal|MongoParamRefMutatorInternal|SupabaseInternalDb|SupabaseExtensionContract|isPrismaInternalError)(?![\\w$])"
        - "\\.name\\s*[!=]==?\\s*['\"`]InternalError['\"`]"
        - "case\\s*['\"`]InternalError['\"`]"
        - "['\"`]@prisma/orm-(?:family-sql/contract|toolchain/migration-tools)['\"`]"
    script: ./scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts
---

# The platform packages publish only the paths extensions use

## `platform-paths-an-extension-uses`

### What changed

From release 8.0 every path and name a Prisma package publishes is kept until 9.0. An application imports from its database package, such as `@prisma/orm-postgres`, but the `facade-paths-an-application-uses` change in the same release sends some of its imports to the platform packages, the packages a database package is built from. Those packages now stop publishing the paths that nothing outside their own package imported:

- `@prisma/orm-framework`: `contract/resolve-domain-model`, `psl-parser/tokenizer`, and the package-level paths `utils`, `type-implementations` and `target-package-config`. Each module under them, such as `utils/casts`, is still published.
- `@prisma/orm-family-sql`: `contract/authored-check-naming`, `contract/factories`, `contract/index-type-validation`, `contract/validators`, `contract-emitter`, `contract-psl`, `contract-psl/attribute-specs`, `contract-psl/default-table-name`, `contract-psl/diagnostics`, `relational-core/functions`, `relational-core/middleware`, and the package-level paths `builder`, `contract-ts`, `family` and `schema-ir`.
- `@prisma/orm-target-postgres`: `adapter/sql-renderer`, `adapter/types`, twenty `target/…` paths, such as `target/planner`, `target/ddl` and `target/op-factory-call`, and the package-level paths `target` and `adapter`.
- `@prisma/orm-toolchain`: `cli/control-api/testing`, `cli/init-output`, `cli-telemetry`, `cli-telemetry/sender`, `emitter`, `emitter/type-expression-safety`, and seven `migration-tools/…` paths, such as `migration-tools/contract-snapshot-store` and `migration-tools/errors`.

Two package-level paths stay but export fewer names: `@prisma/orm-family-sql/contract` and `@prisma/orm-toolchain/migration-tools` now export only the names of the paths their package still publishes.

Since release 8.0.0-rc.25, `@prisma/orm-family-sql/contract` no longer exports 41 names. `checkSqlDefaultText` is published at `@prisma/orm-family-sql/family/control`. `sqlContractCanonicalizationHooks` went in the `contract-hash-inputs` change, in the same release, which says what replaces it. These 39 are not published anywhere: `AuthoredCheckInput`, `CheckConstraintSchema`, `CodecTraitsLookup`, `col`, `ColumnDefaultFunctionSchema`, `ColumnDefaultLiteralSchema`, `ColumnDefaultSchema`, `ContractEnumSchema`, `createNamespaceEntrySchema`, `createSqlContractSchema`, `createSqlStorageSchema`, `fk`, `ForeignKeyReferenceSchema`, `ForeignKeySchema`, `ForeignKeySourceSchema`, `index`, `IndexSchema`, `lowerAuthoredCheck`, `model`, `pk`, `ReferentialActionSchema`, `reservedSqlDefaultText`, `resolveSqlToOneRelationStorage`, `SqlToOneRelationStorage`, `StorageTableSchema`, `StorageValueSetSchema`, `table`, `unique`, `validateExecutionDefaultsTargetMappedColumns`, `validateIndexTypes`, `validateModel`, `validateModelStorageReferences`, `validateRelationJoinFields`, `validateSqlContractFully`, `ValidateSqlContractFullyOptions`, `validateSqlStorageConsistency`, `validateStorage`, `validateStorageSemantics`, `valueObjectStorageTypeMissingMessage`.

Where a kept path exports the same declaration, the script sends the import there: `Migration` from `@prisma/orm-target-postgres/target` goes to `target/migration`, `RlsPolicyOperation` from `target/ddl` to `target/rls-canonicalize`, `checkSqlDefaultText` from `@prisma/orm-family-sql/contract` to `family/control`, and `createFunctions` from `relational-core/functions` to `@prisma/orm-family-sql/builder/runtime`. About 570 names, such as the PostgreSQL planner, its DDL nodes and the migration graph tools, are no longer published.

Some names were also renamed, because "internal" says "not for you" while every published name is promised like any other:

| Before | After |
| --- | --- |
| `InternalError`, `isInternalError` and `assertNever` from `@prisma/orm-framework/utils/internal-error` | `InvariantError`, `isInvariantError` and `assertNever` from `@prisma/orm-framework/utils/invariant-error` |
| The `isPrismaInternalError` field of an `InternalError` | The `isPrismaInvariantError` field of an `InvariantError` |
| `PreparedStatementInternals` from `@prisma/orm-family-sql/runtime` | `LoweredPreparedStatement` |
| `SqlParamRefMutatorInternal` from `@prisma/orm-family-sql/relational-core` | `SqlRuntimeParamRefMutator` |
| `MongoParamRefMutatorInternal` from `@prisma/orm-family-mongo/runtime` | `MongoRuntimeParamRefMutator` |
| `SupabaseInternalDb` from `@prisma/orm-extension-supabase/runtime` | `SupabaseSchemasDb` |
| `SupabaseExtensionContract` from `@prisma/orm-extension-supabase/runtime` | `SupabaseSchemasContract` |

An `InvariantError` from this release has only the new field, and its `name` is `'InvariantError'`, so a check for `isPrismaInternalError` or for `error.name === 'InternalError'` no longer recognises it. To recognise it, call `isInvariantError(error)`.

### Run the scripts

Run the `facade-paths-an-application-uses` script first, then this one, which takes in what it wrote. This guide's script sits beside it in the agent skills copy of the `prisma-8` skill, for example:

```text
.agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts
```

Commit your work first, so the script's changes can be reviewed and undone with git. Then run it from the folder that holds the skills copy, and give it the folder to work on; `.` is the working directory, which is also the default:

```sh
node .agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts .
```

As with the other script, run it from the skills copy, not from `node_modules`, with Node.js 24 or later. It reads each file with the project's own TypeScript compiler, so run it in a project whose `typescript` package is installed; it says so and stops if it finds none. It skips `node_modules`, `dist`, `build` and folders whose name starts with a dot.

The script:

- sends each named import, type-only import and `export { … } from` to the kept path that exports the same declaration, splitting an import whose names now live on different paths:

  ```ts
  // Before:
  import { createFunctions, type Functions } from '@prisma/orm-family-sql/relational-core/functions';
  // After:
  import { createFunctions } from '@prisma/orm-family-sql/builder/runtime';
  import { type Functions } from '@prisma/orm-family-sql/builder/types';
  ```
- moves a namespace import, an `export *`, a side-effect import, a dynamic `import()`, a `require` or an `import()` type only when one path publishes everything the old one did. It moves a dynamic `import()` or a `require` and lists it, so you check the names it uses.
- renames each name in the table above where it came from a Prisma import: the import itself, every use of that binding in the file, and `ns.InternalError` on a namespace binding. A file that does not import it is left alone, even if it has its own name of that spelling.
- in a file that re-exports a renamed name, keeps the name the file exports (`export { InvariantError as InternalError } from '…/utils/invariant-error'`), so the files that import from it still compile, and lists the file.
- renames the `isPrismaInternalError` field in a file that imports from a Prisma package, and a check of an error's `name` against `'InternalError'`, in a comparison or a `case`, in a file that imports `InternalError` or `isInternalError` from Prisma. Elsewhere it lists them, because `InternalError` may be the project's own error.
- prints each file it changed, then, under `Not changed:`, each import it left and each place it wants checked.

The script reads only source files. Rename the old names in your Markdown and other docs by hand.

### What the script lists

- An import of a name no published path exports any more, such as `planIssues` from `@prisma/orm-target-postgres/target` or `target/issue-planner`, `MigrationToolsError` from `@prisma/orm-toolchain/migration-tools`, `validateSqlContractFully` from `@prisma/orm-family-sql/contract`, `Tokenizer` from `@prisma/orm-framework/psl-parser/tokenizer` or `BuiltinFunctions` from `@prisma/orm-family-sql/relational-core/functions`.
- A namespace import, an `export *`, a dynamic `import()` or a `require` of a path whose names are no longer published together, and one it moved, so you check the names it uses.
- A `vi.mock` or `jest.mock` of a path this change moves. Point the mock at the module the code under test now imports, and rename what its factory returns.
- A file that re-exports a renamed name under its old name. Rename the name where the project imports it, then drop the alias.
- A check of `name` against `'InternalError'` in a file with no Prisma import of `InternalError`, or of `isPrismaInternalError` in a file that imports nothing from Prisma. If it means Prisma's error, use `isInvariantError`.
- A `vi.mock` or `jest.mock` with a factory of a kept path that exports a renamed name, such as `@prisma/orm-family-sql/runtime`. Rename what its factory returns.

Code that called the emitter or the PSL interpreter directly, usually an extension's test of its own contributions, goes through the control client instead, and the script prints this advice beside each of those names. Give the database package's `defineConfig` the contract: the path of a `.prisma` or `.ts` file, or a contract built in memory, passed through `typescriptContract(contract)` from `@prisma/orm-family-sql/contract-ts/config-types`. Then pass the `source`, `output` and `typesModule` of the config's contract to the control client's `emit`. In a test, the database package is a development dependency:

```ts
import assert from 'node:assert/strict';
import { typescriptContract } from '@prisma/orm-family-sql/contract-ts/config-types';
import { defineConfig } from '@prisma/orm-postgres/config';
import { createPostgresControlClient } from '@prisma/orm-postgres/control';
import { contract } from './contract';

const config = defineConfig({ contract: typescriptContract(contract) });
const contractConfig = config.contract;
assert(contractConfig?.typesModule !== undefined, 'the config has no contract');

const client = createPostgresControlClient();
try {
  const emitted = await client.emit({
    contractConfig: {
      source: contractConfig.source,
      output: contractConfig.output ?? 'contract.json',
      typesModule: contractConfig.typesModule,
    },
  });
  if (!emitted.ok) assert.fail(emitted.failure.summary);
  const { contractJson } = emitted.value;

  const rendered = await client.renderContractDts({
    contract: JSON.parse(contractJson),
    typesModule: contractConfig.typesModule,
  });
  if (!rendered.ok) assert.fail(rendered.failure.summary);
} finally {
  await client.close();
}
```

The example is for PostgreSQL. Each database package has its own `defineConfig` in `config` and its own control client in `control`; MongoDB takes its `typescriptContract` from its own family package:

| Database | Control client | `typescriptContract` from |
| --- | --- | --- |
| PostgreSQL | `createPostgresControlClient` from `@prisma/orm-postgres/control` | `@prisma/orm-family-sql/contract-ts/config-types` |
| SQLite | `createSqliteControlClient` from `@prisma/orm-sqlite/control` | `@prisma/orm-family-sql/contract-ts/config-types` |
| MySQL | `createMysqlControlClient` from `@prisma/orm-mysql/control` | `@prisma/orm-family-sql/contract-ts/config-types` |
| MariaDB | `createMariadbControlClient` from `@prisma/orm-mariadb/control` | `@prisma/orm-family-sql/contract-ts/config-types` |
| MongoDB | `createMongoControlClient` from `@prisma/orm-mongo/control` | `@prisma/orm-family-mongo/contract-ts/config-types` |

The script names the project's own database package when its `package.json` lists exactly one. A test of an extension's contributions passes the extension's descriptors as `extensions` to both `defineConfig` and `createPostgresControlClient`. Each removed name maps to a part of this example:

| Before | After |
| --- | --- |
| `emit(…)` from `@prisma/orm-toolchain/emitter` | the client's `emit`, whose result carries `contractJson` and `contractDts`, the declarations `emit` wrote |
| `interpretPslDocumentToSqlContract(…)` from `@prisma/orm-family-sql/contract-psl` | the client's `emit`, with the path of the `.prisma` file as the `contract` of `defineConfig` |
| `generateContractDts(…)` from `@prisma/orm-toolchain/emitter` | the client's `renderContractDts`, given the parsed `contract.json` and the config's `typesModule` |
| `getEmittedArtifactPaths(…)` from `@prisma/orm-toolchain/emitter` | no call: the `.d.ts` is written beside the `.json`, and its path is the `.json` path with the `.json` extension replaced by `.d.ts` |

Every other name that is no longer published was a part of how Prisma builds itself. For a type, write the type your code needs in your own code; for `BuiltinFunctions`, the published `Functions` type from `@prisma/orm-family-sql/builder/types` covers the built-in functions and the extensions' functions together. For a function, copy what your application uses into it, or open an issue on the Prisma repository that says what you need it for, so we can decide whether to publish it.

### Check the result

Type-check and test the application. Then run the script again: once you have rewritten everything it listed, it changes nothing and lists nothing.
