---
from: "8.0.0-rc.29"
to: "8.0.0-rc.30"
changes:
  - id: engine-pin-moves-to-0-12-5
    summary: |
      The toolchain now peers `@prisma/cli-engine@0.12.5` (up from 0.12.2 in the last release, or 0.12.3 or 0.12.4 in a development build). An extension package that uses `@prisma/cli-engine` together with the ORM toolchain, for its tests or tooling, must move to `0.12.5`; a pin no package uses with the toolchain can stay, as listed below.
    detection:
      glob: "**/{package.json,pnpm-workspace.yaml}"
      matches:
        - '@prisma/cli-engine(?:@[^''"\s:]*)?[''"]?\s*:(?!\s*[''"]?0\.12\.5[''"]?\s*(?:[,}\r\n#]|$))'
  - id: command-context-gains-cli
    summary: |
      `@prisma/cli-engine`'s `CommandContext` has a new required field, `cli`, with the name and version of the CLI running the command (added in 0.12.3). Code that builds a command context itself, without `createTestCli`, must add it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bCommandContext\b'
  - id: format-version-0-refused
    summary: |
      A bundled `migration.json` or `migrations/refs/head.json` without `"formatVersion"`, as a release candidate wrote it, is refused with `MIGRATION.FORMAT_VERSION_MISSING`, and a bundled `contract.json` or snapshot with `"schemaVersion"` in its place with `CONTRACT.FORMAT_VERSION_MISSING`, so the extension fails to load. Release candidates up to `8.0.0-rc.29` read such a file. Run the script of the `stored-files-format-version` change in the `8.0.0-rc.25` to `8.0.0-rc.26` guide on the extension package, then rebuild it.
    detection:
      glob: "**/*.json"
      matches:
        - '"schemaVersion"\s*:\s*"1"[\s\S]*"targetFamily"\s*:|"targetFamily"\s*:[\s\S]*"schemaVersion"\s*:\s*"1"'
        - '(?<![\s\S])(?![\s\S]*"formatVersion"\s*:)[\s\S]*"migrationHash"\s*:'
        - '(?<![\s\S])(?![\s\S]*"formatVersion"\s*:)(?=[\s\S]*"hash"\s*:)[\s\S]*"invariants"\s*:'
  - id: pack-declares-no-extension
    summary: |
      An extension whose contract declares a PostgreSQL extension, or any entity whose name is unique across the database, is refused when a command loads the configuration, with `CONTRACT.PACK_CONTRIBUTION_INVALID`. The application declares the extension in its own contract. Remove the declaration from the extension's contract; an extension whose contract space then describes nothing it installs removes the contract space.
    detection:
      glob: "**/*.{ts,mts,prisma}"
      matches:
        - "extension\\(\\s*['\"][\\w-]+['\"]|(?:^|\\n)\\s*extension\\s+[\\w-]+\\s*\\{"
  - id: pgvector-postgis-citext-carry-no-contract-space
    summary: |
      The control descriptors of `@prisma/orm-extension-pgvector`, `@prisma/orm-extension-postgis` and `@prisma/orm-postgres-contrib/citext` have no `contractSpace`. Code that read it gets `undefined`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs}"
      matches:
        - "(pgvector|postgis|citext)\\w*\\.contractSpace"
  - id: postgres-define-contract-lists-capabilities
    summary: |
      The PostgreSQL `defineContract` now requires `requiredCapabilities`: leaving it out is a type error, and is refused when the contract is built with `CONTRACT.ARGUMENT_INVALID`. Before, such a contract got the newest PostgreSQL version's list and the driver's. Add `requiredCapabilities: [...postgres18, ...postgresDriver]`, and import both lists from `@prisma/orm-postgres/contract-builder`, or list exactly the capabilities the extension's contract uses.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/contract-builder[''"])(?=[\s\S]*(?<![\w$])defineContract\s*(?:[(<]|as\b))'
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/config[''"])[\s\S]*\bcontract\s*:\s*(?:[''"`][^''"`]*(?<!\.[mc]?ts)[''"`]\s*[,}\n]|\{\s*path\s*:\s*[''"`][^''"`]*(?<!\.[mc]?ts)[''"`]\s*,?\s*\})'
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/config[''"])[\s\S]*\bcontract\s*(?::\s*(?:[\w$(]|\{\s*path\s*(?::\s*[\w$(]|[,}]))|,|\})'
        - '(?<![\w$])prisma7Schema\s*(?:\(|as\b)'
  - id: built-source-lists-capabilities
    summary: |
      A contract source built with `prismaContract(path, options)` from `@prisma/orm-family-sql/contract-psl/provider`, as the config of an extension's contract space builds it, is now refused with `CONTRACT.ARGUMENT_INVALID` when its schema has no `capabilities` block and its options have no `requiredCapabilities`. Before, it emitted a contract that requires no capabilities, or, given to the `defineConfig` of `@prisma/orm-postgres/config`, the PostgreSQL default list. List the capabilities the contract uses, or pass `requiredCapabilities: []` when it uses none.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*(?<![\w$.])prismaContract\s*\()'
        - '@prisma/orm-family-sql/contract-psl/provider[''"]'
  - id: built-prisma7-source-lists-capabilities
    summary: |
      `prisma7Contract(path, options)` from `@prisma/orm-family-sql/contract-prisma7/provider` now requires `requiredCapabilities` in its options: leaving it out is a type error, and is refused with `CONTRACT.ARGUMENT_INVALID` when the config loads. Before, it emitted a contract that requires no capabilities, or, given to the `defineConfig` of `@prisma/orm-postgres/config`, the PostgreSQL default list. Pass `requiredCapabilities: [...postgres18, ...postgresDriver]`, imported from `@prisma/orm-postgres/config`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*(?<![\w$.])prisma7Contract\s*\()'
        - '@prisma/orm-family-sql/contract-prisma7/provider[''"]'
  - id: capability-lists-gain-outer-joins
    summary: |
      Every PostgreSQL version's capability list (`postgres15` to `postgres18`, and the mixins `+postgres15` to `+postgres18`) now includes `db.fullJoin` and `db.rightJoin`, and the MySQL and MariaDB lists (`mysql8_4`, `mariadb10_11`) now include `db.rightJoin`. A contract built from one of these lists emits a new profile hash, so each database signed with the old contract is signed again.
    detection:
      glob: "**/contract.json"
      matches:
        - '"db\.(?:lateral|defaultInInsert)"'
  - id: postgres-lists-gain-index-nulls-order
    summary: |
      Every PostgreSQL version's capability list (`postgres15` to `postgres18`, and the mixins `+postgres15` to `+postgres18`) now includes `db.indexNullsOrder`, which a nulls placement on an index column, such as `@@index([sort(createdAt, Desc, nulls: Last)])`, requires. A contract built from one of these lists emits a new profile hash, so each database signed with the old contract is signed again.
    detection:
      glob: "**/contract.json"
      matches:
        - '"target":\s*"postgres"'
  - id: transaction-needs-driver-capabilities
    summary: |
      On MySQL, MariaDB and SQLite, `transaction()` now needs the contract to require `conn.interactiveTransactions`, as it already did on PostgreSQL. A contract whose list includes the database's capabilities but not the driver's, such as `capabilities { +sqlite3_38 }`, now gets a type error on `transaction()` and, when called, `ORM.CAPABILITY_MISSING`. Add the driver's list: `+mysqlDriver`, `+mariadbDriver` or `+sqliteDriver` in the `capabilities` block, or `...mysqlDriver`, `...mariadbDriver` or `...sqliteDriver` in `requiredCapabilities`.
    detection:
      glob: "**/*.{prisma,psl,ts,mts,cts,js,mjs,cjs}"
      matches:
        - 'capabilities[ \t]*\{[^}]*\+(?:mysql|mariadb|sqlite)\d+_\d+(?![\w$])'
        - '(?:\.\.\.|requiredCapabilities[ \t]*:\s*)(?:mysql|mariadb|sqlite)\d+_\d+(?![\w$])'
  - id: transaction-needs-a-contract-type-that-requires-it
    summary: |
      On MySQL, MariaDB and SQLite, as on PostgreSQL, `transaction()` is now a type error for a client whose contract type does not name `conn.interactiveTransactions`, even when its `contract.json` requires it. A contract typed wide, such as `Contract<SqlStorage>`, a type built from it, a contract made by a test helper, or `contractFromJson` given a broad type argument, names no capability. Type it with the emitted `Contract` type from `contract.d.ts`, or, for a contract built by hand, intersect its type with one whose `requiredCapabilities` lists the keys the contract requires, `conn.interactiveTransactions` among them.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?:Contract<SqlStorage>|(?<![\w$])SqlContract(?![\w$])|[cC]ontractFromJson<(?!Contract>)|(?<![\w$])createContract(?![\w$]))'
  - id: outer-joins-need-capabilities
    summary: |
      `outerFullJoin()` now requires the contract to require `db.fullJoin`, and `outerRightJoin()` requires `db.rightJoin`. MySQL and MariaDB have no `FULL JOIN`, so `outerFullJoin()` is a type error there. SQLite added both joins in 3.39: the new list `sqlite3_39` (mixin `+sqlite3_39`) has both keys, and `sqlite3_38` has neither. Without the key, the method is a type error and, when called, `ORM.CAPABILITY_MISSING`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.outer(?:Full|Right)Join\('
  - id: index-nulls-needs-capability
    summary: |
      A nulls placement on an index column, `nulls: First` or `nulls: Last` in `sort(...)` in `@@index`, now requires the contract to require `db.indexNullsOrder`, and `prisma contract emit` refuses a schema that places nulls without it. Only the PostgreSQL lists have the key: MySQL, MariaDB and SQLite keep no nulls placement in an index.
    detection:
      glob: "**/*.prisma"
      matches:
        - 'sort\([^)]*\bnulls\s*:\s*(?:First|Last)'
  - id: index-type-without-column-order
    summary: |
      `prisma contract emit` refuses a `sort(...)` column on an index whose type has no column order, such as `gin`, `gist` or `hash`, with `CONTRACT.INDEX_INVALID`. PostgreSQL refused to create such an index before.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@index\([^\n]*\bsort\([^\n]*\btype\s*:\s*"(?!btree")'
        - '@@index\([^\n]*\btype\s*:\s*"(?!btree")[^\n]*\bsort\('
  - id: removed-renamed-type-names
    summary: |
      The type names renamed during the release candidates are no longer accepted. On PostgreSQL, `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit` are now `Int2`, `Int8Number`, `NumericString`, `NumericBigInt`, `Float4`, `Varchar` and `Varbit`. On SQLite, `BigIntNumber` is now `IntegerNumber`. On MongoDB, `Int64` is now `Int64BigInt`. On every SQL target, `sql.String` is now `sql.Varchar`. A schema that writes an old name fails to emit with `PSL_UNRESOLVED_REFERENCE`, and a TypeScript contract that calls an old `type.*` helper no longer compiles. This covers an extension's own contract and its example and test projects.
    detection:
      glob: "**/*.{prisma,psl}"
      matches:
        - '(?<![\s\S])(?![\s\S]*(?:^|\n)[ \t]*datasource[ \t]+\w+[ \t]*\{)[\s\S]*?(?:^|\n)[ \t]*(?!(?:model|type|enum|view|types|datasource|generator)(?![\w$]))[A-Za-z_]\w*[ \t]+(?:=[ \t]*)?(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|Int64|sql\.String)(?![\w$.])'
        - '(?<![\s\S])(?![\s\S]*(?:^|\n)[ \t]*datasource[ \t]+\w+[ \t]*\{)[\s\S]*?(?:^|\n)[ \t]*types[ \t]*\{[^}]*?(?<![\w$.])[A-Za-z_]\w*[ \t]*=[ \t]*(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|Int64|sql\.String)(?![\w$.])'
    script: ./scripts/removed-renamed-type-names/rename-removed-type-names.ts
  - id: removed-renamed-type-helpers
    summary: |
      In a TypeScript contract, `type.SmallInt()`, `type.BigIntNumber()`, `type.Numeric(...)`, `type.UnboundedInt()`, `type.Real()`, `type.VarChar(...)`, `type.VarBit(...)` and `type.sql.String(...)` are removed. The script rewrites each call in a file that imports a target's `contract-builder` entry to the helper of the replacement name, such as `type.Int2()` and `type.sql.Varchar(n)`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])[A-Za-z_$][\w$]*\s*\.\s*(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|sql\s*\.\s*String)\s*\('
        - '(?:\[\s*[''"`](?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit)[''"`]\s*\]|sql[''"`]?\s*\]?\s*(?:\.\s*String|\[\s*[''"`]String[''"`]\s*\]))\s*\('
    script: ./scripts/removed-renamed-type-names/rename-removed-type-names.ts
  - id: removed-type-names-in-typescript-strings
    summary: |
      Prisma Schema Language (PSL) written inside a TypeScript or JavaScript string, such as a schema a test builds and interprets, is not rewritten by the script. Rewrite each removed name in it by hand, for the target the string is interpreted against.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?:\w[ \t]+|=[ \t]*)(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|VarChar|VarBit|Int64|sql\.String)(?![\w$.<])'
        - '(?:\w[ \t]+|=[ \t]*)Real(?:\?|\[\])?(?=[ \t]*(?:@|\\n|\n|[''"`]|$))'
  - id: remove-default-sql
    summary: |
      `.defaultSql('...')` on the TypeScript contract builder is removed; a call to it no longer compiles. Write `.default(now())`, `.default(autoincrement())` or `` .default(sql`...`) `` instead.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?:\.\s*defaultSql|\[\s*[''"`]defaultSql[''"`]\s*\])\s*(?:\?\.\s*)?\('
  - id: citext-column-removed
    summary: |
      `citextColumn` is no longer exported from `@prisma/orm-postgres-contrib/citext/column-types`. Use `citext`, from the same entrypoint: `citextColumn()` becomes `citext()`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\{[^{}]*(?<![\w$])citextColumn(?![\w$])[^{}]*\}\s*from\s*[''"]@prisma/orm-postgres-contrib/citext/column-types[''"]'
        - '\.\s*citextColumn(?![\w$])'
  - id: citext-extension-descriptor-removed
    summary: |
      `citextExtensionDescriptor` is no longer exported by name from `@prisma/orm-postgres-contrib/citext/control`. The default export is the same descriptor.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\{[^{}]*(?<![\w$])citextExtensionDescriptor(?![\w$])[^{}]*\}\s*from\s*[''"]@prisma/orm-postgres-contrib/citext/control[''"]'
        - '\.\s*citextExtensionDescriptor(?![\w$])'
  - id: removed-scalar-type-set-keys
    summary: |
      The scalar type sets a target or the SQL family exports no longer hold the removed names. `sqliteScalarTypeConstructors`, from `@prisma/orm-target-sqlite/target` and `@prisma/orm-target-sqlite/target/control`, has no `BigIntNumber`. The `sql` namespace that `sqlTargetTypeConstructors(...)`, from `@prisma/orm-family-sql/family/pack`, returns has no `String`. The `authoring.type` of each target's pack and control descriptor, and of `prisma7PostgresBinding` from `@prisma/orm-target-postgres/target/prisma7-binding`, no longer holds the PostgreSQL names, SQLite's `BigIntNumber`, MongoDB's `Int64` or `sql.String`. Code that reads one of those keys reads `undefined` now, or fails to compile.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])(?:sqliteScalarTypeConstructors|sqlTargetTypeConstructors|prisma7PostgresBinding)(?![\w$])'
        - '(?<![\w$])authoring\s*\??\.\s*type\s*(?:\??\.|\[|\?\.\[)'
  - id: index-constraint-fields-hold-sorted-columns
    summary: |
      The `fields` of an `IndexConstraint` from `@prisma/orm-family-sql/contract-ts/contract-builder` can hold a column written with `sort(...)`, as `{ field, direction?, nulls? }`, beside a field name. Its first type parameter is the tuple of those fields, `readonly IndexField[]`, where it was a tuple of field names.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bIndexConstraint\b'
  - id: index-call-columns
    summary: |
      The index columns of the MySQL and SQLite migration calls are `readonly IndexColumn[]` where they were `readonly string[]`: `CreateIndexCall.columns` from `@prisma/orm-target-mysql/target` and `@prisma/orm-target-sqlite/target`, and on SQLite the `columns` of each of `RecreateTableCall.indexes` and of `create` in each of `RenameColumnCall.indexReplacements` and `RenameTableCall.indexReplacements`. Code that reads them as strings has to read each column's name with `indexColumnName` from `@prisma/orm-family-sql/schema-ir/naming`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(?:CreateIndexCall|RecreateTableCall|RenameColumnCall|RenameTableCall)\b'
  - id: postgres-adapter-capabilities-removed
    summary: |
      `postgresAdapterCapabilities` is no longer exported from `@prisma/orm-target-postgres/adapter/adapter`. It was an empty list, since the PostgreSQL adapter declares no capabilities. Delete the import and every use. The capabilities of each PostgreSQL version are in `postgresCapabilitiesByVersion` from `@prisma/orm-target-postgres/target/server-version`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])postgresAdapterCapabilities(?![\w$])'
  - id: create-execution-context-takes-no-driver
    summary: |
      `createExecutionContext` from `@prisma/orm-family-sql/runtime` no longer takes the `driver` option, which it ignored. Remove it from the call.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$.])createExecutionContext\s*\(\s*\{(?:[^{}]|\{[^{}]*\})*?(?<![\w$.])driver(?![\w$])'
  - id: required-capabilities-beside-schema-takes-the-path
    summary: |
      `requiredCapabilitiesBesideSchemaFor` from `@prisma/orm-family-sql/contract` takes the schema's contract path as its second argument, where it took the phrase naming where the list is. The argument is a string in both releases, so the compiler does not report it; the refusals would name the place twice.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\brequiredCapabilitiesBesideSchemaFor\s*\('
  - id: check-expression-input-required-in-variants
    summary: |
      `CheckExpressionInput`, the input of a target's `renderCheckExpressions` (exported from `@prisma/orm-family-sql/contract`), has a new key `requiredInVariants`, which is required and may be `undefined`. Code that builds one, such as a call to `postgresRenderCheckExpressions`, must pass it. A target's own renderer may read it to render the check that requires a column in the rows of the variants it lists; ignoring it renders no such check, as before. `CheckKind` also gains `variantRequired`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?:RenderCheckExpressions|CheckExpressionInput|CheckKind)\b'
  - id: collection-classes-takes-contract
    summary: |
      `CollectionClasses` from `@prisma/orm-family-sql/orm-client` now takes the contract type as its type argument, `CollectionClasses<TContract>`, so that a client's `collections` option refuses a variant model's key. A client that declares `TCollections extends CollectionClasses` writes `TCollections extends CollectionClasses<TContract>`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?<![\w$])CollectionClasses(?![\w$]|\s*<)'
  - id: client-runtime-is-queryable
    summary: |
      On the PostgreSQL, MySQL, MariaDB and SQLite clients, `db.runtime()` and `db.connect(...)` now return the runtime as a `ClientRuntime` (from `@prisma/orm-family-sql/runtime`, also re-exported by each database package's `/family-runtime`): it has `query`, `execute` and `connection()`, and no `close()`, `prepare()` or `telemetry()`. The client owns its runtime, so `db.close()` closes it; `db.runtime().close()` used to close the driver while the client still looked open. The restriction is in the type only: the object is still the client's runtime, so JavaScript code or a cast can still call `close()`, `prepare()` and `telemetry()` on it, but `db.close()` and `db.prepare()` are the supported ways. A PostgreSQL serverless connection's `db.runtime()` changes the same way.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:runtime\s*\(\s*\)|connect\s*\([^)]*\))'
  - id: lints-and-budgets-middleware-removed
    summary: |
      `lints()`, `budgets()`, `LintsOptions` and `BudgetsOptions` are removed, with no replacement.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(?:lints|budgets|LintsOptions|BudgetsOptions)\b[^;]*\bfrom\s+[''"]@prisma/orm-(?:family-sql/runtime|(?:postgres|sqlite|mysql|mariadb)/family-runtime)[''"]'
  - id: lint-and-budget-error-codes-removed
    summary: |
      The `lints()` and `budgets()` error codes `LINT.SELECT_STAR`, `LINT.NO_LIMIT`, `LINT.DELETE_WITHOUT_WHERE`, `LINT.UPDATE_WITHOUT_WHERE`, `LINT.READ_ONLY_MUTATION`, `BUDGET.ROWS_EXCEEDED` and `BUDGET.TIME_EXCEEDED` are no longer raised or logged.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(?:LINT|BUDGET)\.[A-Z_]+\b'
  - id: select-all-intent-removed
    summary: |
      `SelectAst` no longer has `selectAllIntent` or `withSelectAllIntent()`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(?:withS|s)electAllIntent\b'
  - id: postgis-operations-named-after-st-functions
    summary: |
      PostGIS's query operations are named after PostGIS's `ST_` functions: `location.contains(area)` becomes `location.stContains(area)`, and `fns.distance(...)` becomes `fns.stDistance(...)`. Rename the calls in your extension's code, tests and fixtures, on `geometry` fields and in `fns`. The old names no longer exist, so TypeScript reports each typed call that is left.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '[''"]@prisma/orm-extension-postgis(?:/[^''"]*)?[''"]'
        - '\bfns\s*\.\s*(?:contains|distance|within|intersects)\s*\('
        - '\.\s*(?:distanceSphere|dwithin|intersectsBbox)\s*\('
  - id: before-encode-params-required
    summary: |
      `SqlMiddleware.beforeEncode` and `MongoMiddleware.beforeEncode` take `params` as a required third parameter; the runtimes always passed it, so a guard for a missing `params` can go.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - 'beforeEncode\s*\([^)]*params\s*\?\s*:'
        - 'if\s*\(\s*!\s*params\s*\)'
        - 'params\?\.(?:entries|replaceValue|replaceValues)\b'
  - id: contributed-method-keeps-its-condition
    summary: |
      The SQL ORM client refuses a call to a contributed collection method (`using.<name>(…)`) when an argument was passed as `undefined`, with `ORM.ARGUMENT_INVALID` (`problem: 'undefined-argument'`, `meta.argument` its position), before the method body runs. An argument left out is still allowed. A method that reads a value out of an object argument must refuse an `undefined` field itself.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bCollectionMethodContribution\b'
        - '\bCollectionMethodBody\b'
  - id: operation-with-undefined-parameter
    summary: |
      The SQL ORM client throws `ORM.ARGUMENT_INVALID` (`problem: 'undefined-comparison-value'`) when a field operation or a `fns` operation an extension registers builds an expression that binds a parameter to `undefined`. An argument left out is unaffected only where the operation's implementation skips binding it; an operation that binds every argument, such as pgvector's `cosineDistance`, still refuses one left out.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bqueryOperations\b'
        - '\bSqlOperationEntry\b'
  - id: operation-signatures-state-nullability
    summary: |
      A query operation now says in its signature when its result is null. An extension whose operation declares `nullable: false` for operands that can be null keeps compiling, but gives its users the wrong type: PostgreSQL returns null when an argument of a `STRICT` function is null. Give such an operation two overloads: first the operands that cannot be null with `nullable: false`, then operands of any nullability with `nullable: true`, in that order, because the ORM's field methods read the last two overloads, and with the same result codec in both. In the implementation, replace `returns: { codecId, nullable: false }` with `returns: returnsNullOnNullInput(codecId, [self, other])`, imported from `@prisma/orm-family-sql/relational-core/expression` beside `buildOperation`, passing the operands as the caller gave them, before `toExpr`. Annotate the implementation's parameters, for example as `unknown`, because TypeScript does not infer them from overloads. Declare both overloads on the operation's type: the compiler does not report a missing one. An operation can have at most four overloads, because the ORM's `fns` keeps only the last four. An operation that can return null for operands that are not null declares `nullable: true` in one signature. An operation that never returns null needs no change.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - 'returns:\s*\{[^}]*nullable:\s*false'
        - 'Expression<\{[^}]*nullable:\s*false'
  - id: control-adapters-delete-signatures
    summary: |
      A command that writes contract signatures now removes, in the same write, the signature of each space the project no longer has. So `SqlControlAdapter` from `@prisma/orm-family-sql/family/control-adapter`, `MongoControlAdapter` and `PrismaCollectionOperations` from `@prisma/orm-family-mongo/family/control-adapter` each gain a required `deleteSignature`, and `SqlControlFamilyInstance` from `@prisma/orm-family-sql/family/control` gains a required `removeLeftoverSignatures`. `MigrationRunner.execute` and `ControlFamilyInstance.signSpaces` from `@prisma/orm-framework/components/control` take an optional `leftoverSignatures`; a runner reports an optional `removedSignatures` beside `perSpaceResults`, and `signSpaces` now returns `{ outcomes, removedSignatures }` in place of the array of outcomes.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(SqlControlAdapter|MongoControlAdapter|PrismaCollectionOperations|SqlControlFamilyInstance|signSpaces)\b'
  - id: ledger-read-failed-code
    summary: |
      A failed read of the ledger of applied migrations has its own code, `CONTRACT.LEDGER_READ_FAILED`. A target's control adapter wraps its `readLedger` in `withLedgerReadErrorHandling` from `@prisma/orm-framework/errors/execution`, not in `withSignatureReadErrorHandling`, so a read that fails with an error of the database or its driver says it could not read the ledger rather than the contract signature. Three kinds of error pass through `withLedgerReadErrorHandling` unchanged: a `CliStructuredError`, an error whose code begins `DRIVER.`, and an `InvariantError`. Any other error, including a plain one with a code such as `ECONNRESET`, becomes `CONTRACT.LEDGER_READ_FAILED`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"
      matches:
        - 'readLedger[\s\S]*withSignatureReadErrorHandling|withSignatureReadErrorHandling[\s\S]*readLedger'
  - id: missing-tables-runner-failure
    summary: |
      `@prisma/orm-family-sql/family/control` no longer exports `prismaTablesMissingSummary` and `prismaTablesMissingWhy`, and `@prisma/orm-family-mongo/family` and `@prisma/orm-family-mongo/family/control` no longer export `prismaCollectionsMissingSummary` and `prismaCollectionsMissingWhy`. A migration runner builds its `MIGRATION.PRISMA_TABLES_MISSING` failure with `prismaTablesMissingFailure` or `prismaCollectionsMissingFailure` from the same entry point, which return the failure with the same code, message, `why` and `meta`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"
      matches:
        - '\bprisma(?:Tables|Collections)Missing(?:Summary|Why)\b'
  - id: planner-conflict-kind-is-a-code
    summary: |
      A migration planner writes the documented dotted code of a conflict's situation as its `kind`, such as `MIGRATION.STATEMENT_REFUSED`, for warnings and refusals alike. The CLI reports each warning under that code, and stops with an internal error, naming the kind, when a warning's kind is not a dotted code. `SqlPlannerConflictKind` now lists codes in place of names, such as `MIGRATION.CHANGE_CANNOT_BE_PLANNED` for `typeMismatch`, and a `SqlPlannerConflict`'s `kind` is typed `` `MIGRATION.${string}` ``, so `plannerFailure` takes only conflicts whose kind is a code. The CLI also stops with an internal error, naming the target, when a refusal's kind is not a dotted code.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bkind\s*:\s*[''"`](?:typeMismatch|nullabilityConflict|indexIncompatible|rlsPolicyIncompatible|foreignKeyConflict|missingButNonAdditive|unsupportedOperation|controlPolicySuppressedCall|tableNameCaseChanged|statementRefused|documentsNotRewritten|requiredFieldNotFilled|fieldFillRefused|fieldRemovalRefused|typeChangeRefused|policy-violation)[''"`]'
        - '\b(?:MigrationPlannerConflict|SqlPlannerConflict|SqlPlannerConflictKind|plannerFailure)\b'
  - id: subjects-of-calls-takes-moved-variants
    summary: |
      `subjectsOfCalls` from `@prisma/orm-family-sql/family/control` requires `movedVariants` in its context: the variants that gain or lose a table of their own in the plan.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bsubjectsOfCalls\s*\('
  - id: sql-target-loads-contract-with-storage-checks
    summary: |
      A SQL target's `contractFromJson` and its client validation should read a contract with `deserializeContractAndCheckStorage` of its `SqlContractSerializerBase` subclass, not `deserializeContract`. The new method also refuses a field whose type is not its column's and the polymorphic storage the runtime cannot honour, as a contract source does when it builds a contract. `deserializeContract` checks only the structure, which is what reading a stored migration snapshot needs.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bdeserializeContract\b'
  - id: own-table-variant-definitions-join-their-base
    summary: |
      `buildSqlContractFromDefinition` refuses a definition whose variant (a model with `base`) has a table of its own that is not joined to its base's table: the variant's model must declare the base's primary key columns as its primary key, and a foreign key on them to the base's key. Otherwise it throws `CONTRACT.VARIANT_TABLE_NEEDS_BASE_KEY`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bbuildSqlContractFromDefinition\b'
  - id: missing-capability-list-default-removed
    summary: |
      `MissingRequiredCapabilities`, the `missingRequiredCapabilities` option of `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider`, is now only a refusal, `{ message }`: the form `{ kind: 'default', requiredCapabilities, onDefaulted }` is removed, and the refusal `{ kind: 'refuse', message }` loses its `kind`. `rebuildOfSourceGivenNoCapabilities`, `SourceRebuild`, `RebuildWithRequiredCapabilities`, `RebuildWithTargetCapabilities` and `TargetCapabilityOptions` are removed from the same path, with no replacement. A target's config refuses a Prisma schema that lists no capabilities, with the block to add, and passes its `capabilityMixins` to `prismaContract` itself.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])(?:rebuildOfSourceGivenNoCapabilities|SourceRebuild|RebuildWithRequiredCapabilities|RebuildWithTargetCapabilities|TargetCapabilityOptions)(?![\w$])'
        - '(?<![\w$])kind\s*:\s*[''"]default[''"]\s*,\s*requiredCapabilities(?![\w$])'
        - '(?<![\w$])missingRequiredCapabilities\s*:\s*\{\s*kind\s*:'
  - id: variant-model-collection-is-its-base-narrowed
    summary: |
      In the SQL ORM client, the collection of a variant model (declared with `@@base`), such as `db.orm.public.Bug`, is now `db.orm.public.Task.variant('bug')`. It reads and writes only rows of the variant, with the base model's fields and its own. Relations to a variant change the same way. This affects the tests and examples of an extension that use a polymorphic model.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
  - id: undefined-in-filter-objects
    summary: |
      In the SQL ORM client, a filter object may not have a field whose value is `undefined`; such a field used to be left out. It is a compile error where the type shows it, and throws `ORM.ARGUMENT_INVALID` (`problem: 'undefined-filter-value'`) or, for `cursor()`, `ORM.CURSOR_VALUE_MISSING` when the call runs. An optional filter is written with `.with((q) => value !== undefined && q.where({ field: value }))`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:where|first|firstOrThrow|whereUnique|cursor|orderBy|connect|disconnect|some|every|none|count)\s*(?:\?\.)?\('
        - '\[[''"](?:where|first|firstOrThrow|whereUnique|cursor|orderBy|connect|disconnect|some|every|none|count)[''"]\]'
        - '\[\s*[A-Za-z_$][\w$.]*\s*\]\s*(?:\?\.)?\('
  - id: with-result-must-be-an-object
    summary: |
      In the SQL ORM client, the function given to `with()` must return an object, such as a collection or a promise, or `undefined`, `null`, `false` or `''`, which leave the collection unchanged. Other results are a compile error and throw `ORM.ARGUMENT_INVALID`. A function that returns `any` gives the collection's type, where it gave `any`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.with\s*(?:\?\.)?\('
        - '\[[''"]with[''"]\]'
        - '\[\s*[A-Za-z_$][\w$.]*\s*\]\s*(?:\?\.)?\('
  - id: write-with-an-empty-filter-is-refused
    summary: |
      In the SQL ORM client, `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst` and `deleteFirst` throw `ORM.WHERE_MISSING` before anything is sent when the collection's filter has no condition, such as after `where({})`, a filter object built from data that came out empty, or `variant(...)` alone. They used to change every row. To change every row on purpose, write `where(all())`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst)\s*(?:\?\.)?\('
        - '\[[''"](?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst)[''"]\]'
  - id: variant-is-not-a-filter
    summary: |
      In the SQL ORM client, `variant(...)` no longer marks the collection as filtered in the types, so `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst` and `deleteFirst` straight after it are a compile error. Write `variant(...).where(...)`, or `variant(...).where(all())` for every row of the variant.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.variant\s*\('
  - id: write-constraint-name
    summary: |
      The bulk writes of a SQL ORM collection name their requirement `CallWhereFirstOrPassAllToWhereForEveryRow` in compile errors, where they named `HasWhere`: filter the collection, or write `where(all())` to write every row.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bHasWhere\b'
        - '\bFiltered<'
  - id: nested-missing-where-code
    summary: |
      A nested `updateFirst` or `deleteFirst` on a to-many relation without a `where` that filters throws `ORM.WHERE_MISSING`, where it threw `ORM.ARGUMENT_INVALID` with `problem: 'missing-where'`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - 'missing-where'
  - id: collection-state-where-all
    summary: |
      `CollectionState` of the SQL ORM client has a required property `whereAll`, which is `true` when `where(all())` said that a write covers every row the filters before it match; `where(all())` removes no filter, so after `where({ tenantId }).where(all())` a write covers that tenant's rows.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bCollectionState\b'
        - '\bvariantFilter\b'
  - id: collection-state-where-called
    summary: |
      `CollectionState` of the SQL ORM client has a required property `whereCalled`, which is `true` once `where` was called, also when it added no condition.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bCollectionState\b'
        - '\bemptyState\b'
  - id: distinct-and-group-columns-are-column-references
    summary: |
      In the SQL ORM client, `CollectionState.distinct` and `distinctOn`, `GroupedCollection.groupByColumns`, and the `column` of an `AggregateSelector` and of an `IncludeScalar`, hold column references (`ColumnRef`, with the table and the column) instead of column names. `ref.column` gives the old name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:distinct|distinctOn|groupByColumns)\b(?!\s*\()'
        - '\bAggregateSelector\b|\bIncludeScalar\b|kind:\s*[''"](?:aggregate|includeScalar)[''"]'
  - id: include-of-a-variant-names-its-base
    summary: |
      In the SQL ORM client's collection state, an include of a relation whose target is a variant model names the base model: `IncludeExpr.relatedModelName`, `relatedNamespaceId` and `relatedTableName` are the base's, and `nested.variantValue` is the variant's discriminator value. When the relation joins on a field of the variant's own table, the new `targetVariantValue` says that `targetColumns` are on that table.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\brelated(?:ModelName|NamespaceId|TableName)\b'
  - id: include-expr-alias
    summary: |
      `IncludeExpr` (exported from `@prisma/orm-family-sql/orm-client`), the element type of the SQL ORM client's `CollectionState.includes`, has a new required property `alias`: the name the include's value has in a storage row. It is not always `relationName`, because a column of the table can have that name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bIncludeExpr\b'
        - '\brelationName\b'
  - id: creates-honor-where
    summary: |
      In the SQL ORM client, `create()`, `createAll()`, `createAndCount()` and `upsert()` on a collection filtered with `where()` or `whereUnique()` now write only rows inside the filter. After the write they read the rows back with the filter in the same transaction, and throw `ORM.ARGUMENT_INVALID` (`problem: 'row-outside-filter'`) and roll the write back when one is outside it; the filter used to be ignored. `upsert()` also refuses to update an existing row outside the filter (`problem: 'existing-row-outside-filter'`). A filtered write needs a primary key or a unique key on the table and a contract that requires `conn.interactiveTransactions`. It runs in a transaction and adds reads: one after a create, per batch of keys (per row on an MTI variant), and for an upsert one or two before the write and one after.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:create|createAll|createAndCount|upsert)\s*(?:\?\.)?\('
        - '\[[''"](?:create|createAll|createAndCount|upsert)[''"]\]'
  - id: creates-refuse-paging
    summary: |
      In the SQL ORM client, `create()`, `createAll()`, `createAndCount()` and `upsert()` on a collection with a limit, an offset, a cursor, `distinct()` or `distinctOn()` are refused with `ORM.ARGUMENT_INVALID`; they ignored them before. An order is still accepted.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:create|createAll|createAndCount|upsert)\s*(?:\?\.)?\('
        - '\[[''"](?:create|createAll|createAndCount|upsert)[''"]\]'
  - id: create-needs-variant
    summary: |
      In the SQL ORM client, creating a row of a polymorphic model (one with `@@discriminator`) needs `variant(value)`. `create()`, `createAll()`, `createAndCount()` and `upsert()` on the base model, and a nested `create()` on a relation whose target is the base model, no longer compile without it, and throw the new code `ORM.VARIANT_REQUIRED` at run time, also when the discriminator has a default.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\.(?:create|createAll|createAndCount|upsert)\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"](?:create|createAll|createAndCount|upsert)[''"]\]'
  - id: variant-create-needs-required-fields
    summary: |
      In the SQL ORM client, a create through `variant(value)` needs every field the variant declares required, unless the field has a default or a generator. A row without it, or with `null`, no longer compiles, and throws the new code `ORM.FIELD_REQUIRED` at run time; on a variant that shares its base model's table it used to be stored with null.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\.variant\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\.(?:create|createAll|createAndCount|upsert)\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"](?:create|createAll|createAndCount|upsert)[''"]\]'
  - id: relation-write-keeps-the-variant
    summary: |
      In the SQL ORM client, when the discriminator of a polymorphic model is also a foreign key, a relation callback can no longer give a row another variant. A `create` or `connect` on that relation, or from the row it points to, that would store another discriminator throws `ORM.FIELD_IMMUTABLE`, and the write is rolled back. It used to store the row as another variant.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\.\s*(?:connect|create)\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"](?:connect|create)[''"]\]'
  - id: create-needs-foreign-key-or-callback
    summary: |
      In the SQL ORM client, `create()` with a row that leaves out a required field a relation uses as its key no longer compiles unless the row has a relation callback. Such a field is a foreign key, as `authorId`, or a field that another model's relation points to, as an `id` without a default. It used to compile, and the database refused the row. This applies to every model, polymorphic or not.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.create\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
  - id: error-meta-variant-is-the-discriminator-value
    summary: |
      In the errors of the SQL and MongoDB ORM clients, `meta.variant` is always the variant's discriminator value, such as `bug`. In `ORM.OPERATION_UNSUPPORTED` with `reason` `mti-variant` or `variant-already-selected` it was the name of the variant's model, which is now in `meta.variantModel`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '[''"](?:mti-variant|variant-already-selected)[''"]'
        - '\bmeta\s*(?:\?\.|\.)\s*variant\b'
        - '\bmeta\s*(?:\?\.)?\s*\[\s*[''"]variant[''"]\s*\]'
        - '\{[^{}]{0,200}\bvariant\b[^{}]{0,200}\}\s*(?::[^=;]{0,200})?=\s*[^;=]{0,200}\bmeta\b'
        - '\bmeta\s*:\s*\{[^{}]{0,200}\bvariant\b[^{}]{0,200}\}'
  - id: upsert-conflict-on-is-a-list
    summary: |
      In the SQL ORM client, `upsert()`'s `conflictOn` is now the list of the field names of the key to resolve conflicts on, such as `conflictOn: ['email']`, as `createAll()` and `createAndCount()` take it. It took field-to-value pairs, such as `conflictOn: { email: 'a@example.com' }`, and read only the field names: the row was always found by the `create` values. The object form is a type error and is refused at run time with `ORM.ARGUMENT_INVALID`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*\.upsert\s*(?:\?\.)?\()[\s\S]*\bconflictOn\b'
  - id: conflict-on-names-one-conflict-target
    summary: |
      In the SQL ORM client, `conflictOn` in `upsert()`, `createAll()`, `createAndCount()` and a nested `create()` must name exactly the fields of one conflict target the contract declares, in any order: the primary key, a unique constraint, or a unique index over plain columns with no `where` condition. Part of a compound key, a field that is not unique, two keys at once, a field named twice, an empty list, or a column only an undeclared, partial or expression index covers is refused at run time with `ORM.ARGUMENT_INVALID`, which names the model's targets. Where the client's contract type names the model's keys, as the emitted `Contract` from `contract.d.ts` does, all but a field named twice are type errors too; where it does not, such as a client typed `Contract<SqlStorage>`, any field names compile and only the run-time check refuses them.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bconflictOn\b'
  - id: variant-upsert-refuses-other-variant-row
    summary: |
      In the SQL ORM client, `upsert()` on a collection narrowed with `variant(value)` to a variant stored in the base table rejects with the new code `ORM.VARIANT_KEY_CONFLICT` when its conflict values are held by a row of another variant, and leaves that row unchanged; it used to update that row and return it. Without `where()` or `whereUnique()`, it checks its row with a `SELECT` after the upsert, in a transaction, and is refused before it writes on a contract that does not require `conn.interactiveTransactions` (`ORM.CAPABILITY_MISSING`), on a queryable that cannot open a transaction (`ORM.OPERATION_UNSUPPORTED`, `reason: 'no-transaction'`), and, without `db.returning`, when a conflict value is null (`reason: 'null-conflict-value'`).
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\.upsert\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"]upsert[''"]\]'
  - id: upsert-refuses-another-unique-index
    summary: |
      On MySQL and MariaDB, `upsert()` in the SQL ORM client is refused with `ORM.CAPABILITY_MISSING` when the `create` values can also collide on another unique index of the table, as it already was for another unique constraint or primary key. These databases apply the update to a row that collides on any unique key, so such a call could update a row `conflictOn` does not name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.upsert\s*(?:\?\.)?\('
  - id: variant-collection-class-refused
    summary: |
      In the SQL ORM client, a custom collection class can no longer be registered for a variant model, a model declared with `@@base`. `collections: { Bug: BugCollection }` is a type error, and creating a client with it throws `ORM.ARGUMENT_INVALID`, which names the base model. Move methods that use only base fields to a class for the base model, and turn methods that use the variant's own fields into fragments made with `db.orm.public.Bug.fragment(...)`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])collections\s*:'
  - id: predicate-result-has-no-node-methods
    summary: |
      A predicate operation called on an ORM field, such as `p.title.ilike('%x%')`, returns a Boolean field instead of a syntax-tree node, so a node method such as `.not()` on it no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<!(?<![\w$])fns)\.(?:ilike|fullTextMatches|dwithin|contains|within|intersects|intersectsBbox|stDwithin|stContains|stWithin|stIntersects|stIntersectsBbox)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*\.(?:not|toExpr|accept|rewrite|fold|collectColumnRefs|collectParamRefs|baseColumnRef)\('
  - id: predicate-result-is-not-a-node
    summary: |
      A predicate operation called on an ORM field no longer returns a syntax-tree node; an annotation as `AnyExpression` no longer compiles, and a cast to a node class such as `OperationExpr` or an `instanceof` check must take the node from `buildAst()` first.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*(?<!(?<![\w$])fns)\.(?:ilike|fullTextMatches|dwithin|contains|within|intersects|intersectsBbox|stDwithin|stContains|stWithin|stIntersects|stIntersectsBbox)\()[\s\S]*\b(?:AnyExpression|OperationExpr)\b'
  - id: value-result-comparison-is-a-condition
    summary: |
      A comparison on the result of a value operation, such as `p.title.fullTextRank(q).gt(0.1)`, returns a Boolean field instead of a syntax-tree node, so a node method such as `.not()`, a read of a node member, or an annotation as `AnyExpression` no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\.(?:fullTextRank|fullTextHeadline|cosineDistance|cosineSimilarity|distance|distanceSphere|stDistance|stDistanceSphere)\((?:[^()]|\([^()]*\))*\)\s*\.(?:eq|neq|gt|gte|lt|lte|like|in|notIn|isNull|isNotNull)\((?:[^()]|\([^()]*\))*\)\s*\.(?:not\(|kind\b|left\b|right\b|op\b|accept\(|rewrite\()'
  - id: and-or-not-with-operation-results
    summary: |
      `and`, `or` and `not` from the `orm-client` path, called with a predicate result or a comparison on a value result and no operand that is a node, no longer return a node. They return an expression, or for a spread a node or an expression, so a node method or member on the result no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:and|or|not)\((?:[^()]|\([^()]*\))*\)\s*\.(?:not\(|exprs\b|kind\b|expr\b)'
  - id: inferred-condition-type
    summary: |
      A variable or array whose type TypeScript inferred from one condition refuses a later condition of another type: a node after a predicate result or a comparison on a value result, or an expression without methods after a field comparison or a condition from `fns`.
  - id: fns-and-or-typed-by-predicate-results
    summary: |
      `fns.and` and `fns.or` count a predicate result or a comparison on a value result among their operands with its own nullability, so their result may be typed not nullable.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\bfns\.(?:and|or)\('
  - id: exact-condition-type-in-type-tests
    summary: |
      A type test that asserts the exact type of a condition, such as `expectTypeOf(p.views.gt(1)).toEqualTypeOf<Expression<...>>()`, fails, because a condition is now a Boolean field.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - 'toEqualTypeOf<\s*(?:Expression|FunctionCondition|AnyExpression)\b'
  - id: comparison-methods-takes-the-contract
    summary: |
      The fifth type parameter of `ComparisonMethods` from `@prisma/orm-family-sql/orm-client` is the contract, where it was the codec id of the condition its methods return. A codec id such as `'pg/bool@1'` there no longer compiles. The type describes the ORM client's own fields and was never meant to be written by hand: write the field's type, `CodecField`, instead.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bComparisonMethods\b'
  - id: mongo-undefined-filter-value-is-refused
    summary: |
      The MongoDB ORM's `where` refuses a filter value that is `undefined`, with `ORM.ARGUMENT_INVALID`, where it used to leave the field out or, in a filter expression, send it as `null`. It refuses a key of an embedded document and an item of a list too, and `where({ field })` with a value that may be `undefined` no longer compiles.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.where\s*(?:\?\.)?\('
        - '\[[''"]where[''"]\]'
        - 'MongoFieldFilter\.'
        - 'Parameters<typeof [^>]*\.where>'
  - id: mongo-write-with-an-empty-filter-is-refused
    summary: |
      The MongoDB ORM's `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst`, `deleteFirst` and `upsert` throw `ORM.WHERE_MISSING` when the collection has no condition. A write after `variant(...)` alone is newly refused; one after `where({})` was refused before with a plain error. `where(all())` lets the four bulk writes change every document.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst|upsert)\s*(?:\?\.)?\('
        - '\[[''"](?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst|upsert)[''"]\]'
  - id: mongo-prepared-parameter-undefined
    summary: |
      Running a MongoDB prepared statement with a declared parameter set to `undefined` throws `RUNTIME.PREPARE_MISSING_PARAM` with `meta.problem: 'undefined-param-value'`; the parameter's name moved from `details.name` to `meta.name`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - 'PREPARE_MISSING_PARAM'
---

# 8.0.0-rc.29 → 8.0.0-rc.30 — Extension-author upgrade instructions

# Order of the steps

Skip any entry whose `detection` finds nothing. An entry that names a "target" or a "control adapter" is only for a package that adds a database to Prisma.

1. **Before you upgrade:** every database your example and test projects keep is at `8.0.0-rc.29`, with no pending migration. A database created anew on each run needs nothing.
2. **Bump and install:** fix the `@prisma/cli-engine` pins (`engine-pin-moves-to-0-12-5`), move every `@prisma/orm-*` package and `prisma` together, and install once.
3. **Stored files:** if a bundled file lacks its format version, run the script of `format-version-0-refused` before any other `prisma` command.
4. **Contract sources,** without emitting yet: "Contract sources", for the contract the extension ships and for each example and test project.
5. **Emit once** in each project, and plan a migration where the storage hash changed: "Emit, plan and sign".
6. **Extension code:** "Names and signatures an extension uses", "PostGIS operations", "Middleware and collection methods", then "Code that adds a database".
7. **ORM code** in the extension, its examples and its tests: "ORM client, SQL", "Conditions and operation results in the SQL ORM client", "ORM client, MongoDB".
8. Type-check, test and build, then publish, unless you go straight on to 8.0. In the release notes, tell applications what they must declare (`pack-declares-no-extension`), and that their databases must be signed again, as the application guide of this release says.

# Install

## `engine-pin-moves-to-0-12-5`

What the detection finds: every declaration of `@prisma/cli-engine` in any `package.json` or `pnpm-workspace.yaml`, in YAML or JSON form: a dependency line, an `overrides` or `resolutions` entry, a catalog entry, or a pnpm `"<package>>@prisma/cli-engine"` key, including one in a workspace-root `package.json` that lists no `@prisma/orm-*` package. It skips a plain `0.12.5`, the version the toolchain peers. It also matches an exact pin in npm's object form, `{ ".": "0.12.5" }`, which needs no change. Not every match needs a change: judge each one by the lists below.

Leave these as they are:

- A pin that is exactly `0.12.5`, including npm's object form `{ ".": "0.12.5" }`.
- npm's nested override under a package that is not an `@prisma/orm-*` package and does not depend on one, such as `"some-package": { "@prisma/cli-engine": "0.11.0" }`. It applies only below that package.
- pnpm's `"some-package>@prisma/cli-engine"` when `some-package` is not an `@prisma/orm-*` package, even if it depends on one. It applies only to that package's own dependency on the engine.
- A pin in a `package.json` that lists no `@prisma/orm-*` package, such as a workspace root, when no package of the workspace takes the engine from it together with the ORM toolchain.

Change every other `@prisma/cli-engine` version, such as `0.12.4`, `0.12.3`, `0.12.2`, `0.10.4`, `0.11.0`, `^0.12.2` or `^0.12.5`, to exactly `0.12.5`, then reinstall. The toolchain peers that exact version, so a range that allows any other version, newer ones included, can install an engine it refuses.

- **A dependency line** in a `package.json` that lists an `@prisma/orm-*` package.
- **A top-level `overrides` or `resolutions` entry,** such as npm's `"@prisma/cli-engine": "0.11.0"` or `"@prisma/cli-engine": { ".": "0.11.0" }`, or Yarn's `"**/@prisma/cli-engine"`. It pins the engine for every package of the workspace, so change it even in a root `package.json` that lists no `@prisma/orm-*` package. In npm's object form, change the value of `"."`. npm refuses an override of a package that the same `package.json` also depends on directly unless both are written the same, so write such a direct dependency the same as the override.
- **npm's nested override under an `@prisma/orm-*` package, or under a package that depends on one,** such as `"@prisma/orm-toolchain": { "@prisma/cli-engine": "0.11.0" }`. It applies to every copy of the engine below that package.
- **pnpm's `"<package>>@prisma/cli-engine"` when `<package>` is an `@prisma/orm-*` package,** such as `"@prisma/orm-toolchain>@prisma/cli-engine"`. It applies to that package's own dependency on the engine.
- **A `pnpm-workspace.yaml` pin,** when a package that takes the engine from it lists an `@prisma/orm-*` package. The detection matches every `pnpm-workspace.yaml` that declares the engine, whatever its packages are.
- **An override nested more than one level down,** such as npm's `"a": { "b": { "@prisma/cli-engine": "0.11.0" } }`, by the rule for the package it is scoped under.
- **A workspace-root pin that an ORM package uses.** For example, a root `package.json` lists `"devDependencies": { "@prisma/cli-engine": "0.11.0" }`, and `apps/web` lists `@prisma/orm-postgres` and takes the engine from the root: change the root pin to `0.12.5`.

## `command-context-gains-cli`

For every file matched by `detection`, find each object literal the code builds as a `CommandContext` itself, for example a test double passed to a command's handler. Add the new field `cli: { name, version }`: the command users type and the version of the CLI running the command, such as `cli: { name: 'prisma', version: '8.0.0' }`. A file that gets its contexts from `createTestCli` needs nothing: it builds them with the `name` and `version` it is given, `prisma-test` and `0.0.0` by default.

# Stored files

## `format-version-0-refused`

`8.0.0-rc.26` added `formatVersion` to every file Prisma stores, and its upgrade guide shipped a script that adds it to existing files. The release candidates from `8.0.0-rc.26` to `8.0.0-rc.29` still read a bundled `migration.json` or head ref without it, so an extension could skip that script. This release reads only files that have it, so an application that installs such an extension cannot load it: a bundled `migration.json` or head ref without `formatVersion` is refused with `MIGRATION.FORMAT_VERSION_MISSING`, and a bundled `contract.json` or snapshot that still has `"schemaVersion": "1"` with `CONTRACT.FORMAT_VERSION_MISSING`.

Run the script of the `stored-files-format-version` change in the `8.0.0-rc.25` to `8.0.0-rc.26` guide. Run it once for each extension package folder, giving it the folder in place of `.`, the working directory. `<skill>` is the folder of the `prisma-8` skill you read this guide from:

```sh
node <skill>/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/stored-files-format-version/stored-files-format-version.ts .
```

The script puts `"formatVersion": 1` in each file that lacks it, in place of `"schemaVersion": "1"` in a contract. From a ref file it also removes any field a ref does not have, and lists each one. No hash changes. A contract that has never had that guide's `contract-hash-inputs` step also needs it: follow the guide for what to do before and after it. When every file is upgraded, rebuild the extension. It is published in the last step, unless you go straight on to 8.0.

# Contract sources

## `pack-declares-no-extension`

A composed extension whose contract declares a PostgreSQL extension now stops every command when the configuration loads:

```text
The extension package "<id>" (version <version>) in your extensions list declares the database extension "<name>" in its contract, but Prisma expects your contract to declare each database extension and an extension package to declare none. Upgrade the package that provides "<id>" to a version that does not declare it, such as the one released with your prisma version, and add `namespace unbound { extension <name> {} }` to your contract, which keeps the extension wherever the search path finds it, as the package did, or `extension <name> {}` to put it in your default namespace.
```

1. Remove the `extension <name> {}` block, or the `extension('<name>', …)` entity, from your extension's contract source, and emit the contract again.
2. If the contract now describes nothing your extension installs in the database (no tables, types or other objects), remove the contract space: delete `contractSpace` from the control descriptor, the contract source and its emitted `contract.json` and `contract.d.ts`, the `migrations/` folder, and the `prisma.config.ts` that emitted them. Keep the codecs, data types, query operations and codec control hooks. pgvector, PostGIS and citext do this.

   Otherwise plan a migration from the old head to the new contract. Because the old head declared the extension and the new one does not, the plan holds a `dropExtension` operation. Remove it from the migration's `operations` in `migration.ts` and run the file with `node`: the application's contract now creates and keeps the extension, and a drop would fail while its columns exist, or remove it from a database that still needs it.
3. Tell your users, in your README and release notes, to declare the extension in their contract, normally `extension <name> {}` for schema `public`, which works on every new database. A database that has the extension in another schema needs that one named, as in `namespace extensions { extension <name> {} }`. An extension that installs only into a schema of its own, as `pg_search` does into `paradedb`, is declared as `namespace unbound { extension <name> {} }`, which accepts it wherever the search path finds it. Their columns name your types with no schema, so the extension's schema must be on the search path of the connections that run migrations and queries. Also tell those who already have migrations to put `this.createExtension({ schema: 'public', extension: '<name>' })` before the first operation in them that uses your type, and to run that `migration.ts` with `node`: your own migration no longer creates the extension first, so without this a new database stops with `type "<type>" does not exist`. For an extension declared in `namespace unbound`, leave `schema` out of the call.

An application that composed the old version keeps a signature row for your space. Once `contract emit` has removed the space's folder, the next `db init`, `db update` or `db migrate` that applies a migration removes the row, and so does a `db sign` in which every space signs; until then the row is harmless.

## `pgvector-postgis-citext-carry-no-contract-space`

Read nothing from the `contractSpace` of these descriptors: there is none. A test or tool that materialised their pinned files under `migrations/<id>/` writes nothing for them now.

## `postgres-define-contract-lists-capabilities`

Do this before you emit: until the source has a list, the emit refuses it. A stored `contract.json` needs nothing.

In each `defineContract` call from `@prisma/orm-postgres/contract-builder` that has no `requiredCapabilities`, add the list to its first argument, as an application does:

```ts
import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver], extensions: { pgvector } },
  ({ field, model }) => ({
    // ...
  }),
);
```

`[...postgres18, ...postgresDriver]` is the list the contract required before by default. Writing the list does not change what the contract requires. This release does add keys to the PostgreSQL lists, though, so the contract's profile hash changes once, and each database is signed again, as "Emit, plan and sign" says. A contract space the extension ships may list less, only the capabilities its own tables use. `detection` finds every file that calls the PostgreSQL `defineContract`, including one where a call already has the list: check each call. Type-checking the extension also reports each call without it.

The PostgreSQL configs of the extension's example and test projects need the list too. `detection` finds a config whose contract entry is a schema path, or a name or a call whose value it cannot see, such as `contract: schema`: look up what that gives, and skip it when it is a TypeScript contract. It also finds every file that calls `prisma7Schema`; a source the config builds itself is found by `built-source-lists-capabilities`:

- **A Prisma schema given by path,** such as `contract: './prisma/contract.prisma'`: if neither the schema nor the config entry lists capabilities, add a top-level block to the schema, one member per line: `capabilities {`, `+postgres18`, `+postgresDriver`, `}`. Without it, `prisma contract emit` fails and shows the block.
- **`prisma7Schema(path)`:** pass `{ requiredCapabilities: [...postgres18, ...postgresDriver] }` as its second argument, with both lists from `@prisma/orm-postgres/config`. Without it, the call is a type error and is refused.
- **A source the config builds itself with `prismaContract(path, { ... })`:** add `requiredCapabilities: [...postgres18, ...postgresDriver]` to its options, unless the schema has a top-level `capabilities` block. A block that includes `+postgres18` needs `capabilityMixins` from `@prisma/orm-postgres/config` in the options. Without either, it is refused with `CONTRACT.ARGUMENT_INVALID`.
- **`prisma7Contract(path, { ... })`:** add `requiredCapabilities: [...postgres18, ...postgresDriver]` to its options. A Prisma 7 schema has no `capabilities` block, so the list goes only there. Without it, the call is a type error and is refused when the config loads.

## `built-source-lists-capabilities`

`detection` finds each file that calls `prismaContract`, even one that also names `requiredCapabilities`, so check each call's options. It also finds each file that imports the provider, so a call through a renamed or namespace import is found too. Expect the config of the extension's contract space, and the configs and tests of its example projects. If the schema the call names has a top-level `capabilities` block, leave it as it is, but if the block includes a list by name, such as `+postgres18`, make sure the options have `capabilityMixins` from that database's `/config`. Otherwise:

- **A contract space the extension ships** lists only what its own tables use, so that it does not require more of an application's database than it needs. Pass those keys in the options, such as `requiredCapabilities: ['db.scalarList']` for a schema with a scalar list. If its tables use none, pass `requiredCapabilities: []`. Under the core `defineConfig` the emitted contract is then the one it emitted before. Under the PostgreSQL `defineConfig` it got the default list before, so its profile hash changes: its databases are signed again, as "Emit, plan and sign" says.
- **A contract of an example project or a test** lists what an application would: `requiredCapabilities: [...postgres18, ...postgresDriver]`, imported from `@prisma/orm-postgres/config`, or the lists of the database it uses, from that database's `/config`. A `capabilities` block that includes the lists by name works too, when the options also have `capabilityMixins` from the same `/config`.

A target package that gives `prismaContract` its own refusal, in `missingRequiredCapabilities`, changes nothing: its message is still the one shown.

## `built-prisma7-source-lists-capabilities`

Add `requiredCapabilities: [...postgres18, ...postgresDriver]` to the options of each `prisma7Contract` call, with both lists imported from `@prisma/orm-postgres/config`. A file with several calls can still have one without it; type-check the extension, which reports each one.

## `capability-lists-gain-outer-joins` and `postgres-lists-gain-index-nulls-order`

| List | New keys |
| --- | --- |
| `postgres15` to `postgres18` | `db.fullJoin`, `db.rightJoin`, `db.indexNullsOrder` |
| `mysql8_4`, `mariadb10_11` | `db.rightJoin` |

You change nothing in the source for this. A contract built from one of these lists, also with keys filtered out of it, gets the keys and a new `profileHash` from the next `prisma contract emit`: the contract the extension ships, and those of its example and test projects. The `storageHash` stays the same, so no migration is needed.

A contract whose keys are written out one by one does not change. Add one of the keys to it only when an entry below asks for it.

`detection` also matches the snapshots under `migrations/snapshots/`. They are the history of past migrations: leave them as they are, apart from what `prisma contract emit` rewrites itself.

## `transaction-needs-driver-capabilities`

In every file matched by `detection` in an extension, its example projects or its test projects, check each capability list of a MySQL, MariaDB or SQLite contract on its own; a file can hold several lists, or import the driver's list for another one. Leave a list that already includes the driver's list or `conn.interactiveTransactions`. To every other list, add the driver's list beside the database's list:

- In a Prisma schema's `capabilities` block, add `+mysqlDriver` after `+mysql8_4`, `+mariadbDriver` after `+mariadb10_11`, or `+sqliteDriver` after `+sqlite3_38` or `+sqlite3_39`.
- In `requiredCapabilities`, in `defineContract` or in the config's `contract: { path, requiredCapabilities }` entry, add `...mysqlDriver`, `...mariadbDriver` or `...sqliteDriver`, and add that name to the file's import from the same module as the database's list (`@prisma/orm-mysql/contract-builder` or `@prisma/orm-mysql/config`, and the same for MariaDB and SQLite).

Writes through a filter and `upsert()` on a variant need the same key (`creates-honor-where`, `variant-upsert-refuses-other-variant-row`).

A list that writes its keys out without a version list, such as a `capabilities` block of `db.` keys alone, is not matched by `detection`. If it lacks `conn.interactiveTransactions`, the type-check in `transaction-needs-a-contract-type-that-requires-it` and the run-time refusal report it; add the key or the driver's list there too.

Code that never calls `transaction()` is not affected; the driver's list is still what `prisma orm init` writes.

## `transaction-needs-a-contract-type-that-requires-it`

After the emit, type-check the extension, its example projects and its test projects, and fix every error whose message names `` `transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions` ``. The files `detection` matches are only a hint: the contract's type is often written in one file, such as a helper that builds the client, and `transaction()` called in another, so follow each error to where the contract is typed:

- If the contract comes from an emitted `contract.json`, give `contractFromJson` the emitted type: `contractFromJson<Contract>(contractJson)`, with `import type { Contract } from './contract.d.js'`, as `prisma orm init` writes it (the path of the emitted `contract.d.ts`). Its list names `conn.interactiveTransactions` once the source lists the driver's capabilities (see `transaction-needs-driver-capabilities`).
- If the contract is built by hand or by a helper, and its `requiredCapabilities` includes `'conn.interactiveTransactions'`, intersect its type with one that names the keys it requires:

  ```ts
  import type { SqlStorage } from '@prisma/orm-family-sql/contract/types';
  import type { InteractiveTransactionsCapability } from '@prisma/orm-family-sql/runtime';
  import type { Contract } from '@prisma/orm-framework/contract/types';

  type TransactionalContract = Contract<SqlStorage> & {
    readonly requiredCapabilities: readonly (InteractiveTransactionsCapability | 'db.returning')[];
  };
  ```

  List in the union every key the contract requires, as in `'db.returning'` here: a list typed with `conn.interactiveTransactions` alone would refuse the contract's other keys.

  Import `InteractiveTransactionsCapability` from `@prisma/orm-family-sql/runtime`, the package that defines it; the database packages re-export it for applications. Type the contract value as `TransactionalContract`, or pass it as the type argument where the contract is read, such as `contractFromJson<TransactionalContract>(json)`.

Leave a contract that does not require `conn.interactiveTransactions` as it is: its `transaction()` call is refused at run time too, and needs the change above instead.

## `outer-joins-need-capabilities`

Search for these calls now, and change the capability list where one of the first four cases needs it. After the emit, type-check the project, including its tests and its migrations, and find each `outerFullJoin()` or `outerRightJoin()` that is now an error. The error names the key the contract lacks.

- **PostgreSQL.** If the contract's `contract.json` lacks the key, its keys are written out one by one: add `db.fullJoin` or `db.rightJoin` to its `capabilities` block or its `requiredCapabilities`.
- **MySQL and MariaDB, `outerRightJoin()`.** The same: a list written out one by one lacks `db.rightJoin`; add it.
- **MySQL and MariaDB, `outerFullJoin()`.** These databases have no `FULL JOIN`, and the query failed before when it was built. Rewrite it as a left join together with the rows of the other table that match nothing, for example with two queries, or as one statement through the raw lane, ``db.raw.sql`...` ``, with a `LEFT JOIN` and a `UNION ALL`. Do not add `db.fullJoin` to the contract: signing refuses a key no version of the database provides.
- **SQLite.** Find the SQLite version of every process that opens the database with `SELECT sqlite_version()`. Every Node.js 24 release bundles a SQLite newer than 3.39. If every one is 3.39 or newer, replace `+sqlite3_38` with `+sqlite3_39` in the `capabilities` block, or `...sqlite3_38` with `...sqlite3_39` in `requiredCapabilities` (and `sqlite3_38` with `sqlite3_39` in its import from `@prisma/orm-sqlite/contract-builder` or `@prisma/orm-sqlite/config`). If any is older than 3.39, it cannot run these joins: rewrite the query as for `outerFullJoin()` on MySQL, or, for `outerRightJoin()`, as an `outerLeftJoin()` with the two tables swapped.
- **A contract typed too widely.** If the contract's `contract.json` already lists the key, the client's contract type does not name its keys. A contract typed wide, such as `Contract<SqlStorage>`, a type built from it, a contract made by a test helper, or `contractFromJson` given a broad type argument, names no capability. Give `contractFromJson` the emitted type: `contractFromJson<Contract>(contractJson)`, with `import type { Contract } from './contract.d.js'`, the path of the emitted `contract.d.ts`. For a contract built by hand, intersect its type with one whose `requiredCapabilities` lists every key the contract requires, `db.fullJoin` or `db.rightJoin` among them.
- **A data transform in an existing migration.** A `migration.ts` builds its queries over the snapshot of its end contract, which an earlier release wrote without these keys, so the call is a type error there. If the migration's end contract is the current contract, `prisma contract emit` has already rewritten that snapshot with the keys, and the error is gone after the emit. Otherwise the migration is history: `db migrate` reads its `ops.json`, which already holds the SQL the transform built, so it applies unchanged, also to a new database. Do not edit the snapshot and do not run the `migration.ts` again. Mark the call so the project type-checks, with a comment saying why: `// @ts-expect-error the end contract of this applied migration predates db.fullJoin; its SQL is in ops.json` (or `db.rightJoin`). Running the marked `migration.ts` would now fail with `ORM.CAPABILITY_MISSING`, which does not matter, because `db migrate` applies the migration's `ops.json` and never runs the file.

## `index-nulls-needs-capability`

`detection` finds each Prisma schema with a `sort(...)` that places nulls. At the emit, a schema whose contract lists its capabilities and lacks the key is refused at each such `sort(...)` with `PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET`, whose message names the field and `db.indexNullsOrder`:

- **PostgreSQL, a contract built from `+postgres15` to `+postgres18`** (or from `postgres15` to `postgres18` in `requiredCapabilities`): the list has the key, and nothing needs to change.
- **PostgreSQL, a contract whose keys are written out one by one:** add `db.indexNullsOrder` to the `capabilities` block, or to `requiredCapabilities`.
- **MySQL, MariaDB and SQLite:** no version of these databases provides `db.indexNullsOrder`. Remove the `nulls:` argument from the `sort(...)`, keeping its direction; a `sort(...)` left with neither a direction nor `nulls:` becomes the plain field. These databases cannot hold a nulls placement in an index, so removing it changes no database. Do not add the key to the contract: signing refuses a key no version of the database provides.

## `index-type-without-column-order`

Remove the `sort(...)` and write the plain field, or leave out `type:` if a B-tree index is meant, which keeps the order. The error names the index and the column. No database has the index as it was written, so nothing changes in a database that Prisma migrated.

## `removed-renamed-type-names` and `removed-renamed-type-helpers`

The names renamed during the release candidates, which since then warned with `PSL_DEPRECATED_SCALAR_NAME`, are removed. Each replacement gives the same codec, so rewriting a name does not change a contract.

| Target | Old name | Write instead |
| --- | --- | --- |
| PostgreSQL | `SmallInt` | `Int2` |
| PostgreSQL | `BigIntNumber` | `Int8Number` |
| PostgreSQL | `Numeric(p, s)` | `NumericString(p, s)` |
| PostgreSQL | `UnboundedInt` | `NumericBigInt` |
| PostgreSQL | `Real` | `Float4` |
| PostgreSQL | `VarChar(n)` | `Varchar(n)` |
| PostgreSQL | `VarBit(n)` | `Varbit(n)` |
| SQLite | `BigIntNumber` | `IntegerNumber` |
| MongoDB | `Int64` | `Int64BigInt` |
| PostgreSQL, SQLite, MySQL and MariaDB | `sql.String(n)` | `sql.Varchar(n)` |

The convenience calls give the same types too, such as `Int(storage: int2)` for `Int2` and `BigInt(as: number)` for `Int8Number` or SQLite's `IntegerNumber`; either form is correct.

Run the script from the extension's root:

```sh
node <path to this guide>/scripts/removed-renamed-type-names/rename-removed-type-names.ts
```

What it rewrites:

- It finds each `prisma.config.*` and reads which target it imports. It rewrites the schemas that config reads, as a path or a contract entry's `path`, and the TypeScript and JavaScript contracts that import a target's `contract-builder` entry.
- It rewrites the `.prisma` copies of the schema in the `migrations` folder beside the config, so they match the schema.
- It rewrites nothing else. Any other `.prisma` or `.psl` file that writes an old name, such as a test fixture no config reads, has no known target, so the script prints its path and the names, and leaves it for the last step.

What it leaves alone:

- A name on a target where it is current: SQLite's `Real` and MySQL's types stay.
- Schemas with a `datasource` block, which are Prisma 6 or Prisma 7 schemas, and every file a config reads with `prisma6Schema(...)` or `prisma7Schema(...)`, a file or a folder.
- A field typed with a name the schema declares itself, as a model, composite type, enum or `types {}` alias. The schema is every file its config's contract reads that starts with `// use prisma-8`, as the contract source reads them, including files in a `build` or `dist` folder and files you did not ask the script to rewrite; a copy in a migrations folder counts only its own declarations. The script prints a line for each name it keeps.
- The base of a `types {}` alias only when a model, composite type or enum has that name. An alias base never names another alias, so `Measurement = Real` beside `Real = Int4` still becomes `Measurement = Float4`, and `Real = Real` becomes `Real = Float4`.
- A name whose replacement would name a declaration of the schema in that place, such as a field written `Real` in a schema that declares its own `Float4`. The script prints its line.
- In a schema, comments, strings and backtick literals.
- In a TypeScript or JavaScript contract, anything but a call on the builder's `type` helpers, written `type.SmallInt()` or `type['SmallInt']()`. The script follows `type` from the `contract-builder` import, from the parameter of the function `defineContract` receives, whether written in place or declared by name in the same file, and through bindings such as `const { type } = helpers`. It does not follow a binding anything assigns to, a function from another module, or a helpers object passed around, and it leaves every call in a `defineContract` function that writes a member of its helpers, of their `type` or of a name read from either, or passes one of them to an `Object` or `Reflect` method; it prints the line of each such call. It does not see a change made inside another function the helpers are passed to: in a contract that passes its helpers, or their `type`, to a function of its own, review the calls the script rewrote. Those calls stay for the last step.

What it needs: the project's `@prisma/orm-framework`, whose PSL parser it reads schemas with, and its `typescript` package, for contracts. Run it from the project's root after installing dependencies. It loads each package only when the files it is given need it, so a run over schemas alone works without `typescript`.

It checks what it needs and works out every rewrite before it writes any file, so a missing package or a PSL parser it does not expect changes nothing: it says which and stops. A write that fails part way through, such as on a full disk or a read-only file, can leave the files written before it rewritten, and the file it was writing truncated. So run the script from a clean working tree, and restore the tree with your version control before running it again.

A `.prisma` or `.psl` file that no config's contract reads, other than a copy in the `migrations` folder beside a config, such as a fixture a test loads, is reported, not rewritten: the script prints its path and the old names it writes. Rewrite them by hand by the table, for the target the file is for.

Update comments and documentation that name an old type the same way.

Last step: run `prisma contract emit` and the project's TypeScript check, and rewrite by hand, by the table, each old name they report: a schema's with `PSL_UNRESOLVED_REFERENCE`, a TypeScript contract's as a missing property of `type`. The script rewrites a call or name only where it can tell what it names, and leaves any other, with one exception: in a contract whose helpers are changed inside another function they are passed to, it cannot tell, so review that contract's rewritten calls. These checks only see the contracts a config reads and the code the TypeScript check covers: review by hand each file the script reported, and any PSL written inside a string.

## `removed-type-names-in-typescript-strings`

The script reads PSL only in schema files, so a schema written inside a TypeScript or JavaScript string, such as one a test builds and interprets, keeps its old names. The detection finds a file that writes one as a field or alias type, after a field name or `=`; it matches `Real` only where a type ends, before an attribute, a line break or the end of the string, because it is a common word. Search for every old name, `Real` included:

```sh
grep -rnwE 'SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|Int64|sql\.String' --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' .
```

Rewrite only a name written as a PSL type, by the table, for the target the string is interpreted against. The TypeScript codec types `Numeric` and `VarBit`, such as `import type { Numeric, VarBit } from '@prisma/orm-postgres/contract-builder'` or `VarBit<8>`, keep their names: only PSL type names change. `Real` is a current SQLite type, and a test may declare its own type namespace with these names; rewrite only a type name the test writes against a real target.

## `remove-default-sql`

Rewrite every `.defaultSql('<expression>')` call by its expression:

| Call | Replacement | Import |
| --- | --- | --- |
| `.defaultSql('now()')` | `.default(now())` | `now` |
| `.defaultSql('autoincrement()')` | `.default(autoincrement())` | `autoincrement` |
| `.defaultSql('<anything else>')` | `` .default(sql`<anything else>`) `` | `sql` |

The first two rows are required, also when the expression has spaces around it: `.default()` refuses `` sql`now()` `` and `` sql`autoincrement()` `` with `CONTRACT.DEFAULT_INVALID`. `.default()` also refuses an expression holding `;`, `--`, `/*`, `$$` or the word `SELECT` (`CONTRACT.DEFAULT_INVALID`, reason `unsafe-sql`), which `.defaultSql()` stored without checking. Prisma's migrations never applied a default holding one of those either. The `sql` tag also refuses a NUL character, or text still over 65536 bytes once normalized (`CONTRACT.SQL_EXPRESSION_INVALID`); migrations had no such size limit, so create a default that long outside the contract. When a refused expression is only a quoted string constant, such as `'a;b'`, write a literal default instead. On a text column, write the string the SQL literal stands for: the text between the quotes, read by the database's own rules (each doubled quote `''` is one quote; in MySQL and MariaDB a backslash escape such as `\n` is the character it names), so `'a;b'` becomes `.default('a;b')` and `'it''s;'` becomes `.default("it's;")`. On a JSON column, write the JSON value itself, so `'{"note":"a;b"}'` becomes `.default({ note: 'a;b' })`: the string would compile too, but would store a JSON string. On any other column, write a value the field's type accepts. Create any other refused default outside the contract.

Import `sql`, `now` and `autoincrement` from the contract builder entry the file already imports from (the one that gives `defineContract`, or `field` and `model`), such as `@prisma/orm-postgres/contract-builder`, or `@prisma/orm-family-sql/contract-ts/contract-builder` for an extension not tied to one database. In the `defineContract(..., ({ field, model }) => ...)` form, `field` and `model` come from the callback, but these three must still be imported.

When the argument is not a string literal, for example a helper that takes `expression: string` and calls `.defaultSql(expression)`, change the helper to take what `.default()` takes, typed `SqlExpression | ColumnDefault` (with `import type`: a database's `contract-builder` entry, such as `@prisma/orm-postgres/contract-builder`, gives both; from `@prisma/orm-family-sql/contract-ts/contract-builder`, take `SqlExpression` from there and `ColumnDefault` from `@prisma/orm-framework/contract/types`), and pass it to `.default()`; then rewrite each caller's string with the table above, so a caller passing `'now()'` passes `now()`. A caller whose string becomes a literal default passes `{ kind: 'literal', value: 'a;b' }`, with `value` chosen by the column's type as above. An extension can also build one from a string at run time with `new SqlExpression(text)` from `@prisma/orm-family-sql/contract`, which `.default()` checks and canonicalizes the same way.

Copy the expression's value, not its source string: first undo the string's own escaping, so `.defaultSql('it\'s')` gives `it's`. Then, inside the `sql` tag and in this order, write each backslash as `\\` (first, so the backslashes the next steps add are not doubled), each backtick as `` \` ``, and each `${` as `\${`. The tag reads `\\` as one backslash, so `E'a\\b'` is written `` sql`E'a\\\\b'` ``.

A `sql` value stores its canonical text, while `.defaultSql()` stored the string as written, so `contract.json` changes when you replaced a quoted constant with a literal default, when `now()` or `autoincrement()` had spaces around it, and otherwise only when the expression has leading whitespace shared by every non-blank line (including a one-line expression that starts with a space), blank lines or a line break at its start or end, a line holding only whitespace, or a CR or CRLF line break. If it changes, its storage hash changes, so plan a migration as for any other contract change. Defaults are compared with whitespace outside quotes ignored, so the database's default changes only when the removed whitespace was inside a quoted string.

# Emit, plan and sign

1. Run `prisma contract emit` once in the extension and in each example and test project.
2. Where `storageHash` changed, plan a migration, in the extension's own `migrations/` for the contract it ships. It changes when a PostgreSQL extension moves between contracts (`pack-declares-no-extension`), for some rewritten defaults (`remove-default-sql`), and, on PostgreSQL, for a required field of a variant that shares its base's table: the contract now has a check for it, which the database refuses while a row of the variant holds NULL there (`prisma migration plan --backfill <Model>.<field>` fills such rows in the migration).
3. An example or test project that uses pgvector, PostGIS or citext declares the extension itself, normally `extension vector {}`, for schema `public`. If it already has migrations, put `this.createExtension({ schema: 'public', extension: 'vector' })` before the first operation in them that uses the type, and run that `migration.ts` with `node`; otherwise a new database stops with `type "vector" does not exist`. For another named schema, name it there and put `this.createSchema({ schema: '<name>' })` before it. For `namespace unbound`, leave `schema` out.
4. Commit what these commands wrote, including deleted folders and rewritten snapshots.
5. For each example or test database that is not created anew: in a project with no migrations, run `prisma db update`, which also signs the application's contract. To update the record of your extension's own contract space too, run `prisma db sign --no-advance-ref` after it. In a project that keeps migrations, run `prisma db migrate`, then `prisma db sign --no-advance-ref` once: its signature records the old capability list, and `db migrate` signs for the new one only where it applies a migration. MongoDB needs no sign. SQLite needs one only if you changed the capability list. On a hosted Supabase project, `db sign` can exit with `MIGRATION.SIGN_SPACES_NOT_SIGNED` for the space `"supabase"`, because its tables differ from what the Supabase extension describes: when the message ends with `signed "app"`, nothing more is needed.

# Names and signatures an extension uses

## `citext-column-removed`

```typescript
// before
import { citextColumn } from '@prisma/orm-postgres-contrib/citext/column-types';
email: field.column(citextColumn()),

// after
import { citext } from '@prisma/orm-postgres-contrib/citext/column-types';
email: field.column(citext()),
```

If the file already uses the name `citext`, for example for the pack, rename one of the two imports, such as `import citextPack from '@prisma/orm-postgres-contrib/citext/pack'`.

## `citext-extension-descriptor-removed`

```typescript
// before
import { citextExtensionDescriptor } from '@prisma/orm-postgres-contrib/citext/control';

// after
import citext from '@prisma/orm-postgres-contrib/citext/control';
```

Rename the uses in the file to the name you import it under. An import through a namespace (`import * as control`) reads `control.default`.

## `removed-scalar-type-set-keys`

Where the extension reads a type from one of these sets by name, read the new name instead: `sqliteScalarTypeConstructors.IntegerNumber` for `BigIntNumber`, `sqlTargetTypeConstructors({ sizeType }).sql.Varchar` for `sql.String`, and the new name from the table for a key of a descriptor's `authoring.type`. Code that spreads or lists a whole set needs no change.

## `index-constraint-fields-hold-sorted-columns`

Where code reads an index constraint's `fields` as names, read each with `typeof field === 'string' ? field : field.field`. A type written with a tuple of names, such as `IndexConstraint<readonly ['a', 'b']>`, stays correct.

## `index-call-columns`

MySQL, MariaDB and SQLite now create an index column with `DESC` or `ASC`, so the calls that create an index carry each column as an `IndexColumn` from `@prisma/orm-family-sql/schema-ir/naming`: a bare string for a column without an order, or `{ name, direction }`.

These lists are `readonly IndexColumn[]` where they were `readonly string[]`:

- `columns` of `CreateIndexCall`, imported from `@prisma/orm-target-mysql/target` or `@prisma/orm-target-mysql/target/migration` on MySQL and MariaDB, and from `@prisma/orm-target-sqlite/target` or `@prisma/orm-target-sqlite/target/op-factory-call` on SQLite;
- on SQLite, `columns` of each entry of `RecreateTableCall`'s `indexes`, and `create.columns` of each entry of the `indexReplacements` of `RenameColumnCall` and `RenameTableCall`.

Search extension code and tests, outside `node_modules` and build output, for code that reads those lists.

- Where code treats each column as a string, read the name with `indexColumnName(column)`, imported from `@prisma/orm-family-sql/schema-ir/naming`. This covers `columns.join(...)`, `columns.includes(name)`, a `columns.map` callback that takes a string, and a comparison such as `columns[0] === 'id'`.
- Where code builds one of these calls, bare strings still work. A column may also be `{ name, direction: 'desc' }` or `{ name, direction: 'asc' }`. A column with `nulls` makes the constructor of `CreateIndexCall`, or of SQLite's `RecreateTableCall`, throw `CONTRACT.INDEX_INVALID`, because MySQL, MariaDB and SQLite cannot order nulls in an index.
- A migration file's `createIndex({ columns })`, on MySQL, MariaDB and SQLite, and its `recreateTable({ indexes })`, on SQLite, accept the same columns, so existing migration files keep working.

## `postgres-adapter-capabilities-removed`

Delete each import of `postgresAdapterCapabilities` and each use of it. It was always empty, so code that spread it or checked it for a key keeps its behavior without it.

## `create-execution-context-takes-no-driver`

Delete the `driver` option from each `createExecutionContext({ contract, stack, driver })` call. Nothing read it.

## `required-capabilities-beside-schema-takes-the-path`

Replace the phrase with the path: `` `beside the contract path '${path}' in the config` `` becomes `path`. `besideTheContractPath(path)`, from the same entry, gives the phrase where other code needs it.

## `check-expression-input-required-in-variants`

For every file matched by `detection`:

- Where an object is built as a `CheckExpressionInput` (it has `tableName`, `columnName`, `many`, `memberValues` and `valueObject`), add `requiredInVariants: undefined` to it, unless the code means to render the check for variants, in which case pass `{ discriminatorColumn, values }`.
- Where code switches over a `CheckKind`, such as the `kind` of a rendered check, add a branch for `'variantRequired'`, or let a default branch handle it.

## `collection-classes-takes-contract`

In every file matched by `detection`, replace each `CollectionClasses` used as a type without a type argument with `CollectionClasses<TContract>`, where `TContract` is the contract type parameter declared beside it, such as in `<TContract extends Contract<SqlStorage>, TCollections extends CollectionClasses<TContract> = NoCollectionClasses>`. Leave the import of `CollectionClasses` as it is. Then run the extension's typecheck.

## `client-runtime-is-queryable`

Type-check the extension, its example projects and its test projects, and fix each error that this change causes:

- **`db.runtime().close()`, or `close()` on the runtime `await db.connect(...)` returned.** Call `db.close()` on the client instead. Where a helper returns the runtime so its caller can close it later, return the client's `close` with it, such as `{ runtime, close: () => db.close() }`.
- **`runtime.prepare(declaration, callback)` on the client's runtime.** Call `db.prepare(declaration, callback)`. It takes the same arguments, and its statement runs on `db.runtime()`, a connection or a transaction as before.
- **`db.runtime().telemetry()`.** It is gone from the client's runtime. To see what each statement did, write a middleware (see the runtime reference of the `prisma-8` skill).
- **A variable, parameter or return type written `Runtime` that holds `db.runtime()` or what `db.connect(...)` returns.** Write `ClientRuntime`, imported from the same module as `Runtime`, such as `import type { ClientRuntime } from '@prisma/orm-postgres/family-runtime'`. Keep `Runtime` only for a runtime the code itself creates and closes.

Code that passes `db.runtime()` to a prepared statement's `query` or `execute`, to `withTransaction`, to `startActivityOn` or to `orm({ runtime })`, or that calls `db.runtime().connection()`, needs no change.

## `lints-and-budgets-middleware-removed`

Remove these names from imports, each `lints(…)` and `budgets(…)` call, and each use of a value one of those calls returned, such as an entry in a `middleware` array. Remove a `middleware` option left empty, helpers that only built these middleware, and comments or README text that mention them or their settings.

Also remove `mode: 'permissive'` or `mode: 'strict'` from a client, unless a middleware of your own reads `ctx.mode`.

## `lint-and-budget-error-codes-removed`

Remove code that handles these codes, and code whose only purpose is to trigger them. Keep a query that used to trigger one, and keep handling of a code your own middleware raises.

## `select-all-intent-removed`

Remove `selectAllIntent` keys, reads and `.withSelectAllIntent(…)` calls.

# PostGIS operations

Only for code that uses `@prisma/orm-extension-postgis`. Do this before the entries on the ORM client, which use the new names.

## `postgis-operations-named-after-st-functions`

This applies only to an extension that works with PostGIS geometry: its own code that calls PostGIS's operations, such as a collection method that filters a geometry field or an operation built from them, and its tests and fixtures that register `@prisma/orm-extension-postgis`. An extension's own operations keep their names. The detection finds the files that import the package, calls of the old names through `fns`, and calls of the three names only PostGIS has. A file that calls `contains`, `distance`, `within` or `intersects` on a geometry field without importing the package is not listed, so also look for the calls yourself: find the fields typed `postgis.Geometry` in your fixture contracts, directly or through an alias in the `types` block such as `WgsGeometry = postgis.Geometry(4326)` (in `contract.json`, these are the columns of codec `pg/geometry@1`), and the fields of codec `pg/geometry@1` your code handles, then search for the old names called on those fields, and for `fns.<old name>(` with such a field or a geometry value as its first argument.

| Before | After |
| --- | --- |
| `contains` | `stContains` |
| `distance` | `stDistance` |
| `distanceSphere` | `stDistanceSphere` |
| `dwithin` | `stDwithin` |
| `intersects` | `stIntersects` |
| `intersectsBbox` | `stIntersectsBbox` |
| `within` | `stWithin` |

```typescript
// before: a collection method that keeps the rows near a geometry
collection.where((row) => row[field].dwithin(center, radius));
// before: a test of your extension beside PostGIS
db.sql.public.place.select('distance', (f, fns) => fns.distance(f.location, center));

// after
collection.where((row) => row[field].stDwithin(center, radius));
db.sql.public.place.select('distance', (f, fns) => fns.stDistance(f.location, center));
```

Rename a call only when its field, or the first argument of the `fns` call, is a PostGIS geometry. Methods of the same name on anything else, such as another extension's operation or a DOM node's `contains`, stay, and so do the names you gave to selected columns. The arguments, the results, the contract and the database are unchanged. `stDistance` now uses the `<->` operator where `distance` used `ST_Distance`, so SQL you compare or log reads differently; the value is the same.

# Middleware and collection methods

## `before-encode-params-required`

The SQL and Mongo middleware interfaces, `SqlMiddleware` from `@prisma/orm-family-sql/runtime` and `MongoMiddleware` from `@prisma/orm-family-mongo/runtime`, now declare the third parameter of `beforeEncode` as required: `beforeEncode(plan, ctx, params)`. Both runtimes always passed it. A middleware that declares `params?:` still compiles, so this is cleanup:

- Declare the parameter without `?`, or leave its type to inference.
- Remove `if (!params) return;` and similar guards, and write `params.entries()` and `params.replaceValues(...)` in place of `params?.…`.

A test that calls a middleware's `beforeEncode` directly must now pass a third argument. For a `SqlMiddleware`, pass a `SqlParamRefMutator` (from `@prisma/orm-family-sql/relational-core`) that implements all its members: `entries()`, both `replaceValue` overloads and `replaceValues()`. For a `MongoMiddleware`, pass a `MongoParamRefMutator` (from `@prisma/orm-family-mongo/runtime`), which has the same members.

## `contributed-method-keeps-its-condition`

No change is needed for a method whose arguments are values: the ORM client now refuses an argument passed as `undefined`, and a method body only receives the arguments the caller passed, so `args.length` still tells an optional argument left out from one that was given. Remove any check of your own that only re-tests this.

A method that takes an object of options and adds a condition for one of its fields must refuse that field when it is present and `undefined`; the client sees the object, not its fields:

```ts
// Before
return options.maxDistance === undefined ? ordered : ordered.where((model) => distance(model).lt(options.maxDistance));

// After
if ('maxDistance' in options && options.maxDistance === undefined) {
  throw structuredError('ORM.ARGUMENT_INVALID', `Cannot call ${method} on ${modelName}: maxDistance is undefined`, {
    fix: 'Leave maxDistance out to order without a limit, or pass a number.',
    meta: { model: modelName, method, argument: 0, field: 'maxDistance', problem: 'undefined-argument' },
  });
}
return options.maxDistance === undefined ? ordered : ordered.where((model) => distance(model).lt(options.maxDistance));
```

`methodsFor(model)` receives the model, so pass `model.name` into the function that builds the method body for the message.

## `operation-with-undefined-parameter`

No change is needed when the operation binds only the arguments it was given. An operation that binds a parameter for an argument or option the caller left out, such as `toExpr(options.limit, codec)` with no `limit`, or pgvector's `cosineDistance()` with no vector, now throws through the ORM client: bind an optional argument only when it was given. If an operation's tests passed `undefined` for an argument and expected a result, they now get `ORM.ARGUMENT_INVALID` through the ORM client; pass a valid operand, and leave the argument out only where the operation skips binding it when it is missing.

## `operation-signatures-state-nullability`

An operation whose signature says `nullable: false` for operands that can be null keeps compiling, but gives its users the wrong type: PostgreSQL returns null when an argument of a `STRICT` function is null.

1. Give such an operation two overloads on its type: first the operands that cannot be null, with `nullable: false`, then operands of any nullability, with `nullable: true`. Keep that order, with nothing between the two, and the same result codec in both, because the ORM's field methods read the last two overloads. The compiler does not report a missing overload.

   ```ts
   (self: Vector<false>, other: Vector<false>): Expression<{ codecId: 'pg/float8@1'; nullable: false }>;
   (self: Vector<boolean>, other: Vector<boolean>): Expression<{ codecId: 'pg/float8@1'; nullable: true }>;
   ```

   Here `Vector<Nullable>` stands for your own operand type.
2. In the implementation, replace `returns: { codecId, nullable: false }` with `returns: returnsNullOnNullInput(codecId, [self, other])`. Import it from `@prisma/orm-family-sql/relational-core/expression`, beside `buildOperation`, and pass the operands as the caller gave them, before `toExpr`. Annotate the implementation's parameters, for example as `unknown`: TypeScript does not infer them from overloads.

An operation can have at most four overloads, because the ORM's `fns` keeps only the last four. One that can return null for operands that are not null declares `nullable: true` in one signature. One that never returns null needs no change.

# Code that adds a database

For a package that implements a target, a control adapter, a migration planner or a runner.

## `control-adapters-delete-signatures`

Search extension code and tests, outside `node_modules` and build output, for objects or classes that implement `SqlControlAdapter`, `MongoControlAdapter`, `PrismaCollectionOperations` or `SqlControlFamilyInstance`, test doubles included.

- A `SqlControlAdapter` adds `deleteSignature(driver, space, storageHash)`. It deletes the signature row of `space` only while its storage hash is `storageHash`, and returns `true` when it deleted the row, `false` when there was none or it held another hash. The caller runs it under the signature lock, in the transaction that writes signatures.
- A `MongoControlAdapter` adds `deleteSignature(driver, space, storageHash)` with the same meaning, as one delete filtered on the space and the hash. A `PrismaCollectionOperations` adds `deleteSignature(space, storageHash)`, bound to its driver the way its other methods are.
- A `SqlControlFamilyInstance` adds `removeLeftoverSignatures({ driver, signatures })`. It deletes each of `signatures` through its control adapter's `deleteSignature`, skips the Prisma contract space's (`isPrismaContractSpace` from `@prisma/orm-framework/components/control`), and returns those it deleted.

A test double that never removes a signature can return `false` from `deleteSignature` and `[]` from `removeLeftoverSignatures`:

```ts
deleteSignature: async () => false,
```

A family's `signSpaces` returns `{ outcomes, removedSignatures }`: the outcomes it returned before, and the leftover signatures it removed. One that removes none returns `removedSignatures: []`. Code that calls `signSpaces` reads the outcomes from `outcomes`:

```ts
// before
const outcomes = await family.signSpaces({ driver, spaces });

// after
const { outcomes } = await family.signSpaces({ driver, spaces });
```

A migration runner written against the last release compiles as it is; it removes no signature, which leaves the row for the next command that writes signatures with a runner that does. A runner or `signSpaces` whose writes commit before the removal, so that a removal that fails cannot undo them, may report the rows it left in the optional `signaturesNotRemoved`, each with a `reason`, rather than fail.

## `ledger-read-failed-code`

For every file matched by `detection` that implements `readLedger` on a control adapter, find the call to `withSignatureReadErrorHandling` that wraps the ledger read. Replace it with `withLedgerReadErrorHandling`, imported from `@prisma/orm-framework/errors/execution`, and give it the space and where the ledger is kept:

```ts
// before
return withSignatureReadErrorHandling(() => readLedgerRows(driver, space), {
  space: space ?? '*',
  signatureLocation: LEDGER_TABLE,
});
// after
return withLedgerReadErrorHandling(() => readLedgerRows(driver, space), {
  space,
  ledgerLocation: LEDGER_TABLE,
});
```

Pass `space` as the method received it: `undefined` for a read of every space's ledger, not `'*'`. Leave the wrapper on `readSignature` and `readAllSignatures` as it is. Where the adapter raises its own error for a ledger read the role may not make, build it with `errorLedgerReadFailed({ why, space, ledgerLocation, fix })` from the same entry point.

## `missing-tables-runner-failure`

For every file matched by `detection`:

- **A migration runner that builds its failure from the helpers.** Replace the failure built from `prismaTablesMissingSummary` and `prismaTablesMissingWhy` with `prismaTablesMissingFailure`, and remove the old imports. The builder returns the failure itself, not a `Result`, so a runner that returns a `Result` wraps it in `notOk`, as before:

  ```ts
  // before
  return notOk(
    migrationRunnerFailure('MIGRATION.PRISMA_TABLES_MISSING', prismaTablesMissingSummary(missing), {
      why: prismaTablesMissingWhy(locations),
      meta: { signatureLocation },
    }),
  );
  // after
  return notOk(prismaTablesMissingFailure({ missing, locations, signatureLocation }));
  ```

  On MongoDB, use `prismaCollectionsMissingFailure` with the same three options. The option types are exported as `PrismaTablesMissing` and `PrismaCollectionsMissing` from the same entry points.

- **`locations`.** `@prisma/orm-target-sqlite/target/contract-free` and `@prisma/orm-target-mysql/target/contract-free` export `PRISMA_TABLES_LOCATIONS` for their tables. `@prisma/orm-target-postgres` publishes neither `PRISMA_TABLES_LOCATIONS` nor `prismaTableLocation`: code outside it passes its own value of the type `PrismaTablesLocations`, exported from `@prisma/orm-family-sql/family/control`, and names each missing table with its schema, such as `prisma.signatures`, as the PostgreSQL target's messages do:

  ```ts
  const locations: PrismaTablesLocations = {
    location: 'the schema `prisma`',
    releaseCandidateLocation: 'the schema `prisma_contract`',
  };
  ```

- **Code that used the helpers only for their text,** for example to print or compare it, has no replacement function. Build the failure with the builder and read its `message` (the summary) and `why`. A refusal raised by Prisma carries the same text in its error.

## `planner-conflict-kind-is-a-code`

For every file matched by `detection`:

1. Where the code builds a `MigrationPlannerConflict` or `SqlPlannerConflict`, passes conflicts to `plannerFailure`, or compares a conflict's `kind`, write the code of the situation instead of its old name. The codes name the situation, not the object the change touches, which stays in `summary` and `location`:
   - an operation the operation policy leaves out, with `refusedOperationClass` set to its class: `MIGRATION.POLICY_VIOLATION`. A policy that leaves out `additive`, which every plan needs, is `MIGRATION.POLICY_VIOLATION` with no `refusedOperationClass`;
   - otherwise, a statement the user passed that is refused, with `refusedStatement` set: `MIGRATION.STATEMENT_REFUSED` (was `statementRefused`);
   - a name reserved for Prisma's own storage: `MIGRATION.CONTRACT_SPACE_VIOLATION`;
   - a required value-object field that stored objects may lack: `MIGRATION.REQUIRED_FIELD_NOT_FILLED` (was `nullabilityConflict`, or the warning `requiredFieldNotFilled`);
   - any other change the planner cannot make: `MIGRATION.CHANGE_CANNOT_BE_PLANNED` (was `typeMismatch`, `nullabilityConflict`, `indexIncompatible`, `rlsPolicyIncompatible`, `foreignKeyConflict`, `missingButNonAdditive`, `unsupportedOperation`, `fieldFillRefused`, `fieldRemovalRefused` or `typeChangeRefused`);
   - the warnings `controlPolicySuppressedCall`, `documentsNotRewritten` and `tableNameCaseChanged`: `MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY`, `MIGRATION.DOCUMENTS_NOT_REWRITTEN` and `MIGRATION.TABLE_NAME_CASE_CHANGED`.

   An input your planner cannot receive, such as a node kind it does not know, is a bug: throw an error instead of returning a conflict.
2. A planner of your own that raises a situation none of these codes names gives it a new code: `MIGRATION.` and the situation in upper snake case, documented where your package documents its errors. A warning whose `kind` is not a dotted code makes the CLI stop with an internal error.
3. Where the code read `meta.code` of a `MIGRATION.TABLE_NAME_CASE_CHANGED` conflict, read its `kind`: the conflict no longer carries `meta.code`.

## `subjects-of-calls-takes-moved-variants`

Pass `movedVariants` beside `removedVariants`. A planner that never moves a variant between its base's table and a table of its own passes `[]`.

## `sql-target-loads-contract-with-storage-checks`

This applies to a SQL target built on `@prisma/orm-family-sql`, whose contract serializer extends `SqlContractSerializerBase`.

Find where the target reads a contract an application is about to run: its `contractFromJson`, and the function its clients call to validate the contract they are given (in this repository's targets, `validatePostgresContract`, `validateSqliteContract` and the MySQL `validateContract`). In each, replace `serializer.deserializeContract<T>(json)` with `serializer.deserializeContractAndCheckStorage<T>(json)`. Leave other calls to `deserializeContract` as they are: a contract read only to record or compare it, such as a migration snapshot, keeps the structure check alone, because it records a contract that was valid when it was written.

Run the target's tests. A test contract that a contract source did not build may now be refused, for example one whose field has a codec its column does not have; correct the test contract.

## `own-table-variant-definitions-join-their-base`

This applies to a contract source that builds a definition by hand and gives it a model with `base`. Definitions the PSL source builds need no change.

Look at each model with `base` and without `sharesBaseTable`. For each column of the base model's `id`, give the variant's `fields` a field with the same name, column and type as the base's key field. Then set the variant's `id` to those columns, and add a foreign key to its `foreignKeys`, for example for a base `Task` in table `tasks` with the key `id`:

```ts
id: { columns: ['id'] },
foreignKeys: [
  {
    columns: ['id'],
    references: { model: 'Task', table: 'tasks', columns: ['id'] },
    constraint: true,
    onDelete: 'cascade',
  },
],
```

The key field stays in the variant's table and is left out of its domain model, since the variant inherits it. An existing database gets the missing key and foreign key from the next migration, which fails while the variant's table holds rows without a matching row in the base's table.

## `missing-capability-list-default-removed`

A target's config that passed `missingRequiredCapabilities: { kind: 'default', requiredCapabilities, onDefaulted }` to `prismaContract` passes a refusal instead, with the block the author adds, as the MySQL, MariaDB, SQLite and PostgreSQL configs do. A config that passed `{ kind: 'refuse', message }` deletes `kind`:

```ts
import { capabilitiesBlockMissing } from '@prisma/orm-family-sql/contract/required-capabilities';

prismaContract(path, {
  // ...
  capabilityMixins,
  missingRequiredCapabilities: {
    message: capabilitiesBlockMissing(['postgres18', 'postgresDriver']),
  },
});
```

Delete code that called `rebuildOfSourceGivenNoCapabilities` to build a ready source again, and the types it used. A config that receives a ready `ContractConfig` uses it as it is; the author who built it passes `requiredCapabilities` or `capabilityMixins` to it.

# ORM client, SQL

These entries apply to the ORM client of PostgreSQL, MySQL, MariaDB and SQLite, in the extension, its example projects and its test projects. Type-check first, then search for the calls the compiler cannot see, as each entry says. `all`, `and`, `or`, `not` and `optionalFilters` are exported from `@prisma/orm-family-sql/orm-client`, and from each database package's `/orm-client` entry.

## `variant-model-collection-is-its-base-narrowed`

Do this entry first: neither the compiler nor an error reports that a collection now covers other rows.

For each variant model in the schema of a test or an example, find the code that uses its collection, and every relation whose type is a variant.

- A variant without its own `@@map`: its collection used to cover every row of the shared table, and now covers only the variant's. Where the code means every row, use the base model's collection.
- A variant with its own `@@map`: its rows now have the base model's fields too, a create takes the base model's required fields and writes both tables, and a delete removes both rows.
- On MySQL and MariaDB, a create or an upsert of a variant with its own `@@map`, a nested create included, throws `ORM.CAPABILITY_MISSING`, because it needs `db.returning`, which Prisma does not list for these databases. For a create, insert both rows with the SQL query builder in one `db.transaction(...)`; for an upsert, look for the row first, and update it when it is there. `create-needs-variant` in this upgrade describes both.
- An `include` of a relation to a variant returns the variant's full row, and a nested create on it takes the base model's required fields.
- After `.variant('bug')`, `ORM` errors name the variant (`Bug`) in the message and in `meta.model`, where they named the base model. A call on `db.orm.public.Bug` already gave `Bug`. `ORM.VARIANT_KEY_CONFLICT` and `ORM.FIELD_REQUIRED` still give the base model in `meta.model`, with the variant's discriminator value in `meta.variant`.
- `Collection<Contract, 'Bug'>` becomes `VariantCollection<Contract, 'Bug', 'public'>`.

## `undefined-in-filter-objects`

In every file matched by `detection` in an extension, its example projects or its test projects, look at the calls of the SQL ORM client. `detection` also matches calls of the query builders, which are unchanged, and of the MongoDB ORM, which "ORM client, MongoDB" covers.

**Compile first.** The compiler reports each field whose value may be `undefined` in `where`, `first`, `firstOrThrow`, their `prepared` forms, `cursor`, the relation filters (`some`, `every`, `none`, `count`) and the `where` of a nested write. For each, decide what was meant, and do not choose `with` because it compiles:

- **The value is required.** Check it before the query and stop when it is missing. In `where({ tenantId, id }).deleteAll()` with an `id` that may be `undefined`, leaving the filter out deletes everything the tenant has.
- **The filter is optional.** Put the condition inside `with`, which leaves the collection unchanged when its function returns `undefined`, `null`, `false` or `''`:

  ```ts
  // Before
  db.orm.public.Article.where({ tenantId, status, stock });

  // After
  db.orm.public.Article.where({ tenantId })
    .with((q) => status !== undefined && q.where({ status }))
    .with((q) => stock !== undefined && q.where({ stock }));
  ```

  For filters that are all equalities, `.with(optionalFilters({ status, stock }))` does the same: it skips each value that is `undefined`. Name the fields; never give it a request object, and never a required filter.

  `with` applies or skips a whole condition. For a relation filter, put the whole `where` that holds it inside `with`. A nested write's `where` has no `with`: choose in JavaScript. `status !== undefined ? posts.where({ status }).deleteAll() : posts.deleteAll()` keeps what the old code did, which is to write every related row when there is no value; `: []` in its place writes none. A nested `updateFirst` or `deleteFirst` on a to-many relation needs a filter, so only `: []` compiles there.
- **Rows that have no value are meant.** Pass `null`.

**Then look for the cases the compiler does not see.** They fail when the call runs. Follow each filter that is not written as an object literal back to where it is built:

- an object whose type has optional properties, such as `where(input)` with `input: { status?: string }`;
- a variable annotated as `ShorthandWhereFilter<…>`, and `flag ? filter : {}`;
- plain JavaScript, and values typed `any`.
- a call through a computed method name, such as `rows[method]({ status })`.

Build such a filter without the missing keys, or write each condition with `with`.

**Arguments that are `undefined`.** `first(filter)` and `firstOrThrow(filter)` with a `filter` that is `undefined` used to read the first row and are refused; `first()` and `first(undefined, configure)` still read it. In TypeScript, `first(filter, configure)` with a `filter` that may be `undefined` does not compile: check the filter first, or pass `undefined` itself when every row is meant. `some(undefined)`, `none(undefined)` and `count(undefined)` used to mean any related row, and `disconnect(undefined)` used to unlink every related row; they are refused. Leave the argument out where that was meant.

**`whereUnique`** used to leave out an `undefined` field next to a complete key, and refuses it now. Remove the field.

**`cursor`** used to return the first page when every field was `undefined`. Write `.with((q) => lastId !== undefined && q.cursor({ id: lastId }))`, after an `orderBy()`, for the page that has no cursor. `cursor({})` still changes nothing.

Other code that stops compiling:

- A relation filter's object takes the related model's fields, so a misspelled field or a value of the wrong type is an error. It failed when the call ran. `cursor` takes the model's value types in the same way, so a value typed `unknown` needs a type.
- `collection.prepared[method]()` with a method name that may be `all` or `first`: call each method by its name.
- `Parameters<…['first']>[0]` and `Parameters<…['firstOrThrow']>[0]` are no longer the filter type: write `ShorthandWhereFilter<Contract, Namespace, Model>` for an object filter.
- A list passed where one filter object goes, such as `where([{ … }, { … }])` for Prisma 7's `OR`, is an error. Use `or(…)` in a callback.
- Nested-write mutators (the argument of a relation's callback in `create` and `updateFirst`) with different type arguments are not assignable to each other. Type a helper's parameter with the mutator's own type arguments.

A promise, a `Map`, a `Set` or a `Date` passed as a filter used to add no condition, and is refused when the call runs. Await a filter that an async function builds.

**Writing every row.** To change every row of a table on purpose, write `where(all())` before the write, with `all` from the ORM client: `db.orm.public.Session.where(all()).deleteAll()`. Code that got past the compile error another way, such as `where({}).deleteAll()`, is refused when it runs (see `write-with-an-empty-filter-is-refused`). Write `where(all())` in its place.

For the MongoDB ORM, which refuses an `undefined` filter value too, see "ORM client, MongoDB".

## `with-result-must-be-an-object`

In each `with()` call the compiler reports:

- **The function may return `0`, or `false` next to `undefined` or `null`.** Write the test as `value !== undefined && …`, or `value === true && …` for an optional flag.
- **The function returns nothing.** Add the `return`.
- **The function returns `unknown`, or a value that is not an object**, such as a string. Call the function directly: `read(posts)` in place of `posts.with(read)`.
- **The function returns `any`.** `with` used to give `any` and now gives the collection's own type. Where the result was used as something else, as in `const rows: number[] = posts.with((q) => read(q))`, call the function directly or give it a return type.
- **A generic wrapper around `with`**, such as `<R>(fn: (posts: PostCollection) => R) => posts.with(fn)`: write `<R extends object>`.

A conditional that ends in the collection itself, `with((posts) => (search ? posts.where(…) : posts))`, stays correct.

## `write-with-an-empty-filter-is-refused`

In every file matched by `detection` in an extension, its example projects or its test projects, look at the writes of the SQL ORM client. `detection` also matches the MongoDB ORM, which "ORM client, MongoDB" covers, and the query builders, whose `update()` and `delete()` are not these methods.

For each write, follow its collection back to the `where` calls that filter it. The write is now refused when none of them adds a condition:

- **`where({})`, or a filter object built at run time that can be empty**, such as one assembled from a request's query string. Decide what an empty filter should do. If it should change nothing, stop before the write when the filter is empty. If it should change every row, write `where(all())`, with `all` from the ORM client, in place of the empty filter.
- **A `where` callback that returns `and(...conditions)` of a list that can be empty.** The same choice applies.
- **`variant(...)` with no `where`**, such as `db.orm.public.Task.variant('bug').deleteAll()`, which is now a compile error too (see `variant-is-not-a-filter`); in plain JavaScript or past a cast it is refused when it runs. A variant names a kind of row and is not a filter. To change every row of the variant, write `.variant('bug').where(all()).deleteAll()`.
- **A call that got past the compile error with a cast**, such as `(db.orm.public.Session as any).deleteAll()`. Write `where(all())` and remove the cast.

Do not add `where(all())` only to make the error go away: check first that the code is meant to change every row.

`where({ tenantId }).where({})` still runs, because the first `where` adds a condition.

**Nested writes.** In a relation callback of `create` or `updateFirst`, `posts.updateAll(data)` and `posts.deleteAll()` without a `where` still change every row related to the record. After a `where` with no conditions, such as `posts.where(filter).deleteAll()` with an empty `filter`, they are refused. Where every related row was meant, leave the `where` out: `Object.keys(filter).length > 0 ? posts.where(filter).deleteAll() : posts.deleteAll()`.

## `variant-is-not-a-filter`

The compiler reports a write whose collection is filtered only by `variant(...)`, such as `db.orm.public.Task.variant('bug').deleteAll()`, with an error that names `CallWhereFirstOrPassAllToWhereForEveryRow`. A variant names a kind of row; it is not a filter. Such a write used to change every row of the variant, and is now refused when it runs too (see `write-with-an-empty-filter-is-refused`). Decide what was meant: add the `where` that names the rows, or write `.variant('bug').where(all())` when every row of the variant is meant. A function typed to take `Filtered<…>` no longer accepts a collection after `variant(...)` alone, for the same reason. `where(...).variant(...)` keeps the filter, and writes after it compile as before. A nested write's `variant(...)` in a relation callback is unchanged: `tasks.variant('bug').deleteAll()` there still changes every related row of the variant.

## `write-constraint-name`

A test that asserts the printed compile error of `updateAll`, `updateAndCount`, `updateFirst`, `deleteAll`, `deleteAndCount` or `deleteFirst` must expect `CallWhereFirstOrPassAllToWhereForEveryRow` in place of `HasWhere`. `Filtered<C>` and `HasWhere` still mean that a `where` was called; `where(all())` satisfies them, as it did before.

## `nested-missing-where-code`

Where code catches the error of a nested `updateFirst` or `deleteFirst` on a to-many relation that has no `where`, test `error.code === 'ORM.WHERE_MISSING'` in place of `error.code === 'ORM.ARGUMENT_INVALID'` with `error.meta.problem === 'missing-where'`. The error's `meta` is now `{ model, method, relation }`, where it was `{ kind, relation, problem }`.

## `collection-state-where-all`

Code that builds a `CollectionState` object property by property must add `whereAll: false`. A state copied from a collection's `state` has it.

## `collection-state-where-called`

Code that builds a `CollectionState` itself, in place of spreading `emptyState(...)` or a collection's `state`, sets `whereCalled`: `true` when the state stands for a collection after `where`, otherwise `false`. A nested `updateAll` or `deleteAll` whose state has `whereCalled: true` and no condition is refused, as `where({}).deleteAll()` is. Code that only reads the state is unchanged.

## `distinct-and-group-columns-are-column-references`

In every file matched by `detection`, find code that reads `distinct` or `distinctOn` from a collection's `state`, `groupByColumns` from a `GroupedCollection`, or `column` from an aggregate selector (`{ kind: 'aggregate', fn, column }`) or a scalar include reducer (`{ kind: 'includeScalar', fn, column, state }`), and code that builds any of them. Calls of the methods `distinct(...)` and `distinctOn(...)` are unchanged; the pattern leaves them out.

Each entry is now a `ColumnRef` from `@prisma/orm-family-sql/relational-core/ast`, which names the table alias and the column, because after `variant(...)` a column can be on the variant's own table. Where the code used the entries as column names, read `ref.column`. Where it builds a state or a selector by hand, write `table.column(name)`, or `ColumnRef.of(alias, name)` with the alias of the table in the collection's state, the root table's or the variant's.

## `include-of-a-variant-names-its-base`

In every file matched by `detection`, find code that reads the `includes` of a collection's `state`.

An include of a relation to a variant used to name the variant model and its table. It now has the shape of an include refined with `variant(...)`: the base model's name, namespace and table, with the variant's discriminator value in `include.nested.variantValue`.

- Where the code reads `selectedFields`, a column of a variant's own table is named with that table's alias and two underscores, such as `features__priority`. A column of the base table keeps its own name.
- Where the code needs the variant model, look it up in the contract: `variants[include.nested.variantValue]` of the base model.
- Where the code builds the join from `include.targetColumns`, read them from the table of the variant `include.targetVariantValue` in `include.nested.tables.variants` when that value is set, and from `include.nested.tables.root` when it is not.

## `include-expr-alias`

This affects only code that builds an `IncludeExpr` by hand, or that reads an include's value from a storage row. An include built with `collection.include('<relation>')` has its `alias` already, so prefer that call and read `collection.state`.

- Where the code builds an `IncludeExpr`, add `alias`. It is at most 63 bytes, so shorten a longer relation name also when nothing else has it. Compared without case, it must differ from every column of the parent model's table, from the `alias` of every other include in the state, from the reserved name `__prisma_polymorphic_discriminator` and, when the parent model has variants stored in their own tables, from every `<variant table alias>__<column>` of those tables. Use the relation's name when it meets all of that, and otherwise a numbered form, such as `author_2`.
- Where the code finds an include's value in a storage row, or its projection in the compiled select, by `include.relationName`, use `include.alias`. Rows returned to the caller still have the value under `relationName`. Leave other uses of `relationName` as they are.

For a `posts` table that has a column named `author`:

```ts
// Before
const include: IncludeExpr = { relationName: 'author', /* … */ };
const value = storageRow[include.relationName];

// After
const include: IncludeExpr = { relationName: 'author', alias: 'author_2', /* … */ };
const value = storageRow[include.alias];
```

## `creates-honor-where`

In every file matched by `detection` in an extension, its example projects or its test projects, find each `create()`, `createAll()`, `createAndCount()` or `upsert()` of the SQL ORM client called on a collection filtered with `where()` or `whereUnique()`, whether in one chain or through a variable or a query fragment that adds the filter. For each:

- **Check that the values it writes are inside the filter.** The filter does not fill in values: `db.orm.public.Project.where({ tenantId: 7 }).create({ name: 'Roadmap' })` does not set `tenantId`. Give every value the filter fixes, such as `create({ name: 'Roadmap', tenantId: 7 })`. A call that wrote rows outside the filter before now throws and writes nothing.
- **If the call is meant to write outside the filter,** call it on the collection without the filter, such as `db.orm.public.Project.create(...)`.
- **`upsert()` finds its row by the conflict values in `create`, not by the filter.** The filter used to be ignored. Now the call refuses an existing row outside it (`problem: 'existing-row-outside-filter'`) and rolls back a row it wrote outside it. Where the filter was meant to pick the row, as in `where({ email }).upsert({ create, update })`, put the value in `create` and name its field in `conflictOn`: `upsert({ create: { ...create, email }, update, conflictOn: ['email'] })`.
- **The table needs a primary key, or a unique constraint whose columns are all NOT NULL,** so the rows can be read back; a filtered write to a table with neither is refused with `ORM.ROW_IDENTITY_MISSING`. Write through the unfiltered collection instead.
- **The contract needs `conn.interactiveTransactions`.** A filtered write runs in an interactive transaction, so on a contract that does not require the capability it is refused with `ORM.CAPABILITY_MISSING`. Add the driver's list to the contract's capabilities, as `transaction-needs-driver-capabilities` says.
- **On a contract without `db.returning`, as on MySQL and MariaDB,** a filtered `createAndCount()` of several rows whose keys the database generates is refused with `ORM.OPERATION_UNSUPPORTED`: give each row its key, or `create()` each row.

`detection` matches every file that calls one of these methods, MongoDB ORM calls included, because the filter is often added in another file: a scoped collection returned by a helper, held in a variable, or shaped by a fragment. For each call of the SQL ORM client, follow the collection it is called on back to where it was made, and check whether a `where()` or `whereUnique()` was applied on the way. Run the tests that cover these calls afterwards.

The MongoDB ORM is unchanged.

## `creates-refuse-paging`

Find each `create()`, `createAll()`, `createAndCount()` or `upsert()` of the SQL ORM client called on a collection with `limit()`, `offset()`, `cursor()`, `distinct()` or `distinctOn()` in an extension, its example projects or its test projects, and remove those calls from the chain before the write: they never changed what it wrote. As above, follow each call's collection back to where it was made, since the paging call may be in another file. Keep `where()`, `orderBy()`, `select()` and `include()`.

## `create-needs-variant`

This applies only when the contract has a polymorphic model: a model with `@@discriminator` in the schema, or with `discriminator` and `variants` in `contract.json`. In every file matched by `detection`, find the creates and upserts on such a model, and the nested creates on a relation to it, that do not call `variant(...)` first. The compiler reports each one, except in plain JavaScript and where the data is cast or typed `any`; there, the call throws.

Call `variant(...)` with the discriminator value the row had, and take the discriminator out of the data:

```ts
// Before
await db.orm.public.Task.create({ title: 'Crash', type: 'bug', severity: 'high' } as never);
await db.orm.public.Project.create({
  name: 'Launch',
  tasks: (tasks) => tasks.create({ title: 'Crash', type: 'bug' } as never),
});

// After
await db.orm.public.Task.variant('bug').create({ title: 'Crash', severity: 'high' });
await db.orm.public.Project.create({
  name: 'Launch',
  tasks: (tasks) => tasks.variant('bug').create({ title: 'Crash', severity: 'high' }),
});
```

- Where the data left the discriminator out, the row got the discriminator's default. Use that value.
- Where the value is only known at run time, choose the variant with a condition, one create for each variant, because each variant has its own fields.
- Where the call is an `upsert()`, call `variant(...)` before it too, and take the discriminator out of its `create` data.
- Where `createAll` or `createAndCount` was given rows of several variants, make one call for each variant. Run them in `db.transaction(...)` if they must succeed together. `createAndCount()` is not available on a variant with its own table; use `createAll()` and count the rows it returns.
- On MySQL and MariaDB, the ORM client cannot create or upsert a row of a variant with its own `@@map`: the call throws `ORM.CAPABILITY_MISSING`, because it needs `db.returning`, which Prisma does not list for these databases. Creating the base row and then the variant row with two ORM calls no longer works either. To create a new row, insert both rows with the SQL query builder in one `db.transaction(...)`: the base row with its discriminator value, then the variant row with the same key. When the database generates an auto-increment key, read it between the two inserts with `SELECT LAST_INSERT_ID()` through `tx.raw`. Do not add `db.returning` to the contract, although the error suggests it. The two inserts do not replace an `upsert()`, because they fail when the row exists: look for the row first, and update it when it is there.

## `variant-create-needs-required-fields`

In every file matched by `detection`, find the creates and upserts after `variant(...)`, including nested ones and those on a narrowed collection that another file defines, such as an exported `bugs`. Where the compiler reports a missing field, give it a value. The compiler reports nothing in plain JavaScript, or where the data is cast or typed `any`, so there compare the row with the variant's required fields in the schema. If rows of the variant may have no value, make the field optional in the schema (`severity String?`), emit the contract again and migrate the database.

## `relation-write-keeps-the-variant`

This applies only when a polymorphic model's discriminator is a foreign key: the field that `@@discriminator(...)` names is also in the `fields` of a `@relation`. If the schema has no such model, there is nothing to do. In this example `Event.type` is the discriminator and points to `EventType.name`:

```ts
// Before: stored a row of type "rollback" from a create of a deploy
await db.orm.public.Deploy.create({
  target: 'eu',
  eventType: (eventType) => eventType.connect({ name: 'rollback' }),
});

// After: the variant sets the discriminator, which is the key
await db.orm.public.Deploy.create({ target: 'eu' });
```

The compiler reports nothing. In the files matched by `detection`, find the writes that use that relation, from either side, and change them:

- In a create through a variant, leave the relation out. A callback that connects or creates the variant's own value still works: keep a `create` where the call has to store that row, such as the event type `deploy`, first.
- In an update of the polymorphic model without `variant(...)`, any `connect` or `create` on the relation throws. Call `variant(value)` first if it links the row to its own type, and otherwise remove it: a row cannot change its variant this way.
- In a write from the other side, such as an `updateFirst` of `EventType` with `events: (events) => events.connect(...)`, call `events.variant(value)` with the value of the row being updated. Without `variant(...)`, or with another value, it throws.

Rows stored as the wrong variant before the upgrade stay as they are. If the application used such a call, tell the user, so that they can look for rows whose discriminator does not match their other fields, or rows of a variant's own table whose base row has another discriminator.

## `create-needs-foreign-key-or-callback`

Where the compiler reports a missing key field, such as `authorId` or an `id` without a default, or a missing relation field, in a `create()` of the SQL ORM client, give the field, or for a foreign key a callback that supplies it:

```ts
// Before: compiled, and the database refused the row
await db.orm.public.Post.create({ title: 'Hello' });

// After
await db.orm.public.Post.create({ title: 'Hello', authorId: 1 });
await db.orm.public.Post.create({ title: 'Hello', author: (author) => author.connect({ id: 1 }) });
```

A relation field given as `undefined`, such as `author: maybeCallback`, does not count as a callback. Where the callback is optional, write one `create()` with it and one with the key.

## `error-meta-variant-is-the-discriminator-value`

Where code reads `meta.variant` of an `ORM.OPERATION_UNSUPPORTED` error whose `meta.reason` is `mti-variant` or `variant-already-selected`, and compares or prints it as a model name, read `meta.variantModel` instead. Other codes, such as `ORM.VARIANT_KEY_CONFLICT`, already gave the discriminator value and need no change.

## `upsert-conflict-on-is-a-list`

In every file matched by `detection` in an extension, its example projects or its test projects, find each `conflictOn` given to an `upsert()` of the SQL ORM client, whether written inline, in shorthand (`upsert({ create, update, conflictOn })`) or held in a variable, and rewrite the object as the list of its keys, in the same order, dropping the values:

- `conflictOn: { email: 'a@example.com' }` becomes `conflictOn: ['email']`.
- `conflictOn: { email }` becomes `conflictOn: ['email']`.
- `conflictOn: { tenantId: t, userId: u }` becomes `conflictOn: ['tenantId', 'userId']`.
- An object built elsewhere, such as a criterion also passed to `whereUnique()`, becomes the list of its field names where `upsert()` is called; keep the object for `whereUnique()`, which still takes one.

`detection` cannot see every case, so also run the type-check in `conflict-on-names-one-conflict-target`: it reports each `conflictOn` that is still an object in the code it checks, and that section's manual search covers the code it does not check.

The row is still found by the `create` values of those fields, so make sure `create` gives each of them. If a value in the old object differed from the one in `create`, the call already used the `create` value; the object's value was never read.

Leave the MongoDB ORM's `where(…).upsert(…)` as it is: it has no `conflictOn`.

## `conflict-on-names-one-conflict-target`

Type-check the extension, its example projects and its test projects, and fix each `conflictOn` the compiler now refuses. The type-check reports a JavaScript file only when the project includes it and either its `tsconfig.json` sets `checkJs` or the file starts with `// @ts-check`, and never one marked `// @ts-nocheck`; it also misses a call under `// @ts-ignore` or `// @ts-expect-error` and any file marked `// @ts-nocheck`. Search every JavaScript file not checked that way, and every such suppressed line or file, for `conflictOn`, and check it against the cases below by hand:

- **An object, such as `conflictOn: { email }` given to `upsert()`.** Rewrite it as the list of its keys, `conflictOn: ['email']`, as `upsert-conflict-on-is-a-list` describes.
- **A list held in a variable typed `string[]`.** The compiler cannot tell which fields it holds. Write the list inline in the call, or declare it with `as const`, such as `const emailKey = ['email'] as const`.
- **An empty list, `conflictOn: []`.** It is refused now. Leave `conflictOn` out instead: `upsert()` then resolves conflicts on the primary key, and `createAll()` and `createAndCount()` with `onConflict: 'skip'` skip on any unique key.
- **Part of a compound key.** Name all its fields.
- **Fields that are unique in the database but not declared unique in the contract**, such as a unique index created by hand. Declare the index in the contract as the database has it, before the emit:
  1. In a Prisma schema, write `@@index([a, b], unique: true, map: "<the index's name in the database>")`. In a TypeScript contract, add `constraints.index([cols.a, cols.b], { unique: true, map: '<name of the index in the database>' })` to the model's `.sql(({ cols, constraints }) => ({ indexes: [...] }))`. List the fields in the index's column order. Do not also declare the fields unique (`@unique` or `@@unique`, or `.unique()` or `constraints.unique(...)`), which would add a second unique structure.
  2. After the emit, run `prisma db verify --schema-only` against each database that already has the index; if it reports the index as different, change the declaration until it matches.
  3. The planned migration creates the index on a new database. On a database that has exactly this index, `prisma db migrate` finds it in place and skips the operation.
- **A partial or expression unique index.** It cannot be named in `conflictOn`, because the database needs its condition or expression to match it. Name another key, or write the statement with the raw lane.
- **Fields that are not unique.** The database cannot resolve a conflict on them. Name a key, or leave `conflictOn` out.

If the compiler reports nothing but the call is refused with `ORM.ARGUMENT_INVALID` when it runs, the contract's type is too wide to name its keys, such as a contract typed `Contract<SqlStorage>`, or the list names a field twice: fix the list from the keys the message names.

## `variant-upsert-refuses-other-variant-row`

The variants of a polymorphic model share its key, so the conflict values of an `upsert()` on a collection narrowed with `variant(value)` can be held by a row of another variant. The call used to update that row and return it. It now rejects with `ORM.VARIANT_KEY_CONFLICT`, and the row is left unchanged. The error's `meta` has `method` (`'upsert()'`), `model`, and `variant`, the variant's discriminator value.

- **Without `where()` or `whereUnique()`**, the upsert runs, then a `SELECT` in the same transaction checks that its row is a row of the variant, and the rejection rolls the upsert back.
- **With `where()` or `whereUnique()`**, the read before the upsert that finds the row its conflict values match rejects, before anything is written. A row of the variant outside the filter is refused with `ORM.ARGUMENT_INVALID` (`problem: 'existing-row-outside-filter'`), as `creates-honor-where` describes.
- **`upsert()` on a variant stored in its own table**, which was refused with `ORM.OPERATION_UNSUPPORTED`, now works and writes both tables. It refuses another variant's key in the same way, and needs `db.returning`: without it, it is refused with `ORM.CAPABILITY_MISSING`.

Because of the check, an `upsert()` on a variant without a filter now runs one more statement than before, in a transaction the ORM opens, or a savepoint inside `db.transaction(fn)`. It needs that transaction, so it is refused before it writes, with the same `meta.variant` (with a filter, the filtered collection's refusals apply, without `meta.variant`):

- with `ORM.CAPABILITY_MISSING` on a contract that does not require `conn.interactiveTransactions`; add the driver's list, as `transaction-needs-driver-capabilities` says.
- with `ORM.OPERATION_UNSUPPORTED` (`reason: 'null-conflict-value'`) on a contract without `db.returning`, when a conflict value is null: the row cannot be read back by a null. Give the conflict column a value. An `upsert()` on a variant through a queryable built by hand without `transaction` is refused with `ORM.OPERATION_UNSUPPORTED` (`reason: 'no-transaction'`) before it writes; give the queryable a `transaction`.

`detection` matches every file that calls `.upsert(` or reads `['upsert']`, MongoDB ORM calls included. It is that broad because the collection is often narrowed in another file. In each file it matches in an extension, its example projects or its test projects, find each `upsert()` of the SQL ORM client called on a collection narrowed with `variant(value)`, whether in one chain or through a variable, following the collection back to where it was made. For each such call, decide what it should do when a row of another variant holds its conflict values:

- **Fail.** Leave the call as it is. The error has `code` `ORM.VARIANT_KEY_CONFLICT` and `meta.variant`.
- **Update that row, as the call did before.** Keep the `upsert()`. When it rejects with that error, apply the same update through the model's collection without `variant()`, keeping every `where()` condition of the original call and adding one on the conflict values, such as `db.orm.public.Task.where({ tenantId }).where({ id: 1 }).updateFirst({ title: 'Dishes' })` for a call made with `where({ tenantId })`. Dropping the call's conditions could update a row the call was not allowed to reach, such as another tenant's. The update returns a row of the base model, or `null` when no row matches.

The MongoDB ORM is unchanged.

## `upsert-refuses-another-unique-index`

MySQL and MariaDB only. The error names the other key. Where a call is refused, find the row by its conflict fields and write it in a transaction, so that only that row can be updated:

```ts
await db.transaction(async (tx) => {
  const updated = await tx.orm.User.where({ email }).updateFirst(update);
  if (updated === null) await tx.orm.User.create({ ...create, email });
});
```

`updateFirst` returns `null` when no row matches. A `create` that collides on the other key now fails with a unique constraint error and changes nothing, as does one of two calls that create the same row at the same time: run that one again. A call whose `create` leaves out an auto-increment key is not refused for that key.

On a table with a unique index on an expression, every `upsert()` is refused: the client cannot tell which values collide on the expression. Use the transaction above there.

## `variant-collection-class-refused`

In every file matched by `detection` in an extension, its example projects or its test projects, find each `collections` option passed to a SQL client or to `orm()`. For each key, check in the contract source whether the model is a variant: its `model` block in `schema.prisma` has `@@base(Base, "value")`. Skip keys whose model has no `@@base`.

For each key that names a variant, remove it from `collections` and sort the class's methods by the fields they use:

- A method that uses only the base model's fields (those of the model named in `@@base`) moves to a class for the base model, registered under the base model's name. A class's methods are gone after `variant(value)`, so call the method before it, as for a class method `titled(...)` of your own: `db.orm.public.Task.titled('Crash').variant('bug')`.
- A method that uses a field only the variant declares, such as `severity` on `Bug`, does not compile on the base model's class. Turn it into a fragment made from the variant's collection and apply it with `with`: `const critical = db.orm.public.Bug.fragment((bugs) => bugs.where({ severity: 'critical' }))`, then `db.orm.public.Bug.with(critical).all()`. A method that takes arguments becomes a function that returns a fragment.

Run the tests that cover these calls afterwards.

# Conditions and operation results in the SQL ORM client

These entries are for code of the extension, its examples and its tests that calls an operation or a comparison on a field of the ORM's model accessor, or a function of `fns`, in a callback such as `where` or `orderBy`. A collection method the extension contributes is such code. How an extension declares an operation changes only as `operation-signatures-state-nullability` says.

Type-check first: the compiler reports most of these changes. The entries also say how to find an `instanceof` check or a cast through `unknown`, which it does not report. Code that writes each condition where it is used, as in `where((p) => or(p.title.ilike(a), p.body.ilike(b)))`, needs no change.

## Terms

In the examples:

- `collection` is an ORM collection, such as the one a collection method works on, and `Post` with the fields `id`, `title`, `views`, `embedding` and the relation `comments` is an application's model.
- `p` is the model accessor a `where` callback receives, as in `collection.where((p) => p.views.gt(100))`.
- `fns` is the member of the callback's second argument, as in `where((p, { fns }) => fns.eq(p.id, 1))`.
- `CodecField`, `Condition`, `and`, `or`, `not` and `all` come from `@prisma/orm-family-sql/orm-client`, called the `orm-client` path below.
- `Contract` is the type of an emitted `contract.d.ts`. In code generic over the contract, leave a result unannotated where these instructions annotate it with `Contract`, and keep each condition that has another type in its own variable.

Terms:

- A syntax-tree node, or node, is a value of the type `AnyExpression`, such as `OperationExpr` or `AndExpr`. Relation filters such as `p.comments.some()`, and `all()`, the condition every row meets, as in `where(all())`, return nodes.
- An expression is a value with `returnType` and `buildAst()`, which returns its node. An expression without methods is one that has nothing else.
- A predicate operation is one whose declared result is boolean: `ilike`, `fullTextMatches` (Postgres); `stDwithin`, `stContains`, `stWithin`, `stIntersects`, `stIntersectsBbox` (PostGIS, without the `st` prefix in `8.0.0-rc.29`). Its result when it is called as a method on a field, as in `p.title.ilike('%x%')`, is a predicate result: the field of the codec the operation declares, `pg/bool@1` for each of these, which is the Boolean field on Postgres.
- A value operation is any other: `fullTextRank`, `fullTextHeadline` (Postgres); `cosineDistance`, `cosineSimilarity` (pgvector); `stDistance`, `stDistanceSphere` (PostGIS, `distance` and `distanceSphere` in `8.0.0-rc.29`). Its result when it is called as a method on a field is a value result.
- An operation another extension registers, your own among them, follows the same rules. The detection patterns name only the operations above: search for calls of other operations on fields too, in your code and your tests.
- `CodecField<Contract, CodecId, N>` is the type a model field of the codec `CodecId` has, nullable when `N` is `true`. Which comparison methods it has depends on the traits the codec declares, such as `equality` and `order`.
- A condition is what `where` accepts: a node, or an expression of the contract's boolean codec.
- A Boolean field is the `CodecField` of the contract's boolean codec: `CodecField<Contract, 'pg/bool@1', false>` on Postgres, `true` as the third argument when it is nullable. The boolean codec is `mysql/boolean@1` on MySQL and MariaDB and `sqlite/boolean@1` on SQLite. Where an example writes `pg/bool@1` for a predicate result of another operation, write the codec that operation declares.

## What changed

What an ORM callback builds from a field is now a field of the codec of what it built, and a condition built from a field or from `fns` is a Boolean field; relation filters and `all()` are still nodes. A Boolean field is an expression, so `where`, the relation filters, `and`, `or`, `not`, `fns.and` and `fns.or` accept it where they accepted a condition before, and the SQL does not change.

| Written as | In `8.0.0-rc.29` | Now |
| --- | --- | --- |
| a predicate operation on a field, `p.title.ilike('%x%')` | a node | a Boolean field |
| a value operation on a field, `p.title.fullTextRank(q)` | an object with `asc()`, `desc()` and comparison methods that return nodes | the field of the operation's return codec, `CodecField<Contract, 'pg/float4@1', false>` for `fullTextRank` on a field that is not nullable, when the contract has that codec |
| a comparison on a field, `p.views.gt(10)`, `p.title.isNull()` | an expression without methods | a Boolean field |
| a comparison on a value result, `p.title.fullTextRank(q).gt(0.1)` | a node | a Boolean field |
| `fns.eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`, `exists`, `notExists`, `and`, `or`, and an operation called through `fns` whose result is boolean, such as `fns.ilike(p.title, '%x%')` | an expression without methods | a Boolean field |
| `fns.raw` with `.returns('pg/bool@1')` | an expression with `asc()` and `desc()` | a Boolean field that also has `asc()` and `desc()` |
| a relation filter, `p.comments.some()` | a node | a node |

An operation result is nullable when the field it is called on, or a column or value passed to it, can be null, as for an operation called through `fns`: `p.embedding.cosineDistance(v)` on a nullable `embedding` is `CodecField<Contract, 'pg/float8@1', true>`, and `p.title.ilike(p.subtitle)` with a nullable `subtitle` is `CodecField<Contract, 'pg/bool@1', true>`. A result of PostGIS's `stDistance` and `stDistanceSphere` is always nullable. On a field that cannot be null the method has two signatures, so call it to get the exact type: `ReturnType<typeof p.title.ilike>` reads the last one, which is nullable. A comparison on a value result is nullable when the result or the argument is. The nullability of the other entries in the table is what it was, except for an operation called through `fns` with a column or value that can be null, for `fns.in` and `fns.notIn` over a list whose elements can be null, which are now nullable, and for `fns.and` and `fns.or` (`fns-and-or-typed-by-predicate-results`).

An operation result and a condition now have what a field of their codec has:

- The comparison methods the codec's traits give. A condition on Postgres has `eq`, `neq`, `in`, `notIn`, `isNull` and `isNotNull`, so `p.views.gt(10).isNull()` and `p.title.ilike('%x%').eq(false)` compile and are sent as written, as in `WHERE ("posts"."views" > $1) IS NULL`. `pg/bool@1` has no `order` trait, so a condition has no `asc()` or `desc()`, except a result of `fns.raw`.
- The operations registered for the codec, as in `p.title.fullTextHeadline(q).ilike('%<b>%')`.
- On a nullable result, comparison methods that accept `null`, as a nullable field's do: `p.embedding.cosineDistance(v).eq(null)`.

An annotation of a field comparison or a condition from `fns` as `Expression<{ codecId: 'pg/bool@1'; nullable: false }>` or `Condition<Contract>` keeps compiling, except `nullable: false` on a condition from `fns` that is nullable now. What stops compiling, or fails at run time:

- a node method, a node member or a node type on a value that was a node: a predicate result, a comparison on a value result, and the result of `and`, `or` and `not` when one of these is an operand and no operand is a node (the first four entries below);
- an `instanceof` check or a cast through `unknown` on such a value, which TypeScript does not report: at run time the check is `false` and a node member read through the cast is `undefined` (the same entries say where);
- a field method chosen by a variable that names several operations with different parameters, such as `p.path[name](value)`, on a field that cannot be null: TypeScript cannot call a union of methods with two signatures each. Write one call for each name, such as `name === 'ilike' ? p.title.ilike(text) : p.title.fullTextMatches(query)` in place of `p.title[name](value)`;
- a variable or array whose type TypeScript inferred (`inferred-condition-type`);
- `nullable: true` on some results of `fns.and` and `fns.or` (`fns-and-or-typed-by-predicate-results`);
- an exact type assertion on a condition (`exact-condition-type-in-type-tests`).

The types of `and`, `or` and `not` from the `orm-client` path do not change. When each operand is written as its own argument and is an expression, they return an expression without methods, so `not(p.views.gt(10)).isNull()` and `and(a, b).eq(false)`, where `a` and `b` are conditions, do not compile, as in `8.0.0-rc.29`. Use `fns.and` and `fns.or` in place of `and` and `or` where the result needs methods: `fns.and(a, b).eq(false)`. `fns` has no `not`.

`Condition<Contract>` may be a node, so a value of that type has no `buildAst()` and no methods. Annotate a value `Condition<Contract>` only where the code passes it on to `where`, a relation filter, `and`, `or`, `not`, `fns.and` or `fns.or`.

## `predicate-result-has-no-node-methods`

Replace `.not()` on a predicate result with `not` from the `orm-client` path; `fns` has no `not`:

```ts
import { not } from '@prisma/orm-family-sql/orm-client';

// before: collection.where((p) => p.title.ilike('%x%').not());
collection.where((p) => not(p.title.ilike('%x%')));
```

Call any other node method, such as `collectColumnRefs()` or `toExpr()`, on the node: `p.title.ilike('%x%').buildAst().collectColumnRefs()`.

## `predicate-result-is-not-a-node`

- An `instanceof` check on the result is now `false` at run time, and TypeScript does not report it. Check the node instead.

  ```ts
  // before: result instanceof OperationExpr
  result.buildAst() instanceof OperationExpr
  ```

- A cast to a node class, such as `OperationExpr` from `@prisma/orm-family-sql/relational-core/ast`, no longer compiles. A cast through `unknown` compiles, and a node member read on it is `undefined` at run time. Cast the node instead.

  ```ts
  // before: const op = p.title.ilike('%x%') as OperationExpr;
  const op = p.title.ilike('%x%').buildAst() as OperationExpr;
  ```

- A variable annotated `AnyExpression` that holds a predicate result: remove the annotation, or annotate it `Condition<Contract>` where the code only passes it on.

  ```ts
  import type { Condition } from '@prisma/orm-family-sql/orm-client';

  // before: const matches: AnyExpression = p.title.ilike('%x%');
  const matches: Condition<Contract> = p.title.ilike('%x%');
  ```

- A function whose parameter is typed `AnyExpression` and that receives a predicate result: pass the node, as in `walk(p.title.ilike('%x%').buildAst())`. Or type the parameter `Expression<{ codecId: 'pg/bool@1'; nullable: boolean }>`, a type that takes both nullabilities, with `Expression` from `@prisma/orm-family-sql/builder/types`, and call `buildAst()` on it where the body needs the node.

Notes on the detection:

- A file may match just because it names `AnyExpression` and calls something unrelated, such as `element.contains(other)`; change only results of operations called on ORM fields. A file also still matches after it is rewritten, because the rewrites keep `OperationExpr` or `AnyExpression`, as in `p.title.ilike('%x%').buildAst() as OperationExpr`; such a match needs no further change.
- The detection does not find a cast to, or an `instanceof` check against, a node class other than `OperationExpr`. In the files that call a predicate operation, search for `instanceof` and `as` followed by a name ending in `Expr`, such as `BinaryExpr`.

Remove an import that is no longer used.

## `value-result-comparison-is-a-condition`

A comparison on a value result is a Boolean field, nullable when the result or the argument is. Rewrite it as for a predicate result above:

- Replace `.not()` with `not(...)`: `not(p.title.fullTextRank(q).gt(0.1))`.
- Where code reads the node, such as `.kind`, `.left`, `.right`, `.op`, `.accept(...)` or `.rewrite(...)`, or passes the comparison where a node is expected, call `.buildAst()` on it first.
- Replace an annotation as `AnyExpression` with `Condition<Contract>` where the code only passes the value on, or leave the type to inference.
- A cast through `unknown` to a node class, such as `(rank.lt(1) as unknown as BinaryExpr).left` with `const rank = p.title.fullTextRank(q)`, compiles and reads `undefined` at run time; cast the node instead, as in `(rank.lt(1).buildAst() as BinaryExpr).left`.

Notes on the detection:

- It finds a node method or member read directly on such a comparison.
- It does not find an annotation as `AnyExpression`, a comparison passed to a parameter typed as a node, a cast or an `instanceof` check. In the files that call a value operation, search for `AnyExpression`, `instanceof`, and `as` followed by a name ending in `Expr`.

## `and-or-not-with-operation-results`

What `and`, `or` and `not` from the `orm-client` path return depends on the types of their operands where they are called:

| Operands | Result |
| --- | --- |
| an operand typed as a node, such as `p.comments.some()` | a node: `AndExpr`, `OrExpr`, or `AnyExpression` for `not` |
| each operand written as its own argument and typed as an expression | an expression without methods |
| a spread of an array, as in `and(...conds)`, or operands typed `Condition<Contract>`, with no operand typed as a node | a node or an expression: TypeScript cannot tell which from these types |

A predicate result and a comparison on a value result were nodes and are now expressions. A call in which every operand that was a node is one of them now gives the second or the third row, where it gave the first:

```ts
// before: and(p.title.ilike('%a%'), p.views.gt(1)).not()
not(and(p.title.ilike('%a%'), p.views.gt(1)));

// before: const both: AndExpr = and(p.title.ilike('%a%'), p.views.gt(1));
const both = and(p.title.ilike('%a%'), p.views.gt(1));
const node = both.buildAst();

// before: and(...conds).not(), with const conds = [p.title.ilike('%a%'), p.title.ilike('%b%')]
not(and(...conds));
```

- Replace `.not()` on the result with `not(...)` around it.
- For the second row, where code reads the node, such as `.exprs`, `.kind` or `.expr`, call `.buildAst()` on the result first. Where code annotates the result as `AndExpr`, `OrExpr` or `AnyExpression`, leave the type to inference. For the third row neither a node member nor `.buildAst()` compiles. Pass the operands as separate arguments, so the second row applies, and call `.buildAst()`; or, inside a callback, use `fns.and(...conds)` or `fns.or(...conds)`, which take a spread and return a Boolean field, which has `.buildAst()`. Otherwise a node member cannot be read from the result; replace a `.not()` on it with `not(...)` around the call.
- An `instanceof AndExpr`, `OrExpr` or other node class check on the result is `false` at run time when the call has at least one operand and every operand is an expression when it runs, as in the second row, or a spread of an array that is not empty and holds only expressions; there, check `.buildAst()` instead. With no operand, as for an empty array, or with an operand that is a node, such as a relation filter, the result is still a node and the check does not change.

The detection finds a node method or member read directly on a call of `and`, `or` or `not`, also when an operand is a node and nothing changed; change only calls with a predicate result or a comparison on a value result among the operands. It does not find an annotation such as `const both: AndExpr`, or an `instanceof` check: in files that call `and`, `or` or `not`, search for `AndExpr`, `OrExpr`, `AnyExpression` and `instanceof`.

## `inferred-condition-type`

This change has no detection pattern; the TypeScript compiler reports each place. A variable or array whose type TypeScript inferred from its first condition refuses a later condition of another type:

| Type inferred from | Now refuses |
| --- | --- |
| a predicate result, or a comparison on a value result | a node, such as a relation filter or `all()` |
| a field comparison, or a condition from `fns` | an expression without methods, such as the result of `and`, `or` or `not` from the `orm-client` path |
| any condition | a condition of the other nullability, which `8.0.0-rc.29` refused too |

Annotate the variable `Condition<Contract>` or the array `Condition<Contract>[]`:

```ts
// before: const conds = [p.title.ilike('%a%')];
const conds: Condition<Contract>[] = [p.title.ilike('%a%')];
conds.push(p.comments.some(), all());

// before: let c = fns.eq(p.id, 1);
let c: Condition<Contract> = fns.eq(p.id, 1);
c = not(p.views.gt(1));
```

These keep compiling without an annotation, because TypeScript infers the type from every condition:

- a list written in one array literal, such as `[p.title.ilike('%a%'), p.comments.some()]`;
- a ternary, such as `flag ? p.views.gt(1) : and(p.views.gt(1), p.views.lt(5))`;
- an array that starts empty, `const conds = []`, and is filled with `push` before it is used.

## `fns-and-or-typed-by-predicate-results`

In `8.0.0-rc.29`, `fns.and` and `fns.or` counted an operand that was a node as nullable. A predicate result and a comparison on a value result were nodes; now each counts with its own nullability, as a field comparison does. So on fields that are not nullable, with arguments that cannot be null, the result may now be typed not nullable:

```ts
// before: const both: Expression<{ codecId: 'pg/bool@1'; nullable: true }> = fns.and(p.title.ilike('%a%'), p.title.fullTextMatches(q));
const both = fns.and(p.title.ilike('%a%'), p.title.fullTextMatches(q));
// CodecField<Contract, 'pg/bool@1', false>
```

The same holds when such an operand is a call of `and`, `or` or `not` with its operands written as separate arguments, one of them a predicate result or a comparison on a value result. A call with a spread, `and(...conds)`, still counts as nullable.

- Where code annotates or asserts the result with `nullable: true`, change it to the nullability the operands give: `true` when an operand is nullable, where an operand that is a node, such as a relation filter, counts as nullable; otherwise `false`. Or leave the type to inference.
- The detection finds every call of `fns.and` and `fns.or`. Change only those with such an operand and an annotation or assertion of the result.

## `exact-condition-type-in-type-tests`

A type test that asserts the exact type of a field comparison, a comparison on a value result, a predicate result or a condition from `fns`, with `Expression`, `FunctionCondition` (the type of a built-in condition from `fns` in `8.0.0-rc.29`) or `AnyExpression`, fails. Assert the Boolean field instead, with `true` in place of `false` where the condition is nullable:

```ts
import type { CodecField } from '@prisma/orm-family-sql/orm-client';

// before: expectTypeOf(p.views.gt(1)).toEqualTypeOf<Expression<{ codecId: 'pg/bool@1'; nullable: false }>>();
expectTypeOf(p.views.gt(1)).toEqualTypeOf<CodecField<Contract, 'pg/bool@1', false>>();
// before: expectTypeOf(p.title.ilike('%a%')).toEqualTypeOf<AnyExpression>();
expectTypeOf(p.title.ilike('%a%')).toEqualTypeOf<CodecField<Contract, 'pg/bool@1', false>>();
```

The detection also finds assertions of other values; change only those whose subject is one of the conditions above.

## `comparison-methods-takes-the-contract`

`ComparisonMethods` is exported because other types use it. It was never meant to be written by hand. Where code uses it to type a field that a function takes, write `CodecField<Contract, CodecId, Nullable>`: the contract's type, the field's codec id, and `true` when the field is nullable. It has the same comparison methods, and a field of any model with that codec fits it.

```ts
import type { CodecField } from '@prisma/orm-family-sql/orm-client';

// before: (views: ComparisonMethods<number, 'equality' | 'order', 'pg/int4@1', never, 'pg/bool@1', false>) => views.gt(100)
const isPopular = (views: CodecField<Contract, 'pg/int4@1'>) => views.gt(100);

collection.where((p) => isPopular(p.views));
```

Leave the function's return type to inference. In code generic over the contract, `CodecField` has no comparison methods, because TypeScript does not know the codec's traits there: type the parameter by the method the function calls, as in `<R>(views: { gt(value: number): R }) => views.gt(100)`.

# ORM client, MongoDB

## `mongo-undefined-filter-value-is-refused`

In every file matched by `detection` in an extension, its example projects or its test projects, look at the `where` calls of the MongoDB ORM. For each value that may be `undefined`: check a required value before the query; write an optional filter as `.with((q) => value !== undefined && q.where({ field: value }))`; pass `null` to match documents that have no value. A filter expression such as `MongoFieldFilter.eq(path, value)` is refused when `value` holds `undefined` anywhere, for every operator, because the driver would send it as `null`, which also matches documents that do not have the field. Remove `undefined` items from a list before the call. A value compared with a scalar field, such as a `Json` value, is checked at its top level and in the items of a list only.

A type written as `Parameters<typeof collection.where>[0]` now names `MongoFilterExpr` or a hint, because `where` checks an object against the argument it is given, so it does not name the object filter type. Name the filter type instead: `MongoWhereFilter<Contract, 'Model'>` from `@prisma/orm-mongo/orm` for the object form, or `MongoFilterExpr` from `@prisma/orm-mongo/query-ast/execution`, or pass the object to `where` directly.

## `mongo-write-with-an-empty-filter-is-refused`

For each write, make sure the collection has a condition beyond `variant(...)`. Where every document is meant, write `where(all())`, with `all` from `@prisma/orm-mongo/orm`, before `updateAll`, `updateAndCount`, `deleteAll` or `deleteAndCount`. `updateFirst`, `deleteFirst` and `upsert` need a condition that names the document. Check first that the code is meant to change every document.

## `mongo-prepared-parameter-undefined`

Pass `null`, not `undefined`, for a parameter with no value to write; for an optional filter, prepare a second statement without the parameter. Code that reads `error.details.name` from `RUNTIME.PREPARE_MISSING_PARAM` reads `error.meta.name`.
