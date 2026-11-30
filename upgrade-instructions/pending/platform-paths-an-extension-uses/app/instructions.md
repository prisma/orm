---
changes:
  - id: platform-paths-an-extension-uses
    summary: |
      The platform packages (`@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-postgres` and `@prisma/orm-toolchain`) no longer publish 45 paths that nothing outside their own package imported, `@prisma/orm-framework/utils/internal-error` is now `utils/invariant-error`, and the exported names that contained "internal" have new names: `InternalError` is `InvariantError` on `@prisma/orm-framework/utils/invariant-error`, `isInternalError` is `isInvariantError`, `PreparedStatementInternals` is `LoweredPreparedStatement`, `SqlParamRefMutatorInternal` is `SqlRuntimeParamRefMutator`, `MongoParamRefMutatorInternal` is `MongoRuntimeParamRefMutator` `SupabaseInternalDb` is `SupabaseSchemasDb` and `SupabaseExtensionContract` is `SupabaseSchemasContract`. Most names of the removed paths are no longer published anywhere: a package's own name, such as `@prisma/orm-target-postgres/target`, now exports only its published paths' names. Run the `facade-paths-an-application-uses` script first, then this guide's colocated script, which sends each import whose names a kept path exports to that path, renames the old names in each file that imports them, and lists what it could not change. Then rewrite what it lists, as the guide says.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "['\"`]@prisma/orm-framework/(?:contract/resolve-domain-model|psl-parser/tokenizer|utils/internal-error)['\"`]"
        - "['\"`]@prisma/orm-family-sql/(?:contract/authored-check-naming|contract/factories|contract/index-type-validation|contract/validators|contract-emitter|contract-psl/attribute-specs|contract-psl/default-table-name|contract-psl/diagnostics|relational-core/functions|relational-core/middleware)['\"`]"
        - "['\"`]@prisma/orm-target-postgres/(?:adapter/sql-renderer|adapter/types|target/aggregates|target/contract-free|target/data-transform|target/ddl|target/default-normalizer|target/diff-database-schema|target/errors|target/issue-planner|target/marker-lock|target/native-type-normalizer|target/op-factory-call|target/planner|target/planner-ddl-builders|target/planner-identity-values|target/planner-produced-postgres-migration|target/planner-schema-lookup|target/planner-sql-checks|target/render-ops|target/render-typescript|target/schema-ir-annotations)['\"`]"
        - "['\"`]@prisma/orm-toolchain/(?:cli/control-api/testing|cli-telemetry/sender|cli/init-output|emitter/type-expression-safety|migration-tools/constants|migration-tools/contract-snapshot-store|migration-tools/errors|migration-tools/graph|migration-tools/metadata|migration-tools/migration-graph|migration-tools/ref-resolution)['\"`]"
        - "(?<![\\w$])(?:InternalError|isInternalError|PreparedStatementInternals|SqlParamRefMutatorInternal|MongoParamRefMutatorInternal|SupabaseInternalDb|SupabaseExtensionContract|isPrismaInternalError)(?![\\w$])"
        - "\\.name\\s*[!=]==?\\s*['\"`]InternalError['\"`]"
    script: ./scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts
---

# The platform packages publish only the paths extensions use

## `platform-paths-an-extension-uses`

### What changed

From release 8.0 every path and name a Prisma package publishes is kept until 9.0. An application imports from its database package, such as `@prisma/orm-postgres`, but the `facade-paths-an-application-uses` change in the same release sends some of its imports to the platform packages, the packages a database package is built from. Those packages now stop publishing the paths that nothing outside their own package imported:

- `@prisma/orm-framework`: `contract/resolve-domain-model` and `psl-parser/tokenizer`.
- `@prisma/orm-family-sql`: `contract/authored-check-naming`, `contract/factories`, `contract/index-type-validation`, `contract/validators`, `contract-emitter`, `contract-psl/attribute-specs`, `contract-psl/default-table-name`, `contract-psl/diagnostics`, `relational-core/functions` and `relational-core/middleware`.
- `@prisma/orm-target-postgres`: `adapter/sql-renderer`, `adapter/types` and twenty `target/…` paths, such as `target/planner`, `target/ddl` and `target/op-factory-call`.
- `@prisma/orm-toolchain`: `cli/control-api/testing`, `cli/init-output`, `emitter/type-expression-safety` `cli-telemetry/sender`, and seven `migration-tools/…` paths, such as `migration-tools/contract-snapshot-store` and `migration-tools/errors`.

Their names went with them. A package's own name, such as `@prisma/orm-target-postgres/target`, `@prisma/orm-family-sql/contract` or `@prisma/orm-toolchain/migration-tools`, now exports only the names of the paths the package still publishes. A few names are also exported by a kept path, such as `RlsPolicyOperation` from `@prisma/orm-target-postgres/target/types`, and the script sends their imports there. The rest, such as the PostgreSQL planner, its DDL nodes and the migration graph tools, are no longer published.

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

As with the other script, run it from the skills copy, not from `node_modules`, with Node.js 24 or later. It skips `node_modules`, `dist`, `build` and folders whose name starts with a dot.

The script:

- changes each import of a removed path whose names a kept path exports, the same declaration, to that path. An import that takes names now published on different paths is split, one import for each path: `createFunctions` from `relational-core/functions` goes to `@prisma/orm-family-sql/builder/runtime`, `Functions`, `Subquery` and `BooleanCodecType` to `@prisma/orm-family-sql/builder/types`, and the names of `relational-core/middleware` to `@prisma/orm-family-sql/relational-core`:

  ```ts
  // Before:
  import { createFunctions, type Functions } from '@prisma/orm-family-sql/relational-core/functions';
  // After:
  import { createFunctions } from '@prisma/orm-family-sql/builder/runtime';
  import { type Functions } from '@prisma/orm-family-sql/builder/types';
  ```
- renames each name in the table above, everywhere in a file that imports it from a Prisma package, so the file keeps compiling. A file that does not import it is left alone, even if it has its own name of that spelling. In a namespace import, such as `import * as errors from '…/utils/internal-error'`, it renames `errors.InternalError`.
- in a file that re-exports a renamed name, such as `export { InternalError } from '…/utils/internal-error'`, keeps the name the file exports (`export { InvariantError as InternalError } from '…/utils/invariant-error'`), so the files that import from it still compile, and lists the file.
- renames the `isPrismaInternalError` field, and a check of an error's `name` against `'InternalError'`, in every file.
- prints each file it changed, then, under `Not changed:`, each import it left and each file whose own exports still use an old name.

The script reads only source files. Rename the old names in your Markdown and other docs by hand.

### The imports the script does not change

The script leaves, and lists:

- an import of a name no published path exports any more, such as `planIssues` from `@prisma/orm-target-postgres/target/issue-planner`, `MigrationToolsError` from `@prisma/orm-toolchain/migration-tools/errors`, `validateSqlContractFully` from `@prisma/orm-family-sql/contract/validators`, `Tokenizer` from `@prisma/orm-framework/psl-parser/tokenizer` or `BuiltinFunctions` from `@prisma/orm-family-sql/relational-core/functions`;
- a namespace import or an `export *` of a path whose names are not all published on one path;
- a dynamic `import()`, a side-effect `import`, a `vi.mock` or any other mention of a path whose names are no longer published together;
- a file that exports a renamed name under its old name.

Each of those names was a part of how Prisma builds itself, and nothing outside its package imported it. For a type, write the type your code needs in your own code; for `BuiltinFunctions`, the published `Functions` type from `@prisma/orm-family-sql/builder/types` covers the built-in functions and the extensions' functions together. For a function, copy what your application uses into it, or open an issue on the Prisma repository that says what you need it for, so we can decide whether to publish it. For a file that exports an old name, rename the name where the project imports it, then drop the alias.

### Check the result

Type-check and test the application. Then search for anything left:

```sh
grep -rnE "orm-(framework|family-sql|target-postgres|toolchain)/(contract/(resolve-domain-model|authored-check-naming|factories|index-type-validation|validators)|psl-parser/tokenizer|contract-emitter|contract-psl/(attribute-specs|default-table-name|diagnostics)|relational-core/(functions|middleware)|adapter/(sql-renderer|types)|target/(aggregates|contract-free|data-transform|ddl|default-normalizer|diff-database-schema|errors|issue-planner|marker-lock|native-type-normalizer|op-factory-call|planner|planner-ddl-builders|planner-identity-values|planner-produced-postgres-migration|planner-schema-lookup|planner-sql-checks|render-ops|render-typescript|schema-ir-annotations)|cli/(control-api/testing|init-output)|cli-telemetry/sender|emitter/type-expression-safety|migration-tools/(constants|contract-snapshot-store|errors|graph|metadata|migration-graph|ref-resolution))['\"\`]" --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules .
```

It prints the imports the script left, which you rewrote by hand, so after that it prints nothing.
