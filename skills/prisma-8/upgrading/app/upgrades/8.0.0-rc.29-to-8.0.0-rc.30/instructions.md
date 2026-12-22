---
from: "8.0.0-rc.29"
to: "8.0.0-rc.30"
changes:
  - id: engine-pin-moves-to-0-12-5
    summary: |
      The toolchain now requires `@prisma/cli-engine@0.12.5` (up from 0.12.2 in the last release, or 0.12.3 or 0.12.4 in a development build). A project that depends on `@prisma/cli-engine` itself and uses it with the ORM toolchain must move to `0.12.5`; a pin no package uses with the toolchain can stay, as listed below.
    detection:
      glob: "**/{package.json,pnpm-workspace.yaml}"
      matches:
        - '@prisma/cli-engine(?:@[^''"\s:]*)?[''"]?\s*:(?!\s*[''"]?0\.12\.5[''"]?\s*(?:[,}\r\n#]|$))'
  - id: yarn-management-api-sdk-range
    summary: |
      With Yarn, a `package.json` that lists `@prisma/management-api-sdk` at an exact version, as Yarn apps made by create-prisma do, makes Yarn install `@prisma/orm-toolchain` twice, and every ORM command stops with `CLI.SECOND_PACKAGE_COPY`. Write the range the new `prisma` version lists.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/management-api-sdk"\s*:\s*"\d'
  - id: format-version-0-refused
    summary: |
      A `migration.json` or a ref file without `"formatVersion"`, as a release candidate wrote it, is refused with `MIGRATION.FORMAT_VERSION_MISSING`, and a `contract.json` or snapshot with `"schemaVersion"` in its place with `CONTRACT.FORMAT_VERSION_MISSING`. Release candidates up to `8.0.0-rc.29` read such a file. Run the script of the `stored-files-format-version` change in the `8.0.0-rc.25` to `8.0.0-rc.26` guide, which adds the version to each file and changes no hash.
    detection:
      glob: "**/*.json"
      matches:
        - '"schemaVersion"\s*:\s*"1"[\s\S]*"targetFamily"\s*:|"targetFamily"\s*:[\s\S]*"schemaVersion"\s*:\s*"1"'
        - '(?<![\s\S])(?![\s\S]*"formatVersion"\s*:)[\s\S]*"migrationHash"\s*:'
        - '(?<![\s\S])(?![\s\S]*"formatVersion"\s*:)(?=[\s\S]*"hash"\s*:)[\s\S]*"invariants"\s*:'
  - id: postgres-schema-lists-capabilities
    summary: |
      On PostgreSQL, a Prisma schema that lists its required capabilities neither in a `capabilities` block nor in the config's contract entry is now refused when its contract is loaded, as on MySQL, MariaDB and SQLite. Before, it got the newest PostgreSQL version's list and the driver's, and `prisma contract emit` warned with `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. Add the block the warning showed, `capabilities { +postgres18 +postgresDriver }`, one member per line, to the schema.
    detection:
      glob: "**/prisma.config.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/config[''"])[\s\S]*\bcontract\s*:\s*(?:[''"`][^''"`]*(?<!\.[mc]?ts)[''"`]\s*[,}\n]|\{\s*path\s*:\s*[''"`][^''"`]*(?<!\.[mc]?ts)[''"`]\s*,?\s*\})'
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/config[''"])[\s\S]*\bcontract\s*(?::\s*(?:[\w$(]|\{\s*path\s*(?::\s*[\w$(]|[,}]))|,|\})'
  - id: postgres-define-contract-lists-capabilities
    summary: |
      The PostgreSQL `defineContract` now requires `requiredCapabilities`: leaving it out is a type error, and is refused when the contract is built with `CONTRACT.ARGUMENT_INVALID`. Before, such a contract got the newest PostgreSQL version's list and the driver's, with the warning `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. Add `requiredCapabilities: [...postgres18, ...postgresDriver]`, and import both lists from `@prisma/orm-postgres/contract-builder`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/contract-builder[''"])(?=[\s\S]*(?<![\w$])defineContract\s*(?:[(<]|as\b))'
  - id: prisma7-schema-lists-capabilities
    summary: |
      `prisma7Schema` now requires its options and their `requiredCapabilities`, since a Prisma 7 schema has no `capabilities` block: a call without them is a type error, and is refused with `CONTRACT.ARGUMENT_INVALID`. Before, it got the newest PostgreSQL version's list and the driver's, with the warning `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. Write `prisma7Schema(path, { requiredCapabilities: [...postgres18, ...postgresDriver] })`, and import both lists from `@prisma/orm-postgres/config`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\w$])prisma7Schema\s*(?:\(|as\b)'
  - id: postgres-built-source-lists-capabilities
    summary: |
      A contract source a config builds itself and passes to the PostgreSQL `defineConfig`, `prismaContract(path, { ... })` or `prisma7Contract(path, { ... })`, without `requiredCapabilities`, no longer gets PostgreSQL's mixins or the default list. A schema whose `capabilities` block includes `+postgres18` now needs `capabilityMixins` from `@prisma/orm-postgres/config` in the options of `prismaContract`, or the inclusion is a mixin that cannot be found. A source with neither a block nor a list is refused with `CONTRACT.ARGUMENT_INVALID`. Pass `capabilityMixins`, and list the capabilities in the schema's block or in `requiredCapabilities`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/config[''"])(?=[\s\S]*(?<![\w$.])prisma7?Contract\s*\()'
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/config[''"])(?=[\s\S]*@prisma/orm-family-sql/contract-(?:psl|prisma7)/provider[''"])'
  - id: built-source-lists-capabilities
    summary: |
      A contract source a config builds itself with `prismaContract(path, options)` from `@prisma/orm-family-sql/contract-psl/provider` is now refused with `CONTRACT.ARGUMENT_INVALID`, on every SQL database, when its schema has no `capabilities` block and its options have no `requiredCapabilities`. Before, it emitted a contract that requires no capabilities, or, given to the `defineConfig` of `@prisma/orm-postgres/config`, the PostgreSQL default list. Add the block to the schema and pass `capabilityMixins`, or pass `requiredCapabilities`. The block and the lists' names are the database package's.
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
  - id: declare-extension-for-pack
    summary: |
      pgvector (`@prisma/orm-extension-pgvector`), PostGIS (`@prisma/orm-extension-postgis`) and citext (`@prisma/orm-postgres-contrib/citext`) no longer declare or create their PostgreSQL extension. The application's contract declares it, in the schema the application chooses. Without the declaration, the first migration that creates a column of the extension's type fails with `type "vector" does not exist` and rolls back.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs}"
      matches:
        - "@prisma/orm-extension-(pgvector|postgis)/control|@prisma/orm-postgres-contrib/citext/control"
  - id: extension-in-prisma-schema
    summary: |
      An extension declared in the unbound namespace, or listed in a Prisma 7 schema with no `schema:`, now fails `db verify`, `db sign` and `db migrate` when it is installed in Prisma's own schema `prisma` (or `prisma_contract`). Declare it in a named namespace, such as `public`, and move it there.
  - id: prisma7-listed-extension-unbound
    summary: |
      A Prisma 7 schema read with `prisma7Schema(...)` declares each extension in its datasource `extensions` list in the application's contract: in the namespace of its `schema:` argument, or in the unbound namespace when it has none, where it used to be `public`. `vector`, `postgis` and `citext` are included, and no longer need their pack composed. The contract's storage hash changes.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs}"
      matches:
        - "prisma7Schema\\("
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
  - id: removed-renamed-type-names
    summary: |
      The type names renamed during the release candidates are no longer accepted. On PostgreSQL, `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit` are now `Int2`, `Int8Number`, `NumericString`, `NumericBigInt`, `Float4`, `Varchar` and `Varbit`. On SQLite, `BigIntNumber` is now `IntegerNumber`. On MongoDB, `Int64` is now `Int64BigInt`. On every SQL target, `sql.String` is now `sql.Varchar`. A schema that writes an old name fails to emit with `PSL_UNRESOLVED_REFERENCE`, and a TypeScript contract that calls an old `type.*` helper no longer compiles. The script rewrites each to its replacement; the contract does not change.
    detection:
      glob: "**/*.{prisma,psl}"
      matches:
        - '(?<![\s\S])(?![\s\S]*(?:^|\n)[ \t]*datasource[ \t]+\w+[ \t]*\{)[\s\S]*?(?:^|\n)[ \t]*(?!(?:model|type|enum|view|types|datasource|generator)(?![\w$]))[A-Za-z_]\w*[ \t]+(?:=[ \t]*)?(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|Int64|sql\.String)(?![\w$.])'
        - '(?<![\s\S])(?![\s\S]*(?:^|\n)[ \t]*datasource[ \t]+\w+[ \t]*\{)[\s\S]*?(?:^|\n)[ \t]*types[ \t]*\{[^}]*?(?<![\w$.])[A-Za-z_]\w*[ \t]*=[ \t]*(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|Int64|sql\.String)(?![\w$.])'
    script: ./scripts/removed-renamed-type-names/rename-removed-type-names.ts
  - id: removed-renamed-type-helpers
    summary: |
      In a TypeScript contract, `type.SmallInt()`, `type.BigIntNumber()`, `type.Numeric(...)`, `type.UnboundedInt()`, `type.Real()`, `type.VarChar(...)`, `type.VarBit(...)` and `type.sql.String(...)` are removed. The script rewrites each call to the helper of the replacement name, such as `type.Int2()` and `type.sql.Varchar(n)`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])[A-Za-z_$][\w$]*\s*\.\s*(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|sql\s*\.\s*String)\s*\('
        - '(?:\[\s*[''"`](?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit)[''"`]\s*\]|sql[''"`]?\s*\]?\s*(?:\.\s*String|\[\s*[''"`]String[''"`]\s*\]))\s*\('
    script: ./scripts/removed-renamed-type-names/rename-removed-type-names.ts
  - id: postgres-adapter-capabilities-removed
    summary: |
      `postgresAdapterCapabilities` is no longer exported from `@prisma/orm-target-postgres/adapter/adapter`. It was an empty list, since the PostgreSQL adapter declares no capabilities. Delete the import and every use. The capabilities of each PostgreSQL version are in `postgresCapabilitiesByVersion` from `@prisma/orm-target-postgres/target/server-version`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])postgresAdapterCapabilities(?![\w$])'
  - id: remove-default-sql
    summary: |
      `.defaultSql('...')` on the TypeScript contract builder is removed; a call to it no longer compiles. Write `.default(now())`, `.default(autoincrement())` or `` .default(sql`...`) `` instead.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?:\.\s*defaultSql|\[\s*[''"`]defaultSql[''"`]\s*\])\s*(?:\?\.\s*)?\('
  - id: required-check-name-reserved
    summary: |
      A check name ending in `_required` that has the shape `<table>_<column>_required` is now reserved for the check above, on every SQL database. `prisma contract emit` refuses an `@@check` (or `check()`) whose `name:` has that shape with `CONTRACT.CHECK_NAME_RESERVED`. Rename it.
    detection:
      glob: "**/*.{prisma,ts,mts}"
      matches:
        - '(?:@@check|\bcheck)\s*\([\s\S]{0,400}?name:\s*["''][^"'']*_required["'']'
  - id: polymorphic-shapes-refused-at-emit
    summary: |
      `prisma contract emit` now refuses polymorphic SQL schemas it used to accept and could not honour: a variant field that restates a base field differently (`PSL_VARIANT_FIELD_DIFFERS_FROM_BASE`), or that a variant with `@@map` restates exactly but uses in a constraint, index or relation (`PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD`), or that a variant sharing its base's table stores in the column of a base field, or a variant with `@@map` stores in the column of the base's key under another name (`PSL_DUPLICATE_STORED_NAME`); one column that two variants sharing the base's table give different types (`PSL_VARIANT_COLUMN_TYPE_CONFLICT`); a variant with its own table whose base has no primary key (`PSL_VARIANT_TABLE_NEEDS_BASE_KEY`); and `@default(autoincrement())` on a field of a variant that shares its base's table (`PSL_VARIANT_SHARED_AUTOINCREMENT`). A field restated exactly as the base declares it is accepted, and the contract now lists it once, on the base.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\('
  - id: sql-model-refuses-polymorphism-keys
    summary: |
      The SQL TypeScript contract builder's `model()` throws `CONTRACT.VALIDATION_FAILED` when it is given `discriminator`, `variants` or `base`. It never supported them: it ignored them and gave each variant a table of its own. Declare polymorphism in a PSL schema.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*\bmodel\s*\()[\s\S]*\b(?:discriminator|variants|base)\s*:'
  - id: sqlite-unique-index-in-migrations
    summary: |
      On SQLite, `createIndex` in a migration now takes `unique: true`, and the planner writes it for `@@index(..., unique: true)`. Up to `8.0.0-rc.29` the planned migration created the index without `UNIQUE`, so applying it failed with `MIGRATION.SCHEMA_VERIFY_FAILED`. Such a migration needs `unique: true` added by hand.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@@index\([^\n]*\bunique\s*:\s*true'
        - '\bindex\s*\([\s\S]{0,300}?\bunique\s*:\s*true'
  - id: required-variant-field-check
    summary: |
      On PostgreSQL, a required field of a variant that shares its base model's table (a model with `@@base(...)` and no `@@map`) is now enforced, when Prisma manages the base table (its control policy is `managed`, the default), by a check on the base table, such as `"type" NOT IN ('bug') OR "severity" IS NOT NULL`. The contract's storage hash changes, so the next `prisma db update` or `prisma migration plan` adds the check. Earlier releases stored such a field in a nullable column with nothing enforcing it, so rows of the variant may hold NULL in it; applying the check then stops before changing anything, names the field and gives the `--backfill` route.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
  - id: variant-storage-move-check
    summary: |
      On every SQL database, a plan that adds `@@map` to a variant that shares its base model's table, or removes it from a variant with a table of its own, now starts with a check that the base table holds no row of that variant. The plan does not move the variant's rows; earlier releases planned an empty table (or dropped the variant's table) and lost their values. `prisma migration plan` prints `MIGRATION.VARIANT_ROWS_NOT_MOVED` for it, and `prisma db migrate` or `prisma db update` stops at the check, before changing anything, while such rows exist. The plan no longer asks `--delete` about the columns or table only that variant used.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
  - id: variant-shared-column-field-cleared
    summary: |
      On PostgreSQL, when a variant's field is renamed or removed while another variant's field keeps the same column of the base table (`Bug.note` and `Chore.note` both stored in `note`), the plan now clears the column in that variant's rows and asks first, with `--delete Bug.note`. Earlier releases asked nothing and left the old values where nothing read them.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
  - id: postgis-operations-named-after-st-functions
    summary: |
      PostGIS's query operations are named after PostGIS's `ST_` functions: `location.contains(area)` becomes `location.stContains(area)`, and `fns.distance(...)` becomes `fns.stDistance(...)`. Rename the calls on `geometry` fields and in `fns`. The old names no longer exist, so TypeScript reports each typed call that is left.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '[''"]@prisma/orm-extension-postgis(?:/[^''"]*)?[''"]'
        - '\bfns\s*\.\s*(?:contains|distance|within|intersects)\s*\('
        - '\.\s*(?:distanceSphere|dwithin|intersectsBbox)\s*\('
  - id: variant-model-collection-is-its-base-narrowed
    summary: |
      In the SQL ORM client, the collection of a variant model (declared with `@@base`), such as `db.orm.public.Bug`, is now `db.orm.public.Task.variant('bug')`. It reads and writes only rows of the variant, with the base model's fields and its own, and it writes both tables of a variant with its own `@@map`. Before, `Bug` covered every row of the shared table, and a variant with its own table covered that table alone. Relations to a variant change the same way.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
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
  - id: variant-is-not-a-filter
    summary: |
      In the SQL ORM client, `variant(...)` no longer marks the collection as filtered in the types, so `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst` and `deleteFirst` straight after it are a compile error. Write `variant(...).where(...)`, or `variant(...).where(all())` for every row of the variant.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.variant\s*\('
  - id: variant-upsert-refuses-other-variant-row
    summary: |
      In the SQL ORM client, `upsert()` on a collection narrowed with `variant(value)` to a variant stored in the base table rejects with the new code `ORM.VARIANT_KEY_CONFLICT` when its conflict values are held by a row of another variant, and leaves that row unchanged; it used to update that row and return it. Without `where()` or `whereUnique()`, it checks its row with a `SELECT` after the upsert, in a transaction, and is refused before it writes on a contract that does not require `conn.interactiveTransactions` (`ORM.CAPABILITY_MISSING`), on a queryable that cannot open a transaction (`ORM.OPERATION_UNSUPPORTED`, `reason: 'no-transaction'`), and, without `db.returning`, when a conflict value is null (`reason: 'null-conflict-value'`).
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\.upsert\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"]upsert[''"]\]'
  - id: own-table-create-shared-column-name
    summary: |
      In the SQL ORM client, `create()` and `createAll()` after `variant(value)`, on a variant stored in its own table, write each field to its own table when a field of the variant and a field of its base model map to the same column name. They used to write one of the two values, the one given last, to both tables, so either table can hold the wrong value. A nested `r.variant(value).create()` did the same. Rows written before the upgrade are not repaired and need checking.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
  - id: relation-write-keeps-the-variant
    summary: |
      In the SQL ORM client, when the discriminator of a polymorphic model is also a foreign key, a relation callback can no longer give a row another variant. A `create` or `connect` on that relation, or from the row it points to, that would store another discriminator throws `ORM.FIELD_IMMUTABLE`, and the write is rolled back. It used to store the row as another variant.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\.\s*(?:connect|create)\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"](?:connect|create)[''"]\]'
  - id: own-table-variant-missing-row
    summary: |
      Earlier releases could leave a row in a base model's table whose discriminator names a variant stored in its own table, with no row in the variant's table. Deleting through the variant's collection (`db.orm.public.Feature.deleteAll()`) or through a relation to it deleted only the variant's row, and creating on the base model without `variant(value)` wrote only the base row. Adding `@@map` to a variant planned an empty table and did not move its rows. The variant's collection does not show such rows, so check for them once after upgrading.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
  - id: shared-table-variant-null-in-required-field
    summary: |
      A variant without its own `@@map` stores its fields in its base model's table, in columns that allow null, because the other variants leave them empty. So earlier releases could store a row of the variant with null in a field it declares required. Reads return null for the field, although its type says it cannot be null. On PostgreSQL, `required-variant-field-check` finds these rows, except in a table Prisma does not manage; on SQLite, MySQL and MariaDB nothing does, so check for them once.
    detection:
      glob: "**/*.prisma"
      matches:
        - '@@base\s*\('
  - id: variant-keeps-select-and-include
    summary: |
      In the SQL ORM client, `variant(...)` after `select(...)` or `include(...)` keeps the selected fields and the included relations in the result type, as the rows already did. Code that reads a field the selection leaves out no longer compiles, and casts that worked around the old type can be removed.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.variant\s*\('
  - id: variant-update-applies-both-tables-defaults
    summary: |
      In the SQL ORM client, an update after `variant(...)` that sets a field of either table applies the update defaults of the variant's own table too, such as an `updatedAt` field in it. No code change is needed unless something relied on that field staying as it was.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.variant\s*\('
  - id: variant-collection-class-refused
    summary: |
      In the SQL ORM client, a custom collection class can no longer be registered for a variant model, a model declared with `@@base`. `postgres({ contract, url, collections: { Bug: BugCollection } })` is a type error, and creating the client with it throws `ORM.ARGUMENT_INVALID`, which names the base model. Move methods that use only base fields to a class for the base model, and turn methods that use the variant's own fields into fragments made with `db.orm.public.Bug.fragment(...)`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])collections\s*:'
  - id: fragment-declares-required-variant-field-required
    summary: |
      A `db.fragment({ ... }, body)` that declares a required field of a variant sharing its base's table with `.optional()` (or `nullable: true`) no longer applies to that variant's collection. Declare the field as the variant does, without `.optional()`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.fragment\s*\(\s*\{'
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
  - id: undefined-in-comparisons
    summary: |
      In the SQL ORM client, a comparison given `undefined` throws `ORM.ARGUMENT_INVALID` (`problem: 'undefined-comparison-value'`): on a field (`eq`, `gt`, `in` and the others), in `fns`, in `having`, an operation an extension registers such as `ilike`, and an `undefined` item of an `in` or `notIn` list. It used to compare with `NULL` or with nothing.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:eq|neq|ne|gt|gte|lt|lte|like|ilike|in|notIn)\s*(?:\?\.)?\('
        - '\.having\s*(?:\?\.)?\('
  - id: callback-returns-a-condition
    summary: |
      In the SQL ORM client, a callback given to `where`, `first`, `firstOrThrow`, `having`, a relation filter or a nested write's `where` must return a condition, and `and`, `or` and `not` take only conditions. Anything else, such as `undefined` from `(a) => status && a.status.eq(status)`, throws `ORM.ARGUMENT_INVALID` (`problem: 'not-a-condition'`); it used to add no condition.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:where|first|firstOrThrow|having|some|every|none|count)\s*(?:\?\.)?\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>'
        - '\b(?:and|or|not)\s*\('
  - id: undefined-in-contributed-methods
    summary: |
      A method called through `using` throws `ORM.ARGUMENT_INVALID` (`problem: 'undefined-argument'`) when an argument is passed as `undefined`, such as pgvector's `using.<field>_nearest(vector, maxDistance)` with `maxDistance` undefined and PostgreSQL's full-text `using.<index>(query)` with `query` undefined. Leaving an optional argument out still works.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.using\s*(?:\?\.|\.)'
  - id: shorthand-where-needs-equality
    summary: |
      Shorthand `where({ field: value })` accepts only `null` for a value-object field, or for a field whose codec cannot compare for equality, such as a Postgres `json` column; a value there no longer compiles, as it already threw `ORM.FILTER_UNSUPPORTED` when run.
  - id: cursor-needs-order-by
    summary: |
      `cursor()` on an ORM collection with no `orderBy()` throws `ORM.ARGUMENT_INVALID`; the cursor used to be dropped, so the page started at the first row.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\.cursor\('
  - id: write-with-an-empty-filter-is-refused
    summary: |
      In the SQL ORM client, `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst` and `deleteFirst` throw `ORM.WHERE_MISSING` before anything is sent when the collection's filter has no condition, such as after `where({})`, a filter object built from data that came out empty, or `variant(...)` alone. They used to change every row. To change every row on purpose, write `where(all())`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst)\s*(?:\?\.)?\('
        - '\[[''"](?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst)[''"]\]'
  - id: nested-missing-where-code
    summary: |
      A nested `updateFirst` or `deleteFirst` on a to-many relation without a `where` that filters throws `ORM.WHERE_MISSING`, where it threw `ORM.ARGUMENT_INVALID` with `problem: 'missing-where'`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - 'missing-where'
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
  - id: create-needs-foreign-key-or-callback
    summary: |
      In the SQL ORM client, `create()` with a row that leaves out a required field a relation uses as its key no longer compiles unless the row has a relation callback. Such a field is a foreign key, as `authorId`, or a field that another model's relation points to, as an `id` without a default. It used to compile, and the database refused the row. This applies to every model, polymorphic or not.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.create\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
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
  - id: upsert-refuses-another-unique-index
    summary: |
      On MySQL and MariaDB, `upsert()` in the SQL ORM client is refused with `ORM.CAPABILITY_MISSING` when the `create` values can also collide on another unique index of the table, as it already was for another unique constraint or primary key. These databases apply the update to a row that collides on any unique key, so such a call could update a row `conflictOn` does not name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.upsert\s*(?:\?\.)?\('
  - id: cross-space-relation-not-followed
    summary: |
      A contract built with the TypeScript builder and used without emitting now types a relation into another contract space, such as `rel.belongsTo(AuthUser, …)` with `AuthUser` from `@prisma/orm-extension-supabase/contract`, as `never`, as the emitted `contract.d.ts` already did. So `include`, a relation filter in `where` and a nested write through that relation no longer compile. At run time such calls failed, or, when the application has its own model with the same namespace and name, read that model's table and returned wrong rows. They now fail with `ORM.RELATION_OTHER_SPACE`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '@prisma/orm-extension-supabase/contract'
  - id: include-saved-over-column
    summary: |
      In the SQL ORM client, when an included relation had the name of a column of the model's own table, as `authorId Int @map("author")` beside `author User`, the field of that column held the related rows in place of its value. That is fixed. Code that read such a row and saved the field again may have stored the related rows in the column: in a JSON column on PostgreSQL, SQLite and MariaDB, and in a text or list column on PostgreSQL. The upgrade does not repair those rows.
    detection:
      glob: "**/*.prisma"
      matches:
        - '\bmodel\s+\w+\s*\{[^}]*?\n[ \t]*(\w+)[ \t][^\n}]*\n[^}]*(?<!@)@map\("\1"\)'
        - '\bmodel\s+\w+\s*\{[^}]*(?<!@)@map\("(\w+)"\)[^\n}]*\n(?:[^\n}]*\n)*?[ \t]*\1[ \t]'
  - id: sqlite-char-read-as-stored
    summary: |
      On SQLite, a `sql.Char(n)` field, or a field of an alias stored as one (`sql.UuidString`, `sql.Ulid`, `sql.Nanoid`, `sql.Cuid2`, `sql.Ksuid`), is now read with the trailing spaces it was written with, in a row and through `include()`; it used to be read without them. PostgreSQL is unchanged.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bsql\.(?:Char|UuidString|Ulid|Nanoid|Cuid2|Ksuid)\b'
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
  - id: mongo-undefined-filter-value-is-refused
    summary: |
      The MongoDB ORM's `where` refuses a filter value that is `undefined`, with `ORM.ARGUMENT_INVALID`, where it used to leave the field out or, in a filter expression, send it as `null`. It refuses a key of an embedded document and an item of a list too, and `where({ field })` with a value that may be `undefined` no longer compiles. Write an optional filter as `.with((q) => value !== undefined && q.where({ field: value }))`; to match documents that have no value, pass `null`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.where\s*(?:\?\.)?\('
        - '\[[''"]where[''"]\]'
        - 'MongoFieldFilter\.'
        - 'Parameters<typeof [^>]*\.where>'
  - id: mongo-write-with-an-empty-filter-is-refused
    summary: |
      The MongoDB ORM's `updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst`, `deleteFirst` and `upsert` throw `ORM.WHERE_MISSING` when the collection has no condition. A write after `variant(...)` alone is newly refused, because the variant used to count as a condition. A write after `where({})`, or a filter object that came out empty, was refused before with a plain error, and now has this code. To change every document on purpose, write `where(all())`, with `all` from `@prisma/orm-mongo/orm`; it does not satisfy `updateFirst`, `deleteFirst` or `upsert`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst|upsert)\s*(?:\?\.)?\('
        - '\[[''"](?:updateAll|updateAndCount|deleteAll|deleteAndCount|updateFirst|deleteFirst|upsert)[''"]\]'
        - 'requires a \.where\(\) filter'
  - id: mongo-prepared-parameter-undefined
    summary: |
      Running a MongoDB prepared statement with a declared parameter set to `undefined` throws `RUNTIME.PREPARE_MISSING_PARAM` with `meta.problem: 'undefined-param-value'`, where it was sent as `null`. The parameter's name moved from `details.name` to `meta.name`, also when it is missing.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - 'PREPARE_MISSING_PARAM'
        - '\.prepare\s*\('
  - id: builder-field-reads-refuse-unknown-columns
    summary: |
      In a `sql()` builder callback, reading a column the field argument does not have, as `f.missing` or `f.users.missing`, throws `ORM.COLUMN_UNKNOWN` at the read, and reading a column more than one joined table has, as `f.id`, throws `ORM.COLUMN_AMBIGUOUS`; both used to read as `undefined`.
  - id: raw-returns-refuses-unregistered-codec
    summary: |
      A raw single-value projection whose `.returns(...)` names a codec id the client does not register, such as a misspelt `'pg/timestamptz@1'`, throws `RUNTIME.CODEC_DESCRIPTOR_MISSING` when the query is built; the column used to come back undecoded.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\.returns\('
  - id: operation-results-can-be-null
    summary: |
      On PostgreSQL, the result of a query operation selected in the SQL query builder is now typed `T | null` when a column or value passed to it can be null. PostgreSQL always returned null there; the type said it did not. This covers `ilike` and the full-text operations, and the operations of pgvector, PostGIS, pg_trgm, unaccent, fuzzystrmatch and ltree. PostGIS's `stDistance`, `stDistanceSphere` and `stDistanceMeters` are `number | null` (the first two were named `distance` and `distanceSphere`; see `postgis-operations-named-after-st-functions`) for every column, required or not, because a distance to an empty geometry is null. Code that uses such a result as a non-null value stops compiling. Handle the null where you read the row, for example with `row.distance ?? fallback` or by skipping the row. Do not silence the error with `!`: the value can be null. A filter in the query, such as `fns.ne(f.embedding, null)`, removes those rows but does not change the type. A result that can be null is also refused where a value that is not null is required, in the SQL query builder and in the ORM's `fns`: as the text of a `tsquery` parser, such as `fns.websearchToTsquery(fns.unaccent(f.nullableName))`, as the update value of a required field, or as an argument of your own function that takes `Expression<{ codecId: …; nullable: false }>`; give it a value in SQL, for example ``fns.raw`coalesce(${fns.unaccent(f.nullableName)}, '')`.returns('pg/text@1')``. Queries, their SQL and their results are unchanged, and a result over required columns keeps its type, apart from the three distances.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bfns\.(?:cosineDistance|cosineSimilarity|l2Distance|negativeInnerProduct|innerProduct|l1Distance|vectorDims|vectorNorm|l2Normalize|subvector|binaryQuantize|ilike|fullText(?:Matches|Rank|Headline)|trgm\w+|unaccent|isAncestorOf|isDescendantOf|matchesLquery|matchesLtxtquery|nlevel|subpath|subltree|fuzzy\w+|distance|distanceSphere|dwithin|contains|within|intersects|intersectsBbox|st[A-Z]\w*)\s*\('
  - id: in-over-a-list-with-nulls-can-be-null
    summary: |
      In the SQL query builder and the ORM's `fns`, `fns.in(value, list)` and `fns.notIn(value, list)` are now typed as conditions that can be null when `list` is a list column or parameter whose elements can be null. The database returns null there when the value is not found and the list holds a null. In a `where` nothing changes. A selected result becomes `boolean | null`, so handle the null where you read the row.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bfns\.(?:in|notIn)\s*\('
  - id: client-runtime-is-queryable
    summary: |
      On the PostgreSQL, MySQL, MariaDB and SQLite clients, `db.runtime()` and `db.connect(...)` now return the runtime as a `ClientRuntime` (from `@prisma/orm-family-sql/runtime`, also re-exported by each database package's `/family-runtime`): it has `query`, `execute` and `connection()`, and no `close()`, `prepare()` or `telemetry()`. The client owns its runtime, so `db.close()` closes it; `db.runtime().close()` used to close the driver while the client still looked open. The restriction is in the type only: the object is still the client's runtime, so JavaScript code or a cast can still call `close()`, `prepare()` and `telemetry()` on it, but `db.close()` and `db.prepare()` are the supported ways. A PostgreSQL serverless connection's `db.runtime()` changes the same way.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.(?:runtime\s*\(\s*\)|connect\s*\([^)]*\))'
  - id: undefined-prepared-parameter
    summary: |
      Running a SQL prepared statement with a declared parameter set to `undefined` throws `RUNTIME.PREPARE_MISSING_PARAM` (`meta.problem: 'undefined-param-value'`; the parameter's name moved from `details.name` to `meta.name`, also when it is missing), for statements from the ORM client and from the query builder alike. Such a parameter used to be sent as `NULL`, so a prepared insert or update with an optional value used to store `NULL`; pass `null` for that.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.prepare\s*(?:\?\.)?\('
  - id: explicit-pool-binding-is-checked
    summary: |
      `binding: { kind: 'pgPool', pool }` and `binding: { kind: 'pgClient', client }` are refused with `RUNTIME.BINDING_INVALID` when `pool` is not a `pg.Pool` or `client` is not a `pg.Client`, as the `pg` option already was; it used to fail later inside the driver.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - "['\"`]pg(?:Pool|Client)['\"`]"
        - '\bbinding\s*:'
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
  - id: supabase-admin-root-login-role
    summary: |
      `db.asServiceRole().supabase` from `@prisma/orm-extension-supabase/runtime` now runs its queries as the role in the client's connection string, not as `service_role`. On a Supabase project that role is `postgres`, which can read the `auth` tables, so admin reads of `auth.*` work with no grants. Grants to `service_role` on `auth` tables, added only for these reads, are no longer needed.
    detection:
      glob: "**/*.{sql,ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - 'auth\.[^;]*\b[Tt][Oo]\s+service_role'
        - '\.supabase\b'
  - id: dry-run-and-status-take-no-from
    summary: |
      `prisma db migrate --dry-run` and `prisma migration status` no longer take `--from`. Both read the database they are given and start where it is, as `db migrate` itself does. A command that passes `--from` to either fails with `CLI.COMMAND_MOVED`, naming the command to run instead.
    detection:
      glob: "**/*.{json,yml,yaml,sh,ts,mts,cts,js,mjs,md}"
      matches:
        - "(migration status|db migrate)[^\\n;&|`]*--from\\b"
  - id: status-origin-given-unknown-removed
    summary: |
      In `prisma migration status --json`, `spaces[].origin` is never `given` or `unknown`, and `spaces[].state` is always present.
  - id: missing-driver-is-driver-required
    summary: |
      `prisma migration status`, `prisma migration log` and `prisma db migrate --dry-run` refuse a config that sets a connection and no `driver` with `CONFIG.DRIVER_REQUIRED`, as `db migrate` does. They used to give `CONFIG.DB_CONNECTION_REQUIRED` with an empty `missingFlags`.
    detection:
      glob: "**/*.{json,yml,yaml,sh,ts,mts,cts,js,mjs,md}"
      matches:
        - "DB_CONNECTION_REQUIRED[\\s\\S]{0,300}missingFlags|missingFlags[\\s\\S]{0,300}DB_CONNECTION_REQUIRED"
  - id: ref-set-promotion-keeps-both-refs-invariants
    summary: |
      `prisma migration ref set <a> <b>`, when `<b>` names another ref, now writes the invariants of both refs into `<a>`, not only `<a>`'s own. Its `--json` result gains `addedInvariants`. A script that edits a ref's `invariants` (the data changes a deploy to the ref must run, by their `invariantId`) in the JSON should use `prisma migration ref invariant add` and `delete` instead.
    detection:
      glob: "**/*.{sh,yml,yaml,json,ts,mts,js,mjs}"
      matches:
        - "migration ref set|refs/[^\"'\\s]+\\.json"
  - id: no-invariant-path-payload
    summary: |
      `MIGRATION.NO_INVARIANT_PATH` now has the same payload from `prisma db migrate`, `prisma db migrate --dry-run` and `prisma migration status --to <ref>`: `spaceId`, `fromHash`, `targetHash`, `required`, `missing`, `providedBy`, `structuralPath`, and `ref` when a ref was named. `missing` lists only the data changes no path provides; it used to list every data change missing from the path `db migrate` takes. `required` lists only the data changes the database's contract signature does not record; `db migrate` used to list every one the ref requires. `spaceId` is always present; `db migrate` used to leave it out for the application space. The dry run used to give only `spaceId` and `missing`.
    detection:
      glob: "**/*.{json,yml,yaml,sh,ts,mts,cts,js,mjs}"
      matches:
        - "NO_INVARIANT_PATH"
  - id: status-data-changes-pending
    summary: |
      `prisma migration status --to <ref>` marks pending the migrations `db migrate --to <ref>` would run. These include data-only migrations that provide data changes the ref requires and the database's contract signature does not record, even one the ledger records as applied. A database at the ref's contract whose signature lacks such a data change is now `pending`, not `Up to date` (`state: "pending"`, not `"up-to-date"`). The headline counts those migrations (`N pending, providing data changes <names>`), and the `MIGRATION.MISSING_INVARIANTS` diagnostic's next action is `db migrate --to <ref>`.
    detection:
      glob: "**/*.{json,yml,yaml,sh,ts,mts,cts,js,mjs}"
      matches:
        - "MISSING_INVARIANTS|[\"']up-to-date[\"']|migration status[^\\n;&|`]*--to\\b"
  - id: planner-warnings-have-own-codes
    summary: |
      The migration planner's warnings and conflicts are now named by documented codes. A warning of `db init`, `db update` or `migration plan` used to be a `MIGRATION.PLANNER_WARNING` diagnostic with its situation in `meta.kind`; it now has its own code, such as `MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY`, `MIGRATION.REQUIRED_FIELD_NOT_FILLED` or `MIGRATION.DOCUMENTS_NOT_REWRITTEN`, and `meta.kind` is gone. The `kind` of each conflict in `MIGRATION.PLANNING_FAILED`'s `meta.conflicts` changes from a name such as `statementRefused` to a code such as `MIGRATION.STATEMENT_REFUSED`. The codes name the situation, not the object: an operation the policy leaves out is `MIGRATION.POLICY_VIOLATION`, and a change the planner cannot make is `MIGRATION.CHANGE_CANNOT_BE_PLANNED`, whatever it touches. A first `migration plan` with nothing to create now fails with its own code, `MIGRATION.NOTHING_TO_CREATE`, in place of a `nothingToCreate` conflict.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,sh,bash,yml,yaml}"
      matches:
        - 'MIGRATION\.PLANNER_WARNING\b'
        - '\b(?:typeMismatch|nullabilityConflict|indexIncompatible|rlsPolicyIncompatible|foreignKeyConflict|missingButNonAdditive|unsupportedOperation|controlPolicySuppressedCall|tableNameCaseChanged|statementRefused|documentsNotRewritten|requiredFieldNotFilled|fieldFillRefused|fieldRemovalRefused|typeChangeRefused|policy-violation|nothingToCreate)\b'
  - id: init-warnings-have-own-codes
    summary: |
      Each warning and note `prisma orm init` reports now has a code of its own, such as `CLI.INIT_ENV_FILE_KEPT`, `CLI.INIT_PNPM_CATALOG_OVERRIDE` or `CLI.INIT_TSCONFIG_UPDATED`, in place of the shared `CLI.INIT_WARNING` and `CLI.INIT_NOTE`, which are gone. A warning about a situation init also reports as an error carries that error's code: `CLI.INIT_PROBE_FAILED`, `CLI.INIT_PRISMA7_CONFIG_COLLISION` or `CLI.INIT_PRISMA7_CONFIG_UNREADABLE`. Code that picks init's warnings or notes out of the `diagnostics` of its `--json` envelope by the shared codes must pick them by severity, or by the new codes it cares about.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,sh,bash,yml,yaml}"
      matches:
        - 'CLI\.INIT_(?:WARNING|NOTE)\b'
  - id: ledger-read-failed-code
    summary: |
      A read of the ledger of applied migrations (`prisma.ledger` on PostgreSQL, `prisma_ledger` elsewhere) that fails with an error of the database or its driver, such as a refused grant or a failed query, now fails with its own code, `CONTRACT.LEDGER_READ_FAILED`, and the summary "Could not read the ledger of applied migrations". It failed with `CONTRACT.SIGNATURE_READ_FAILED` before. Three kinds of error pass through unchanged and keep their code: a Prisma error with a code of its own, such as `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`; a driver error whose code begins `DRIVER.`; and an internal error Prisma raises when its own code is wrong (`InvariantError`). Any other failure, including an ordinary `TypeError` or a plain driver error with a code such as `ECONNRESET`, gets the new code. Its `meta.spaceId` is left out for a read of every space's ledger, where it was `"*"`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,sh,bash,yml,yaml}"
      matches:
        - 'CONTRACT\.SIGNATURE_READ_FAILED'
  - id: control-api-migrate-signature
    summary: |
      The control API's `migrate` result (`MigrateSuccess`, from `@prisma/orm-toolchain/cli/control-api`) names the application space's signature after the run `signature: { storageHash }`, as its own `perSpace[].signature` and the `--json` result of `db migrate` do. It was `signatureHash`. Code that reads it must read `signature.storageHash`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"
      matches:
        - '\bsignatureHash\b'
  - id: error-links-name-the-entry
    summary: |
      An error's `docsUrl` that Prisma ORM's own code sets now names the error's entry on the error reference page directly, as `https://www.prisma.io/docs/orm/reference/error-reference#<CODE>`. It was `https://www.prisma.io/docs/orm/reference/error-reference/<CODE>`, which the docs site redirects to the same entry. `docsUrlFor(code)` from `@prisma/orm-framework/utils/structured-error` returns the new form. A link the CLI adds to a diagnostic that carries none keeps the old form. Code or tests that compare a `docsUrl` with the old form must accept the new one.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,snap,sh,bash,yml,yaml}"
      matches:
        - 'docs/orm/reference/error-reference/[A-Z]'
  - id: ci-notice-wording
    summary: |
      The one-line notice `MIGRATION.REF_NOT_ADVANCED_IN_CI` now ends `Silence this notice with --no-advance-ref.`; it said `Silence this warning`. Its code and severity (`info`) are unchanged. A script that matches the old text matches the code instead.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap,sh,bash,yml,yaml}"
      matches:
        - 'Silence this warning with --no-advance-ref'
  - id: contract-infer-lists-capabilities
    summary: |
      `prisma contract infer` on PostgreSQL now writes a `capabilities` block into the schema it infers, as `prisma orm init` does: the list for the database's own version and the driver's list, such as `+postgres17` and `+postgresDriver`. The next `prisma contract emit` accepts it. When `prisma.config.ts` lists `requiredCapabilities` beside the contract path, infer writes no block, as before. No action is needed.
---

# 8.0.0-rc.29 → 8.0.0-rc.30 — User upgrade instructions

# Order of the steps

First find out how the project changes its databases, because the deploy differs. **It keeps migrations** if `migrations/app/` holds migration directories. **It has no migrations** if that folder holds only `refs/`, or does not exist, as in a project fresh from `prisma orm init`; it changes each database with `prisma db update`. **Another tool migrates it** if, for example, the project still runs Prisma 7's migrations; Prisma 8 only signs the database.

Every project does the steps marked "all". Skip any other step whose condition the project does not meet, and any entry whose `detection` finds nothing.

1. **Before you upgrade, with the release you are on now** (all): bring every database to `8.0.0-rc.29`, with no pending migration ("Before you upgrade").
2. **Bump and install** (all): fix the `@prisma/cli-engine` pins (`engine-pin-moves-to-0-12-5`) and, with Yarn, `@prisma/management-api-sdk` (`yarn-management-api-sdk-range`), move every `@prisma/orm-*` package, `prisma` and every extension together, and install once.
3. **Stored files**, only if a file lacks its format version (`format-version-0-refused`). Do this before any other `prisma` command.
4. **Change the contract source**, without emitting yet: "The contract source". All the changes there go into one emit.
5. **Emit once** (all), then, if the project keeps migrations, **plan at most one migration**: "Emit and plan". Plan before you run `prisma db update` or `prisma db sign` on any database: both can move the `db` ref the plan starts from.
6. **Application code**, then type-check and test: with PostGIS, "PostGIS operations" first; if a schema has `@@base`, "Polymorphic models in the SQL ORM client" before the rest, because nothing reports one of its changes; then "ORM client, SQL", "Conditions and operation results in the SQL ORM client", "ORM client, MongoDB", "SQL query builder", "Clients, runtimes and middleware".
7. **Scripts, CI and code that reads command output**: "Command output and errors".
8. **Deploy**: "Deploy and sign every database". A project that keeps migrations runs `prisma db migrate` and then signs each database once; one with no migrations runs `prisma db update` instead, which signs the application; where another tool migrates, only the sign is needed. The other sections do not repeat it.

Which databases need what:

| Project | Migration | `db sign` after the deploy |
| --- | --- | --- |
| PostgreSQL | Only if the project keeps migrations and the storage hash changes, as "Emit and plan" says | Yes, if the project keeps migrations or another tool migrates the database (`prisma db update` signs the application by itself), unless the emit changed no `profileHash` and no extension has a contract of its own |
| MySQL, MariaDB | As above | As above |
| SQLite | As above | As for PostgreSQL, but only if you changed the capability list |
| MongoDB | None | No |

# Before you upgrade

Do both with `8.0.0-rc.29` installed:

- **Deploy `8.0.0-rc.29` to every database,** as its guide's "Deploy and sign every database" says, if that is not done. A database that skipped it can hold hashes that no migration on disk names any more, and `db migrate` then refuses it with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`.
- **Apply every pending migration,** the application's and every extension's. This matters most for a project that uses `@prisma/orm-extension-pgvector`, `@prisma/orm-extension-postgis` or `@prisma/orm-postgres-contrib/citext`: this release removes those packages' own migrations.

If you cannot reach a database, ask the user to confirm both for it.

If the project uses an extension package that is not published with Prisma ORM, check that it has a version for this release. None works yet for ParadeDB (`@prisma/orm-extension-paradedb`): see `declare-extension-for-pack`. Without one, stop here, change nothing, and tell the user.

# Install

Besides `package.json`, change every command that names a `prisma` or `@prisma/orm-*` version, such as `prisma@8.0.0-rc.45` in a CI workflow, a deploy script, a Dockerfile or a README, to the version you install. A command left at the old version runs the old toolchain, which does not match the project's packages.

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

Projects assembled by the `prisma` CLI resolve the engine automatically.

## `yarn-management-api-sdk-range`

This applies to Yarn. If your `package.json` lists `@prisma/management-api-sdk` at an exact version, such as `"1.119.0"`, change it to the range that the `prisma` version you are moving to lists in its `dependencies`, such as `"^1.126.0"`, and run `yarn install`. Take the range from that `prisma` version, not from this example. Otherwise Yarn installs `@prisma/orm-toolchain` twice, and every ORM command stops with `CLI.SECOND_PACKAGE_COPY`.

# Stored files

## `format-version-0-refused`

Find out with `detection` whether any file lacks its version. `8.0.0-rc.26` added `formatVersion` to every file Prisma stores, and its upgrade guide shipped a script that adds it to existing files. The release candidates up to `8.0.0-rc.29` still read files without it, so a project could skip that script. This release does not: a command that reads such a file stops and names it, with `MIGRATION.FORMAT_VERSION_MISSING` for a `migration.json` or a ref file, and with `CONTRACT.FORMAT_VERSION_MISSING` for a `contract.json` or a snapshot under `migrations/snapshots/` that still has `"schemaVersion": "1"`.

If it finds a file, run that guide's script once for each Prisma project folder, giving it the folder in place of `.`, the working directory. `<skill>` is the folder of the `prisma-8` skill you read this guide from:

```sh
node <skill>/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/stored-files-format-version/stored-files-format-version.ts .
```

It puts `"formatVersion": 1` in each file that lacks it, in place of `"schemaVersion": "1"` in a contract. From a ref file it also removes any field a ref does not have, and lists each one. No hash changes. A contract that has never had that guide's `contract-hash-inputs` step also needs it: follow that guide for what to do before and after it. Running the script on files that already have the version changes nothing.

# The contract source

Make every change this section calls for, then emit once in "Emit and plan".

## Capability lists

A contract requires capabilities by naming lists: the database version's, such as `+postgres17`, and the driver's, such as `+postgresDriver`. They stand in the schema's `capabilities` block, in `requiredCapabilities` of `defineContract` or `prisma7Schema(...)`, or in the config's `contract: { path, requiredCapabilities }` entry. This release adds keys to the version lists, and more features check for a key.

## `postgres-schema-lists-capabilities`

This and the next three entries are for PostgreSQL. A PostgreSQL contract that lists no capabilities got the list of the newest version and the driver's by default. That default is gone: until the source has a list, `prisma contract emit` refuses it, so do this first. The list you add is the one the contract already required, so on its own it changes no hash. A project whose schema has a `capabilities` block, or whose `prisma.config.ts` has a `requiredCapabilities` list beside the contract path, needs nothing. Only the source is checked: leave each stored `contract.json` and the snapshots of past migrations alone.

`detection` finds each PostgreSQL config whose contract entry is a Prisma schema with no list beside it: `contract: './prisma/contract.prisma'`, or `contract: { path: './prisma/contract.prisma' }`. It also finds each PostgreSQL config whose contract entry is a name or a call, such as `contract: schema`, `{ contract }` or `contract: prisma7Schema(...)`, because the pattern cannot see what that gives. Look it up. If it is a path to a Prisma schema, or a choice between several, open each schema it can name. If it is a TypeScript contract, a `prisma7Schema(...)` call or a source the config builds itself, this entry does not apply, and the next three cover it. `prisma contract emit` also refuses a schema that needs the block, and shows the block to add. Open the schema it names. When the path is a glob, open every `.prisma` file it matches. A path that names a folder is refused: change it to a glob such as `./prisma/*.prisma` first. If one of the files has a top-level `capabilities` block, leave the project as it is. Otherwise add this block to one file, after its `// use prisma-8` line:

```prisma
capabilities {
  +postgres18
  +postgresDriver
}
```

Without the block, emit fails with `CONTRACT.SOURCE_LOAD_FAILED` and this finding, at the start of the first schema file:

```text
State the capabilities your contract requires in a capabilities block in your schema. The schema has none, and the config lists none. Add this to your schema:

capabilities {
  +postgres18
  +postgresDriver
}
```

`+postgres15`, `+postgres16` and `+postgres17` hold the same keys in this release, so you can name the version you run instead.

## `postgres-define-contract-lists-capabilities`

In each `defineContract` call from `@prisma/orm-postgres/contract-builder` that has no `requiredCapabilities`, add the list to its first argument. Before:

```ts
import { defineContract } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract({ extensions: { pgvector } }, ({ field, model }) => ({
  // ...
}));
```

After:

```ts
import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver], extensions: { pgvector } },
  ({ field, model }) => ({
    // ...
  }),
);
```

`detection` finds every file that calls the PostgreSQL `defineContract`, including one where a call already has the list: check each call. Type-checking the project also reports each call without it. At run time, a call without the list throws `CONTRACT.ARGUMENT_INVALID`:

```text
State the capabilities your contract requires in requiredCapabilities in defineContract. The list is missing. Write this in defineContract, with its import:

requiredCapabilities: [...postgres18, ...postgresDriver]

import { postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';
```

## `prisma7-schema-lists-capabilities`

Give each `prisma7Schema` call the list as its second argument, and import the lists beside `prisma7Schema`. Before:

```ts
import { defineConfig as ormConfig, prisma7Schema } from '@prisma/orm-postgres/config';
import { definePrismaConfig } from 'prisma/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prisma7Schema('prisma/schema.prisma'),
  }),
});
```

After:

```ts
import {
  defineConfig as ormConfig,
  postgres18,
  postgresDriver,
  prisma7Schema,
} from '@prisma/orm-postgres/config';
import { definePrismaConfig } from 'prisma/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prisma7Schema('prisma/schema.prisma', {
      requiredCapabilities: [...postgres18, ...postgresDriver],
    }),
  }),
});
```

`detection` finds every file that calls `prisma7Schema`, including a call that already has the list: check each one. A call with an empty second argument, `prisma7Schema(path, {})`, or whose path is itself a call, such as `prisma7Schema(join(root, 'schema.prisma'))`, needs the same list. Type-check the project, which reports each call without the list.

## `postgres-built-source-lists-capabilities`

`detection` finds every such config that calls or imports one of the two providers, so a call through a renamed or namespace import is found too. It also finds one that already passes `requiredCapabilities` or `capabilityMixins`: read each call's options, and its schema, to see whether it already lists its capabilities. This applies only to a config that builds its contract source itself with `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider`, or `prisma7Contract` from `@prisma/orm-family-sql/contract-prisma7/provider`, and passes it to the `defineConfig` of `@prisma/orm-postgres/config`.

- For `prismaContract`, add `capabilityMixins` to its options, imported from `@prisma/orm-postgres/config`, so the schema's `capabilities` block can include `+postgres18` and `+postgresDriver`. If the schema has no block, add the block from `postgres-schema-lists-capabilities` to it, or add `requiredCapabilities: [...postgres18, ...postgresDriver]` to the options instead, not both.
- For `prisma7Contract`, add `requiredCapabilities: [...postgres18, ...postgresDriver]` to its options, imported from `@prisma/orm-postgres/config`. Or replace the source with `prisma7Schema(path, { requiredCapabilities: [...postgres18, ...postgresDriver] })`.

Before:

```ts
import { prismaContract } from '@prisma/orm-family-sql/contract-psl/provider';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

    contract: prismaContract('./prisma/contract.prisma', {
      target: postgresPack,
      createNamespace: postgresCreateNamespace,
      defaultControlPolicy: 'external',
    }),
```

After:

```ts
import { prismaContract } from '@prisma/orm-family-sql/contract-psl/provider';
import { capabilityMixins, defineConfig as ormConfig } from '@prisma/orm-postgres/config';

    contract: prismaContract('./prisma/contract.prisma', {
      target: postgresPack,
      createNamespace: postgresCreateNamespace,
      capabilityMixins,
      defaultControlPolicy: 'external',
    }),
```

A source left with neither a block nor a list is refused with `CONTRACT.ARGUMENT_INVALID`, which names both places to write the list; `built-source-lists-capabilities` covers the same refusal on MySQL, MariaDB and SQLite. Do not pass `requiredCapabilities: []` to get past it: the contract then requires nothing, so `transaction()` and the other features that need a capability are refused.

## `built-source-lists-capabilities`

This entry is for MySQL, MariaDB and SQLite, where such a source used to emit a contract that requires no capabilities. On PostgreSQL, do `postgres-built-source-lists-capabilities` instead. It applies only to a config that calls `prismaContract` itself; a config that gives `defineConfig` a schema path is not affected.

`detection` finds each file that calls `prismaContract`, even one that also names `requiredCapabilities`; check each call's options. `detection` also finds each file that imports the provider, so a call through a renamed or namespace import is found too. Open the schema the call names; when the path is a glob, open every file it matches. If one of them has a top-level `capabilities` block, leave it as it is, but if the block includes a list by name, such as `+postgres18`, make sure the options have `capabilityMixins` from the database package's `/config`. Otherwise do one of these, not both, with the lists of the project's database:

| Database | Import from | Lists |
| --- | --- | --- |
| MySQL | `@prisma/orm-mysql/config` | `mysql8_4`, `mysqlDriver` |
| MariaDB | `@prisma/orm-mariadb/config` | `mariadb10_11`, `mariadbDriver` |
| SQLite | `@prisma/orm-sqlite/config` | `sqlite3_39` (`sqlite3_38` for a SQLite library older than 3.39), `sqliteDriver` |

- **In the schema.** Add a `capabilities` block after the `// use prisma-8` line, and pass `capabilityMixins`, imported from the same `/config`, in the options of `prismaContract`:

  ```prisma
  capabilities {
    +mysql8_4
    +mysqlDriver
  }
  ```

- **In the config.** Pass the list in the options of `prismaContract`: `requiredCapabilities: [...mysql8_4, ...mysqlDriver]`.

The refusal names both places. To include the lists by name in the block, as `+mysql8_4`, the source also needs `capabilityMixins` from the same `/config`. Without it, the inclusion fails with `Cannot find mixin "mysql8_4"`, and the `PSL_CAPABILITIES_UNKNOWN` error beside it says to pass `capabilityMixins`.

If the emitted `contract.json` listed no capabilities before, it lists them after the emit and has a new `profileHash`, which "Deploy and sign every database" covers. Do not pass `requiredCapabilities: []` to get past the refusal: it is accepted, but the contract then requires nothing, and `transaction()` and the other features that need a capability are refused.

## `built-prisma7-source-lists-capabilities`

PostgreSQL only. `detection` finds each file that calls `prisma7Contract` or imports its provider. Do what `postgres-built-source-lists-capabilities` says for `prisma7Contract`. Then type-check the project, which reports each call without the list, also in a file where another call has it.

## `capability-lists-gain-outer-joins` and `postgres-lists-gain-index-nulls-order`

| List | New keys |
| --- | --- |
| `postgres15` to `postgres18` | `db.fullJoin`, `db.rightJoin`, `db.indexNullsOrder` |
| `mysql8_4`, `mariadb10_11` | `db.rightJoin` |

You change nothing in the source for this. A contract built from one of these lists, also with keys filtered out of it, gets the keys and a new `profileHash` from the next `prisma contract emit`. Its `storageHash` stays the same, so it needs no migration, only the signing that "Deploy and sign every database" describes. An installed extension with a contract of its own, such as Supabase, changes in the same way, so a project that uses one signs too, whatever its own list.

A contract whose keys are written out one by one does not change. Add one of the keys to it only when an entry below asks for it.

`detection` also matches the snapshots under `migrations/snapshots/`. They are the history of past migrations: leave them as they are, apart from what `prisma contract emit` rewrites itself.

## `transaction-needs-driver-capabilities`

In every file matched by `detection`, check each capability list of a MySQL, MariaDB or SQLite contract on its own; a file can hold several lists, or import the driver's list for another one. Leave a list that already includes the driver's list or `conn.interactiveTransactions`. To every other list, add the driver's list beside the database's list:

- In a Prisma schema's `capabilities` block, add `+mysqlDriver` after `+mysql8_4`, `+mariadbDriver` after `+mariadb10_11`, or `+sqliteDriver` after `+sqlite3_38` or `+sqlite3_39`.
- In `requiredCapabilities`, in `defineContract` or in the config's `contract: { path, requiredCapabilities }` entry, add `...mysqlDriver`, `...mariadbDriver` or `...sqliteDriver`, and add that name to the file's import from the same module as the database's list (`@prisma/orm-mysql/contract-builder` or `@prisma/orm-mysql/config`, and the same for MariaDB and SQLite).

Writes through a filter and `upsert()` on a variant need the same key (`creates-honor-where`, `variant-upsert-refuses-other-variant-row`).

A list that writes its keys out without a version list, such as a `capabilities` block of `db.` keys alone, is not matched by `detection`. If it lacks `conn.interactiveTransactions`, the type-check in `transaction-needs-a-contract-type-that-requires-it` and the run-time refusal report it; add the key or the driver's list there too.

Code that never calls `transaction()` is not affected; the driver's list is still what `prisma orm init` writes.

## `transaction-needs-a-contract-type-that-requires-it`

After the emit, type-check the project, including its tests, and fix every error whose message names `` `transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions` ``. The files `detection` matches are only a hint: the contract's type is often written in one file, such as a helper that builds the client, and `transaction()` called in another, so follow each error to where the contract is typed:

- If the contract comes from an emitted `contract.json`, give `contractFromJson` the emitted type: `contractFromJson<Contract>(contractJson)`, with `import type { Contract } from './contract.d.js'`, as `prisma orm init` writes it (the path of the emitted `contract.d.ts`). Its list names `conn.interactiveTransactions` once the source lists the driver's capabilities (see `transaction-needs-driver-capabilities`).
- If the contract is built by hand or by a helper, and its `requiredCapabilities` includes `'conn.interactiveTransactions'`, intersect its type with one that names the keys it requires:

  ```ts
  import type { SqlStorage } from '@prisma/orm-family-sql/contract/types';
  import type { Contract } from '@prisma/orm-sqlite/contract-builder';
  import type { InteractiveTransactionsCapability } from '@prisma/orm-sqlite/runtime';

  type TransactionalContract = Contract<SqlStorage> & {
    readonly requiredCapabilities: readonly (InteractiveTransactionsCapability | 'db.returning')[];
  };
  ```

  List in the union every key the contract requires, as in `'db.returning'` here: a list typed with `conn.interactiveTransactions` alone would refuse the contract's other keys.

  `InteractiveTransactionsCapability` is exported from `@prisma/orm-postgres/runtime`, `@prisma/orm-mysql/runtime`, `@prisma/orm-mariadb/runtime` and `@prisma/orm-sqlite/runtime`; use the one for the database the client is for, and import `Contract` from that database's `/contract-builder` entry. Type the contract value as `TransactionalContract`, or pass it as the type argument where the contract is read, such as `contractFromJson<TransactionalContract>(json)`.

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

## PostgreSQL extensions

## `declare-extension-for-pack`

The pgvector, PostGIS and citext packages bring their types, codecs and query operations. They no longer declare the PostgreSQL extension, and they no longer write a folder under `migrations/`. Your contract declares the extension.

**Find out where the extension is** in every existing database: `SELECT e.extname, n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace;`. If you cannot reach one, ask the user. Then add the declaration for each of these packages that your `prisma.config.ts` composes. The table shows pgvector; write `postgis` for `@prisma/orm-extension-postgis` and `citext` for `@prisma/orm-postgres-contrib/citext`:

| Where it is | Declaration in the Prisma schema | In a TypeScript contract's `entities` | In a migration |
| --- | --- | --- | --- |
| `public` in every database | `extension vector {}` | `extension('vector')` | `this.createExtension({ schema: 'public', extension: 'vector' })` |
| One other schema in every database, such as `extensions` on Supabase | `namespace extensions { extension vector {} }` | `extension('vector', { namespace: 'extensions' })` | `this.createSchema({ schema: 'extensions' })`, then `this.createExtension({ schema: 'extensions', extension: 'vector' })` |
| A different schema in different databases, such as `public` locally and `extensions` on Supabase | `namespace unbound { extension vector {} }` | `extension('vector', { namespace: unbound })` | `this.createExtension({ extension: 'vector' })` |
| `prisma` in any database | `extension vector {}`, and move it to `public` there (`extension-in-prisma-schema`) | As in the first row | As in the first row |

`extension` and `unbound` come from `@prisma/orm-postgres/contract-builder`.

- **`public` is the one to prefer for these three extensions.** It works on every new database, whatever the role.
- **`namespace unbound`** accepts the extension in any schema on the connection's search path, as the packages did until now. On a new database, PostgreSQL creates it in the first schema on that path. If the database role is named `prisma`, that is Prisma's own schema `prisma`, which Prisma refuses, and the command rolls back. So don't use it with such a role.
- **A named schema** such as `extensions` must be on the search path of every connection that runs migrations or queries, as Supabase's `extensions` is. Otherwise a migration that creates a column of the type fails with `type "vector" does not exist`.
- **PostgreSQL cannot move PostGIS.** Declare it in the schema where it already is, or in `namespace unbound`, unless that schema is `prisma`.

**Any other extension package** that still declares a PostgreSQL extension stops `prisma contract emit` with `CONTRACT.PACK_CONTRIBUTION_INVALID`, which names the package and the extension. Move to a version of it made for this release, and add the declaration its README gives. Until there is one, the project stays on `8.0.0-rc.29`: tell the user, and stop the upgrade.

**ParadeDB.** `@prisma/orm-extension-paradedb` 8.0.0-rc.29 is refused in this way. The package to move to is ParadeDB's own, [`@paradedb/prisma-paradedb`](https://github.com/paradedb/prisma-paradedb), but its version 0.6.0 also requires exactly `8.0.0-rc.29`. So the project stays on `8.0.0-rc.29` until a version of that package names this release in its `peerDependencies`. Once there is one, make the whole move in this upgrade:

1. Replace the package and its imports.
2. Change each index's type from `"bm25"` to `"paradedb"`, with `expression: indexing.indexExpression(...)`, as the package's README shows.
3. Declare the extension as `namespace unbound { extension pg_search {} }`, not as a plain `extension pg_search {}`: `pg_search` installs only into the schema `paradedb`, which must be on the connection's search path. In the migration step below, the call is `this.createExtension({ extension: 'pg_search' })`.
4. Type-check, and review the search queries: the arguments of the search functions were not compared.

The migration drops the old index before it builds the new one, so search has no index meanwhile. Tell the user. This was tried on one table with one index.

The declaration changes the storage hash. So in "Emit and plan", in this order:

1. **Emit.** `prisma contract emit` removes the package's old folder, `migrations/pgvector/`, `migrations/postgis/` or `migrations/citext/`. Commit the deletion. Keep `migrations/snapshots/`: the package's old contract there is how Prisma recognises the package's old signature row in a database as one it may remove.
2. **If the project already has migrations, add the extension to the first one that creates a column of its type,** so that a new database has the extension before the column. In that migration's `migration.ts`, put the call from the table's last column before the operation that uses the type, then run `node <migration directory>/migration.ts` and commit the `ops.json` and `migration.json` it writes:

   ```ts
   override get operations() {
     return [
       this.createExtension({ schema: 'public', extension: 'vector' }),
       // the operations that were here before
     ];
   }
   ```

   Keep `schema: 'public'` for an extension declared in `public`: without it, PostgreSQL picks the schema, and for a role named `prisma` it picks `prisma`, so `db migrate` stops with `MIGRATION.SCHEMA_VERIFY_FAILED`. For another named schema, leave out `this.createSchema(...)` only if the migration already creates that schema earlier: PostgreSQL does not create it for an extension.

   Without this step, a new database, such as one for CI, a preview or a new developer, stops with `type "vector" does not exist`: the package's own migration used to create the extension first. A database that already ran the migration does not run it again; `prisma migration status` just stops marking it as applied there. If the old `migration.ts` no longer runs, leave it as it is, tell the user, and create the extension by hand on each new database before its first `db migrate`.
3. **If the project keeps migrations, plan** the upgrade's migration, which declares the extension. On a database that already has it, the operation is skipped, and applying the migration removes the package's old signature row.

If `db migrate` rolls back because the extension is in another schema than the declaration says, follow `extension-in-prisma-schema` with that schema.

## `extension-in-prisma-schema`

On a database whose connecting role is named `prisma`, an extension created with no schema named lands in Prisma's own schema `prisma`. Prisma now refuses that: `db verify`, `db sign` and `db migrate` fail with `extension "vector" is installed in schema "prisma", which is reserved for Prisma's own tables`, and `db migrate` rolls back.

1. Declare the extension outside `namespace unbound`, for example `extension vector {}` for schema `public`. Prisma never moves an extension declared in `namespace unbound`.
2. Emit with the other changes.
3. Move the extension, if PostgreSQL can relocate it, as it can `vector` and `citext`. How depends on the project:
   - **It has no migrations:** the deploy's `prisma db update` reads the database and moves the extension with `ALTER EXTENSION "vector" SET SCHEMA "public"`.
   - **It keeps migrations:** do not run `prisma db update`. Add `this.setExtensionSchema({ extension: 'vector', schema: 'public' })` at the end of `operations` in the one migration you plan in "Emit and plan", run that `migration.ts` with `node`, and deploy it with `prisma db migrate`. The same migration also runs on databases where the extension is already in `public`, and on new ones.

**The move needs rights that a deploy role often lacks.** The role must be a superuser, or own the extension and every object in it and be allowed to create objects in the target schema. Having created the extension is not enough for one such as `citext`, whose types belong to a superuser. Without these rights the deploy's command stops with `MIGRATION.EXECUTION_FAILED` and a message such as `must be owner of extension vector` or `must be owner of type citext`, and changes nothing. In that case:

- Have a superuser run `ALTER EXTENSION vector SET SCHEMA public;` on that database, then run the same command again. Leave the migration as it is: where the extension is already in `public`, the step passes.
- If nobody can, and the extension is not in the schema `prisma`, declare it in the schema where it is, as the table in `declare-extension-for-pack` shows, and nothing has to move. In a project that keeps migrations, the role then needs `CREATE` on the database, because the migration also creates that schema if it is missing. If you already planned this upgrade's migration, delete it, emit, and plan again without `setExtensionSchema`: the planned one leads to the old declaration. Do that only if the migration has not run on any database. If it has, stop and tell the user.
- If nobody can, and it is in the schema `prisma`, stop the upgrade: the project stays on `8.0.0-rc.29`. Tell the user.

To move an extension to a schema other than `public`, first put that schema on the search path of every connection that runs migrations or queries, for example with `ALTER DATABASE <db> SET search_path = public, extensions`, which new connections take. Without it, `db migrate`, `db verify` and `db sign` succeed, and the application's queries then fail with `type "vector" does not exist`.

**PostGIS.** PostgreSQL cannot move it, so do not plan a move, even where the error suggests one. PostGIS in the schema `prisma` has to be installed again, and such a database cannot upgrade without it. This deletes and restores data: ask the user, back up the database, and stop the application first. Do it before that database's `prisma db migrate` or `prisma db update` of this upgrade. Then, in this order:

1. Dump the tables that have PostGIS columns, for example with `pg_dump --table`.
2. `DROP EXTENSION postgis CASCADE;`, which also drops every column of its types.
3. Drop those tables.
4. `CREATE EXTENSION postgis WITH SCHEMA public;`
5. In the dump, change the type's old schema to the new one: `prisma.geometry(Geometry,4326)` becomes `public.geometry(Geometry,4326)`.
6. Restore the dump.

This was tried on a table with no foreign keys. If other tables refer to one of these, tell the user: their foreign keys have to be dropped before step 3 and created again after step 6.

## `prisma7-listed-extension-unbound`

The contract now declares each listed extension, so its storage hash changes at the emit. Then sign each database, or plan and migrate, as you do after every Prisma 7 migration.

- A listed extension with no `schema:` is in the unbound namespace: it passes in any schema on the connection's search path, such as Supabase's `extensions`. On a new database whose connecting role is named `prisma`, it would land in Prisma's schema and roll back; give it a `schema:`, such as `extensions = [pg_trgm(schema: "public")]`.
- `extensions = [vector]`, `[postgis]` or `[citext]` no longer needs the package in `prisma.config.ts`. Keep the package for columns of its type, such as `@db.Citext`.

## Names and defaults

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

## `removed-renamed-type-names` and `removed-renamed-type-helpers`

The names renamed during the release candidates, which since then warned with `PSL_DEPRECATED_SCALAR_NAME`, are removed. Each replacement gives the same codec, so rewriting a name does not change the contract.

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

Run the script from the project's root:

```sh
node <path to this guide>/scripts/removed-renamed-type-names/rename-removed-type-names.ts
```

What it rewrites:

- It finds each `prisma.config.*` and reads which target it imports. It rewrites the schemas that config reads, as a path or a contract entry's `path`, and the TypeScript and JavaScript contracts that import a target's `contract-builder` entry.
- It rewrites the `.prisma` copies of the schema in the `migrations` folder beside the config, so they match the schema. No `prisma` command reads those copies, and they are not part of a migration's hash, so rewriting them changes no migration and fails no check.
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

The detection cannot tell which target a file is for, so it also matches SQLite's `Real`; the script leaves that name as it is. Update comments and documentation that name an old type the same way. The emitted contract is the same as before.

Last step, once every other contract source change is made: run `prisma contract emit` and the project's TypeScript check, and rewrite by hand, by the table, each old name they report: a schema's with `PSL_UNRESOLVED_REFERENCE`, a TypeScript contract's as a missing property of `type`. The script rewrites a call or name only where it can tell what it names, and leaves any other, with one exception: in a contract whose helpers are changed inside another function they are passed to, it cannot tell, so review that contract's rewritten calls. These checks only see the contracts a config reads and the code the TypeScript check covers: review by hand each file the script reported, and any PSL written inside a string.

## `postgres-adapter-capabilities-removed`

Delete each import of `postgresAdapterCapabilities` and each use of it. It was always empty, so code that spread it or checked it for a key keeps its behavior without it.

## `remove-default-sql`

Rewrite every `.defaultSql('<expression>')` call by its expression:

| Call | Replacement | Import |
| --- | --- | --- |
| `.defaultSql('now()')` | `.default(now())` | `now` |
| `.defaultSql('autoincrement()')` | `.default(autoincrement())` | `autoincrement` |
| `.defaultSql('<anything else>')` | `` .default(sql`<anything else>`) `` | `sql` |

The first two rows are required, also when the expression has spaces around it: `.default()` refuses `` sql`now()` `` and `` sql`autoincrement()` `` with `CONTRACT.DEFAULT_INVALID`. `.default()` also refuses an expression holding `;`, `--`, `/*`, `$$` or the word `SELECT` (`CONTRACT.DEFAULT_INVALID`, reason `unsafe-sql`), which `.defaultSql()` stored without checking. Prisma's migrations never applied a default holding one of those either. The `sql` tag also refuses a NUL character, or text still over 65536 bytes once normalized (`CONTRACT.SQL_EXPRESSION_INVALID`); migrations had no such size limit, so create a default that long outside the contract. When a refused expression is only a quoted string constant, such as `'a;b'`, write a literal default instead. On a text column, write the string the SQL literal stands for: the text between the quotes, read by the database's own rules (each doubled quote `''` is one quote; in MySQL and MariaDB a backslash escape such as `\n` is the character it names), so `'a;b'` becomes `.default('a;b')` and `'it''s;'` becomes `.default("it's;")`. On a JSON column, write the JSON value itself, so `'{"note":"a;b"}'` becomes `.default({ note: 'a;b' })`: the string would compile too, but would store a JSON string. On any other column, write a value the field's type accepts. Create any other refused default outside the contract.

Import `sql`, `now` and `autoincrement` from the contract builder entry the file already imports from (the one that gives `defineContract`, or `field` and `model`), such as `@prisma/orm-postgres/contract-builder` or `@prisma/orm-sqlite/contract-builder`. In the `defineContract(..., ({ field, model }) => ...)` form, `field` and `model` come from the callback, but these three must still be imported.

When the argument is not a string literal, for example a helper that takes `expression: string` and calls `.defaultSql(expression)`, change the helper to take what `.default()` takes, typed `SqlExpression | ColumnDefault` (both types come from the same `contract-builder` entry, with `import type`), and pass it to `.default()`; then rewrite each caller's string with the table above, so a caller passing `'now()'` passes `now()`. A caller whose string becomes a literal default passes `{ kind: 'literal', value: 'a;b' }`, with `value` chosen by the column's type as above.

Copy the expression's value, not its source string: first undo the string's own escaping, so `.defaultSql('it\'s')` gives `it's`. Then, inside the `sql` tag and in this order, write each backslash as `\\` (first, so the backslashes the next steps add are not doubled), each backtick as `` \` ``, and each `${` as `\${`. The tag reads `\\` as one backslash, so `E'a\\b'` is written `` sql`E'a\\\\b'` ``.

A `sql` value stores its canonical text, while `.defaultSql()` stored the string as written, so `contract.json` changes when you replaced a quoted constant with a literal default, when `now()` or `autoincrement()` had spaces around it, and otherwise only when the expression has leading whitespace shared by every non-blank line (including a one-line expression that starts with a space), blank lines or a line break at its start or end, a line holding only whitespace, or a CR or CRLF line break. If it changes, its storage hash changes, and "Emit and plan" says what to do. Defaults are compared with whitespace outside quotes ignored, so the database's default changes only when the removed whitespace was inside a quoted string.

## `required-check-name-reserved`

For every file matched by `detection`, find an `@@check` or `check()` whose `name:` is `<table>_<column>_required` for a column of that model's table. Give it another name that does not end in `_required`, such as `<table>_<column>_present`. The rename changes the check's name, so the next `db update` or `migration plan` renames or replaces it in the database.

## Polymorphic models

These two entries apply only to a schema with `@@base`, or to a TypeScript contract that tried to declare a polymorphic model.

## `polymorphic-shapes-refused-at-emit`

Run `prisma contract emit` once every other contract source change is made. For each diagnostic it reports, change the schema as follows; the diagnostic points at the field or attribute.

- **`PSL_VARIANT_FIELD_DIFFERS_FROM_BASE`.** A variant model (one with `@@base`) declares a field its base model already has, with another type, optionality, list shape, `@map` or default, or a relation field its base has. Remove the field from the variant; it inherits the base's. If the variant needs a different value, give its field another name. For a variant with `@@map`, removing the field means its table no longer has a column for it; see below.
- **`PSL_VARIANT_CONSTRAINT_ON_INHERITED_FIELD`.** A variant with `@@map` restates a field exactly, so it inherits it and its table has no column for it, but its `@id`, `@unique`, `@@unique`, `@@index` or a relation uses that field. Declare the constraint, index or relation on the base model, or use a field of the variant's own. Then remove the restated field, as below. The base's key is an exception for constraints and indexes: the variant's table holds it, so they may use it, as in `@@index([priority, id])`. A relation of the variant may not. The same code is reported at a relation of another model that references a field a variant restates exactly, with or without `@@map`, such as `bug Bug @relation(fields: [bugId], references: [id])` where `Bug` restates `id`. Point that relation at the base model's field instead, here `Task.id`.
- **`PSL_DUPLICATE_STORED_NAME`.** A field of a variant without `@@map` is stored, through `@map`, in the column of a base field. Give the variant's field its own column with `@map`, or remove it and use the base field. A new column starts empty, and the next plan asks nothing about it: the values stay in the base field's column. To have them in the new column too, copy them in the variant's rows in the same migration, in a data transform after the step that adds the column. Or a field of a variant with `@@map` is stored in the column of the base's key under another name, as in `key Int @id @map("id")` where the base has `id Int @id`. Remove the field, and in your code use the base's key field, which the variant inherits: `id` instead of `key`. The variant's table keeps the column. Its earlier contract had no foreign key to the base's table, and no primary key if the field had no `@id`, so the next `migration plan` or `db update` adds them. The database refuses that while the variant's table holds a row whose key is not in the base's table, or, for the primary key, is null or repeated; correct or delete those rows first.
- **`PSL_VARIANT_COLUMN_TYPE_CONFLICT`.** Two variants without `@@map` store fields of different types in one column. Give one of the fields its own column with `@map`, or give both the same type. A column the database already has keeps the type of one of them; check its values before you change which field reads them. When a field moves to a column of its own, the next plan on PostgreSQL asks before it clears the old column in that variant's rows, naming the field, such as `--delete Chore.note`; `variant-shared-column-field-cleared` in this guide says how to answer, or how to keep the values.
- **`PSL_VARIANT_TABLE_NEEDS_BASE_KEY`.** A variant with `@@map` has a base model without `@id` or `@@id`. Give the base model a primary key, or remove `@@map` from the variant so it shares the base's table. The table the variant had has no link to the base's rows, so write a migration for its data before you change this.
- **`PSL_VARIANT_SHARED_AUTOINCREMENT`.** A field of a variant without `@@map` uses `@default(autoincrement())`. Such a contract could not be applied to a database. Move the field to the base model, or give the variant its own table with `@@map`.

Emit again until no diagnostic is left, then plan as "Emit and plan" says. The migration snapshots your earlier migrations wrote may still record one of these shapes: they are history, and the migration tools read them as they are, so planning from them works. Only the application's own `contract.json` must pass these checks, when the application loads it.

A field a variant restated exactly as the base declares it needs no change in the schema: the contract and `contract.d.ts` now list it once, on the base. For a variant with `@@map`, though, an earlier release gave such a field a column of its own in the variant's table, and wrote the variant's values there. This release reads the field from the base's table, so the next `migration plan` or `db update` asks before it drops that column, naming the field, such as `--delete Feature.title`. The same happens when you remove a differing field from a variant with `@@map`. If your application relies on the values in the variant's column, copy them into the base's column in the same migration that drops it: run `migration plan --delete Feature.title`, then in the `migration.ts` it writes, add a step before the drop that updates the base's table from the variant's table, joining them on the base's key, and run the file to emit it again. The copy changes rows, so it goes in a data transform, as the Prisma 8 migrations guide says under "Data changes go in a data transform". On SQLite, write it as `dataTransform` with the copy as its SQL string. MySQL has no data transform yet, so there the copy is a `rawSql` step, with the user's choice of raw SQL recorded beside it. On PostgreSQL the SQL query builder cannot express an update from a joined table yet ([prisma/orm#30489](https://github.com/prisma/orm/issues/30489)), so stop and ask the user how to proceed; if they knowingly choose raw SQL, keep it in a `this.dataTransform` whose `check` finds the rows not yet copied, and record that choice beside it. A separate migration for the copy does not work: its end snapshot is the new contract, which has no column for the field, so no later plan would drop the column. `db update` cannot add the copy; use `migration plan` for this change.

## `sql-model-refuses-polymorphism-keys`

Find each `model()` call of the SQL TypeScript contract builder (imported from the `contract-builder` entry of `@prisma/orm-postgres` or another SQL database package) that passes `discriminator`, `variants` or `base`. Those keys never had an effect. Remove them, and if the models should be polymorphic, declare them in a PSL schema with `@@discriminator` and `@@base`.

## Decide now which fields of a variant are required

From this release, creating a row of a variant needs a value for each field the variant declares required (`variant-create-needs-required-fields`), and on PostgreSQL the database checks it too (`required-variant-field-check`). If rows of the variant may have no value, write the field as optional now, such as `severity String?`, and it goes into the same emit and migration. Look at the code that creates these rows before you decide, and ask the user if you can't tell.

# Emit and plan

1. Run `prisma contract emit` in each Prisma project folder, and correct the source until it reports no error.
2. Compare `storageHash` in each `contract.json` with the committed one (`git diff`). If it did not change, there is no migration to plan: commit, and go on to the application code. These changes alter it:
   - a declared PostgreSQL extension (`declare-extension-for-pack`, `prisma7-listed-extension-unbound`);
   - a required field of a variant that shares its base's table, on PostgreSQL (`required-variant-field-check`);
   - a field that a variant with `@@map` restated, and every shape you changed for `polymorphic-shapes-refused-at-emit`;
   - a renamed check (`required-check-name-reserved`), some rewritten defaults (`remove-default-sql`), and a unique index you now declare for `conflict-on-names-one-conflict-target`.
3. If the project uses pgvector, PostGIS or citext and already has migrations, add the extension to the first migration that needs it (step 2 of `declare-extension-for-pack`).
4. If the storage hash changed and the project keeps migrations, plan one migration for all of it. First read the entries below: they add `--backfill` or `--delete` to this command.

   ```sh
   prisma migration plan --name upgrade-to-rc30
   ```

   If it fails with `MIGRATION.PLAN_ORIGIN_UNKNOWN`, add `--from` with the directory name of the last migration. Fill in the planned `migration.ts` where an entry below says so, and run it with the `node` command `migration plan` printed. Where deploys go to a ref, move it with `prisma migration ref set <ref> <directory name of the new migration>`.
5. If it changed and the project keeps no migrations, there is nothing to plan: the deploy's `prisma db update` makes the change.
6. Commit everything the emit, the plan and the edited migrations wrote, including deleted folders and snapshots under `migrations/snapshots/`.

## Indexes and variants

The first entry is for SQLite only. Skip the others if the schema has no `@@base`.

## `sqlite-unique-index-in-migrations`

This applies to a SQLite project whose contract declares an index with `unique: true` and that keeps migrations. Neither hash changes, so `prisma migration plan` does not correct it.

Find each existing `migration.ts` that creates such an index and does not say `unique: true`. Add it to the `createIndex` call, or to the index's entry in a `recreateTable` call, then run the file with `node` and commit the `ops.json` and `migration.json` it writes:

```ts
this.createIndex({ table: 'Account', index: 'acc_ab', columns: ['a', 'b'], unique: true }),
```

No database holds the index from such a migration, because applying it failed. If one got the index another way, `prisma db verify` tells whether it is right.

## `required-variant-field-check`

Apply this only to a PostgreSQL project whose schema has a variant without `@@map` (it shares its base model's table) with a required field, and whose base model's table Prisma manages (its control policy is `managed`: the default, unless `@@control(...)` or the project's default control policy sets another), such as:

```prisma
model Bug {
  severity String
  @@base(Task, "bug")
}
```

The emit adds a check per such column, named `<table>_<column>_required_<hash>`, and the migration adds it to the table. The database refuses it while a row of the variant holds NULL in the column. So before you plan, look for such rows in every database, with the base table, the discriminator column, the variant's value and the field's column filled in:

```sql
SELECT * FROM "task" WHERE "type" = 'bug' AND "severity" IS NULL;
```

Rows of other variants that map the same column as optional are not checked and keep their NULLs.

- **No database has such rows.** Plan without `--backfill`.
- **A database has them, or you cannot look.** Ask the user which value they should get, and fill them in the migration: add `--backfill Bug.severity` to the `migration plan` command. The planned `migration.ts` has a `this.fillVariantColumn({ ..., variants: { discriminatorColumn: 'type', values: ['bug'] }, value: placeholder('Bug.severity:value') })` call, which already limits the fill to the variant's rows. Replace `placeholder('Bug.severity:value')` with the value and run the file with `node`.
- **The project keeps no migrations.** Fill the rows with SQL before `prisma db update`: `UPDATE "task" SET "severity" = 'low' WHERE "type" = 'bug' AND "severity" IS NULL;`. Keep the `"type"` condition: without it, the rows of other variants are filled too.

If such rows turn up only at the deploy, `db migrate` or `db update` stops with `MIGRATION.PRECHECK_FAILED` before it changes anything, and its advice gives the commands to plan the migration again. Follow it in full.

## `variant-storage-move-check`

This matters now only if you added or removed `@@map` for `polymorphic-shapes-refused-at-emit`; otherwise it is for a later change. It affects what a plan does when a variant gains or loses a table of its own. When the schema adds `@@map` to a variant that shares its base model's table, or removes it from a variant that has one, and the database holds rows of that variant:

1. Plan the change with `prisma migration plan` (a project that uses `prisma db update` plans it the same way; its `db` ref is where the plan starts). The plan starts with an operation the planner writes, `requireNoVariantRows.<table>.<value>`, whose check is described as `Variant "<Variant>" moves ...`.
2. In the planned `migration.ts`, copy the variant's values into their new storage by the base table's key. The copy is a data change, so it goes in a data transform, as the Prisma 8 migrations guide says under "Data changes go in a data transform". On SQLite, write it as `dataTransform` with the copy as its SQL string. MySQL has no data transform yet, so there the copy is a `rawSql` step, with the user's choice of raw SQL recorded beside it. On PostgreSQL the SQL query builder cannot express the copy yet ([prisma/orm#30488](https://github.com/prisma/orm/issues/30488), [prisma/orm#30489](https://github.com/prisma/orm/issues/30489)), so stop and ask the user how to proceed; if they knowingly choose raw SQL, keep it in a `this.dataTransform` whose `check` finds the variant's rows not yet copied, and record that choice beside it. When the variant gains a table of its own and another variant still stores one of its columns in the base table, the copy on SQLite and MySQL also sets that column to NULL in the variant's rows; on PostgreSQL the planned migration already clears it, in a `clearVariantColumn` step that the copy must run before. Order the copy after the steps that create the new storage, and move the steps that drop the old columns or table, and any check added over the new columns, after it.
3. Delete the operation that holds the check (`requireNoVariantRows.<table>.<value>`), run `node` on `migration.ts` to write `ops.json` again, and apply it with `prisma db migrate`.

A database with no rows of the variant applies the plan as it is.

## `variant-shared-column-field-cleared`

When `prisma migration plan` or `prisma db update` asks about such a field (`CLI.CONSENT_REQUIRED` naming `Bug.note`), answer it:

- `--delete Bug.note` clears the old values from the bug rows, and leaves the other variant's values in the column.
- To keep the values under the new field, write the change as a hand-written migration instead, as the question's advice says: copy the bug rows' values from the shared column into the new field's column in that migration.

# PostGIS operations

Only for code that uses `@prisma/orm-extension-postgis`. Do this before the entries on the ORM client and the SQL query builder, which use the new names.

## `postgis-operations-named-after-st-functions`

This applies only to code that uses `@prisma/orm-extension-postgis`. The detection finds the files that import the package, calls of the old names through `fns`, and calls of the three names only PostGIS has. A file that calls `contains`, `distance`, `within` or `intersects` on a geometry field without importing the package is not listed, so also look for the calls yourself: find the fields typed `postgis.Geometry` in the contract, directly or through an alias in the `types` block such as `WgsGeometry = postgis.Geometry(4326)` (in `contract.json`, these are the columns of codec `pg/geometry@1`), then search for the old names called on those fields, and for `fns.<old name>(` with such a field or a geometry value as its first argument.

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
// before
db.orm.public.Cafe.where((c) => c.location.within(area));
db.sql.public.cafe.select('metres', (f, fns) => fns.distanceSphere(f.location, here));

// after
db.orm.public.Cafe.where((c) => c.location.stWithin(area));
db.sql.public.cafe.select('metres', (f, fns) => fns.stDistanceSphere(f.location, here));
```

Rename a call only when its field, or the first argument of the `fns` call, is a PostGIS geometry. Methods of the same name on anything else, such as another extension's operation or a DOM node's `contains`, stay, and so do the names you gave to selected columns. The arguments, the results, the contract and the database are unchanged. `stDistance` now uses the `<->` operator where `distance` used `ST_Distance`, so SQL you compare or log reads differently; the value is the same.

# Polymorphic models in the SQL ORM client

Skip this section if no schema has `@@base`, and for MongoDB. Do the first entry before the others: it changes which rows existing code reads, updates and deletes, and neither the compiler nor an error reports it. It also makes `db.orm.public.Bug` and `db.orm.public.Task.variant('bug')` the same collection, so what the other entries say about one holds for the other.

## `variant-model-collection-is-its-base-narrowed`

This applies to PostgreSQL, SQLite, MySQL and MariaDB projects. Skip it for a MongoDB contract.

1. In each schema file matched by `detection`, list the variant models: each `model` with `@@base(Base, "value")`. Note its base, its value, and whether it has `@@map`.
2. Find the code that uses each variant's collection, such as `db.orm.public.Bug` or `orm.Bug`, and every relation whose type is a variant, such as `features Feature[]` on `Person`.

For each use of a variant's collection:

- **Check every read and bulk write of a variant without its own `@@map` first.** Nothing reports these, and they change which rows are read, updated and deleted. The collection used to cover every row of the shared table, and now covers only the variant's. If the code meant every row, use the base model's collection, such as `db.orm.public.Task`. If you can't tell which was meant, ask the user.
- **Check deletes on a variant with its own `@@map`.** They used to leave the row in the base table, and now delete it too. Remove code that deleted the base row afterwards. The rows earlier deletes left behind are not in the variant's collection: follow `own-table-variant-missing-row` in this upgrade to find them.
- **Add the base model's required fields to `create`, `createAll`, `createAndCount` and `upsert`'s `create`.** Their input is now the base model's fields and the variant's own. Leave the discriminator out: the client sets it. Code that created the base row and then the variant row becomes one `create` on the variant's collection. On MySQL and MariaDB that `create` is not available for a variant with its own `@@map`: insert both rows as `create-needs-variant` in this upgrade describes. An `upsert` is not available there either, and the two inserts do not replace it: the same entry shows what does. On every database, `createAndCount()` is refused on a variant with its own `@@map`: use `createAll()` and count the rows it returns.
- **Remove a raw SQL condition on the discriminator** that limited the collection to this variant's rows. The collection adds it. If that condition was the only filter before `updateAll`, `updateAndCount`, `deleteAll` or `deleteAndCount`, write `.where(all())` in its place, with `all` from the client's `orm-client` entry, such as `@prisma/orm-postgres/orm-client`. Before `updateFirst` or `deleteFirst`, `.where(all())` would pick any one row of the variant, so work out which row the code meant and filter to it; if you can't tell, ask the user.
- **Remove casts that added the base model's fields to the row.** The row has them, and its type is `Scalars<Models.public_Bug>`.

For each type that names a variant model, where the value is used with the variant's collection:

- `Collection<Contract, 'Bug'>` becomes `VariantCollection<Contract, 'Bug', 'public'>`, exported from the same `orm-client` entry. The third argument is the variant's namespace.
- `ShorthandWhereFilter<Contract, 'public', 'Bug'>` becomes `ShorthandWhereFilter<Contract, 'public', 'Task', 'bug'>`: the base model, and the variant's discriminator value as the fourth argument.
- `DefaultModelRow<Contract, 'Bug'>` has only the variant's own fields. Use `Scalars<Models.public_Bug>` for the row.
- `CreateInput<Contract, 'Bug'>` and `ModelAccessor<Contract, 'Bug'>` also have only the variant's own fields and relations, and there is no named type yet for the full ones. Write the object in the `create` call, and the callback in the `where` or `orderBy` call, where TypeScript infers them.

For each relation to a variant:

- `include` returns the variant's full row, with the base model's fields. Remove a second query that loaded them.
- A nested `create` takes the base model's required fields too, such as `features.create({ title, priority })`.
- A nested `deleteAll` or `deleteFirst` also deletes the base row of a variant with its own `@@map`.
- A relation filter, a count and an include see only rows of the variant.

Code that compares the `message` or `meta.model` of an ORM error should expect the variant's name (`Bug`) after `.variant('bug')`, where it was the base model's (`Task`). Errors on `db.orm.public.Bug` already named `Bug`. Some errors that give the variant in `meta.variant`, such as `ORM.VARIANT_KEY_CONFLICT` and `ORM.FIELD_REQUIRED`, have the base model in `meta.model`, whichever way you reached the collection.

Type-check the project, and run the tests that cover these calls.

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

**On MySQL and MariaDB, the ORM client cannot create or upsert a row of a variant with its own `@@map`.** The call throws `ORM.CAPABILITY_MISSING`, because it needs `db.returning`, which Prisma does not list for these databases. Do not add `db.returning` to the contract, although the error suggests it. Two ORM creates, one for each table, no longer work either. To create a new row, insert both rows with the SQL query builder in one transaction, so that neither is kept if the other fails:

```ts
await db.transaction(async (tx) => {
  await tx.execute(tx.sql.tasks.insert([{ title: 'auto', type: 'feature' }]).build());
  const [row] = await tx.query(
    tx.raw.sql`SELECT LAST_INSERT_ID() AS id`.returnsRow({ id: 'mysql/int@1' }).build(),
  );
  await tx.execute(tx.sql.features.insert([{ id: row!.id, priority: 7 }]).build());
});
```

- Write the discriminator's value yourself, here `type: 'feature'`: the query builder does not fill it in.
- `'mysql/int@1'` is the codec of an `Int` id. Use the `codecId` that `contract.json` gives for your own id column. This was tried with `Int` ids only.
- Where the application supplies the id, leave out the `SELECT` and give the same `id` in both inserts.

These inserts do not replace an `upsert()`: they fail when the row exists. In its place, look for the row in the same transaction. If it exists, update its columns in both tables; if not, insert both rows. Here `code` is a unique field of `Task`, the one the `upsert` named in `conflictOn`:

```ts
await db.transaction(async (tx) => {
  const found = await tx.orm.Task.variant('feature').where({ code }).select('id').first();
  if (found !== null) {
    await tx.execute(tx.sql.tasks.update({ title }).where((f, fns) => fns.eq(f.id, found.id)).build());
    await tx.execute(tx.sql.features.update({ priority }).where((f, fns) => fns.eq(f.id, found.id)).build());
    return;
  }
  await tx.execute(tx.sql.tasks.insert([{ title, code, type: 'feature' }]).build());
  const [row] = await tx.query(
    tx.raw.sql`SELECT LAST_INSERT_ID() AS id`.returnsRow({ id: 'mysql/int@1' }).build(),
  );
  await tx.execute(tx.sql.features.insert([{ id: row!.id, priority }]).build());
});
```

If another transaction inserts the same `code` in between, this one fails on the unique key and keeps nothing: run it again.

## `variant-create-needs-required-fields`

In every file matched by `detection`, find the creates and upserts after `variant(...)`, including nested ones and those on a narrowed collection that another file defines, such as an exported `bugs`. Where the compiler reports a missing field, give it a value. The compiler reports nothing in plain JavaScript, or where the data is cast or typed `any`, so there compare the row with the variant's required fields in the schema. If rows of the variant may have no value, make the field optional in the schema (`severity String?`), and go back to "Emit and plan": delete the migration you planned for this upgrade, if it is not applied anywhere, emit, and plan it again.

## `variant-is-not-a-filter`

The compiler reports a write whose collection is filtered only by `variant(...)`, such as `db.orm.public.Task.variant('bug').deleteAll()`, with an error that names `CallWhereFirstOrPassAllToWhereForEveryRow`. A variant names a kind of row; it is not a filter. Such a write used to change every row of the variant, and is now refused when it runs too (see `write-with-an-empty-filter-is-refused`). Decide what was meant: add the `where` that names the rows, or write `.variant('bug').where(all())` when every row of the variant is meant. A function typed to take `Filtered<…>` no longer accepts a collection after `variant(...)` alone, for the same reason. `where(...).variant(...)` keeps the filter, and writes after it compile as before. A nested write's `variant(...)` in a relation callback is unchanged: `tasks.variant('bug').deleteAll()` there still changes every related row of the variant.

## `variant-upsert-refuses-other-variant-row`

The variants of a polymorphic model share its key, so the conflict values of an `upsert()` on a collection narrowed with `variant(value)` can be held by a row of another variant. The call used to update that row and return it. It now rejects with `ORM.VARIANT_KEY_CONFLICT`, and the row is left unchanged. The error's `meta` has `method` (`'upsert()'`), `model`, and `variant`, the variant's discriminator value.

- **Without `where()` or `whereUnique()`**, the upsert runs, then a `SELECT` in the same transaction checks that its row is a row of the variant, and the rejection rolls the upsert back.
- **With `where()` or `whereUnique()`**, the read before the upsert that finds the row its conflict values match rejects, before anything is written. A row of the variant outside the filter is refused with `ORM.ARGUMENT_INVALID` (`problem: 'existing-row-outside-filter'`), as `creates-honor-where` describes.
- **`upsert()` on a variant stored in its own table**, which was refused with `ORM.OPERATION_UNSUPPORTED`, now works and writes both tables. It refuses another variant's key in the same way, and needs `db.returning`: without it, it is refused with `ORM.CAPABILITY_MISSING`.

Because of the check, an `upsert()` on a variant without a filter now runs one more statement than before, in a transaction the ORM opens, or a savepoint inside `db.transaction(fn)`. It needs that transaction, so it is refused before it writes, with the same `meta.variant` (with a filter, the filtered collection's refusals apply, without `meta.variant`):

- with `ORM.CAPABILITY_MISSING` on a contract that does not require `conn.interactiveTransactions`; add the driver's list, as `transaction-needs-driver-capabilities` says.
- with `ORM.OPERATION_UNSUPPORTED` (`reason: 'null-conflict-value'`) on a contract without `db.returning`, when a conflict value is null: the row cannot be read back by a null. Give the conflict column a value.

`detection` matches every file that calls `.upsert(` or reads `['upsert']`, MongoDB ORM calls included. It is that broad because the collection is often narrowed in another file. In each file it matches, find each `upsert()` of the SQL ORM client called on a collection narrowed with `variant(value)`, or on a variant's own collection such as `db.orm.public.Bug`, whether in one chain or through a variable, following the collection back to where it was made. For each such call, decide what it should do when a row of another variant holds its conflict values:

- **Fail.** Leave the call as it is. The error has `code` `ORM.VARIANT_KEY_CONFLICT` and `meta.variant`.
- **Update that row, as the call did before.** Keep the `upsert()`. When it rejects with that error, apply the same update through the model's collection without `variant()`, keeping every `where()` condition of the original call and adding one on the conflict values, such as `db.orm.public.Task.where({ tenantId }).where({ id: 1 }).updateFirst({ title: 'Dishes' })` for a call made with `where({ tenantId })`. Dropping the call's conditions could update a row the call was not allowed to reach, such as another tenant's. The update returns a row of the base model, or `null` when no row matches.

The MongoDB ORM is unchanged.

## `own-table-create-shared-column-name`

This affects a project only if its schema has a model with both `@@base(...)` and `@@map(...)`, stored in a table of its own, and one of that model's fields has the same column name as a field of its base model. A field's column name is the name in its `@map(...)`, or the field's name without one. In this schema, `Task.title` and `Feature.label` are both stored in a column named `title`, one in `tasks` and one in `features`:

```prisma
model Task {
  id    Int    @id
  title String
  type  String
  @@discriminator(type)
  @@map("tasks")
}

model Feature {
  label String @map("title")
  @@base(Task, "feature")
  @@map("features")
}
```

Creating a feature used to store one value in both columns: the one whose field came last in the data, or the only one given. This applied to `create()` and `createAll()` after `variant('feature')`, and to a nested `r.variant('feature').create(...)`. So the wrong value can be in either table:

| Data given, in this order | Stored in both columns | Wrong field |
| --- | --- | --- |
| `title: 'Dark mode', label: 'ui'` | `'ui'` | `title` |
| `label: 'ui', title: 'Dark mode'` | `'Dark mode'` | `label` |
| `title: 'Dark mode'` alone, which is possible when `label` is optional or has a default | `'Dark mode'` | `label`, which should be null or its default |

Each field is now stored in its own table. No code has to change.

The upgrade does not repair rows written before it. For each such pair of columns, list the rows where the two are equal, joining the tables on the base table's primary key:

```sql
select t.id, t.title as title, f.title as label
from tasks t
join features f on f.id = t.id
where t.type = 'feature' and t.title = f.title;
```

When both columns are nullable, compare them with `is not distinct from` instead of `=`, so that rows where both are null are listed too.

A row in the result is only a candidate: the two fields may have been given the same value on purpose. In a damaged row the value is right for one of the two fields and wrong for the other, and the database does not say which. A row that was damaged and later updated is not listed. The lost value is not in the database, so do not change these rows yourself. Show the user the list with both fields, and ask which field each value belongs to and where the other value can come from, such as a backup, a log or another system.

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

Rows stored as the wrong variant before the upgrade stay as they are. If the application used such a call, tell the user, so that they can look for rows whose discriminator does not match their other fields, or rows of a variant's own table whose base row has another discriminator. Look for them before you fill in a null or a missing row for `required-variant-field-check`, `own-table-variant-missing-row` or `shared-table-variant-null-in-required-field`: such a row belongs to another variant, so ask the user which variant it should be.

## `own-table-variant-missing-row`

This affects a project only if its schema has a model with both `@@base(...)` and `@@map(...)`, which stores its fields in a table of its own. In this schema, a feature is one row in `tasks` and one in `features`:

```prisma
model Task {
  id    Int    @id
  title String
  type  String
  @@discriminator(type)
  @@map("tasks")
}

model Feature {
  priority Int
  @@base(Task, "feature")
  @@map("features")
}
```

Earlier releases could leave the `tasks` row without its `features` row. The base collection still returns that row, but `Feature`'s collection and `variant('feature')` do not. No code has to change, and the upgrade does not repair these rows.

For each such model, list them. Join on the base table's primary key, and take the discriminator value from `@@base(...)`:

```sql
select t.*
from tasks t
left join features f on f.id = t.id
where t.type = 'feature' and f.id is null;
```

If the query returns no rows, there is nothing to do. Otherwise the database does not say which of four things happened to a row, so show the user the list and ask, for each row:

- **The variant gained its own `@@map` on an earlier release.** That plan created an empty table and did not move the rows, so most or all of the variant's older rows are listed. Do not delete them. Look for their values in the base table's old columns, if the migration did not drop them, or in a backup from before that migration, and complete the rows from there, as for a row created without its variant's values. The migration history shows whether this happened: look for the migration that created the variant's table. `variant-storage-move-check` in this upgrade describes how such a change is planned now.
- **It was created as another variant.** This is possible only where the discriminator is also a foreign key: a relation callback could then overwrite it (`relation-write-keeps-the-variant`). The row then has its values in the columns or the table of the variant it was created as. Do not delete it or add a row for it: ask the user which variant it should be.
- **It was deleted, and the base row was left behind.** Delete the base row: `await db.orm.public.Task.where({ id }).deleteAll()`. First check which other tables reference it, because a foreign key with a cascading delete removes those rows too.
- **It was created without its variant's values.** Ask the user for those values, then add the missing row. An `upsert` keeps the base row as it is and creates only the variant's row:

  ```ts
  await db.orm.public.Task.variant('feature').upsert({
    create: { id, title, priority },
    update: {},
  });
  ```

  Take `id` and `title` from the row the query returned, and `priority` from the user, or from where you found the old values.

  On MySQL and MariaDB, `upsert` on a variant with its own table throws `ORM.CAPABILITY_MISSING`. Insert the variant's row with SQL there, with the base row's key:

  ```sql
  insert into features (id, priority) values (3, 1);
  ```

Do not delete or complete any of these rows without the user's decision.

## `shared-table-variant-null-in-required-field`

This affects a project only if a model has `@@base(...)`, no `@@map(...)`, and a required field of its own, such as `Bug.severity` here:

```prisma
model Task {
  id    Int    @id
  title String
  type  String
  @@discriminator(type)
  @@map("tasks")
}

model Bug {
  severity String
  @@base(Task, "bug")
}
```

On PostgreSQL, skip this entry if Prisma manages the base table: `required-variant-field-check` covers it. Do it on PostgreSQL for a base table whose control policy is not `managed`: `managed` is the default, unless `@@control(...)` or the project's default control policy sets another. On SQLite, MySQL and MariaDB, always do it. There, the database accepts a bug with no severity.

Such a row can come from a create that left the field out, which compiled on earlier releases, from SQL or another application, or from adding a required field to a variant that already had rows: the migration adds an empty column and does not ask for a value. Where the discriminator is also a foreign key, it can also be a row of another variant (`relation-write-keeps-the-variant`): do not fill that one in. Reading the row gives `severity: null`, although its type is `string`, so code such as `bug.severity.toUpperCase()` fails.

List the rows, once for each required field of each such variant. Use the names of the base table, the discriminator column and the field's column in the database, which `@@map` and `@map` give, and the variant's discriminator value from `@@base(...)`:

```sql
select * from tasks where type = 'bug' and severity is null;
```

Keep the condition on `type`: other variants may leave the same column empty on purpose. If there are no rows, there is nothing to do. Otherwise show the user the list, and ask which applies:

- **The rows should have a value.** Ask for it. Set it row by row, here on SQLite, MySQL or MariaDB (on PostgreSQL, `db.orm.public.Task`):

  ```ts
  await db.orm.Task.variant('bug').where({ id: 1 }).updateFirst({ severity: 'low' });
  ```

  Or, if they all get the same one:

  ```sql
  update tasks set severity = 'low' where type = 'bug' and severity is null;
  ```

  Run the query again afterwards.
- **A bug may have no severity.** Make the field optional, `severity String?`, as "Decide now which fields of a variant are required" says. The type then includes null, and the compiler shows the code that has to handle it.

Do not fill in or delete any of these rows without the user's decision. The upgrade does not change them. Look again each time you add a required field to a variant that has rows.

## `variant-keeps-select-and-include`

In every file matched by `detection`, find chains of the SQL ORM client where `select(...)` or `include(...)` comes before `variant(...)`, such as `db.orm.public.Task.select('id', 'title').variant('bug')` or `db.orm.public.Task.include('comments').variant('bug')`.

The result type used to be the variant's full row, without the included relations, although the query returned only the selected fields and did return the relations. It is now what the query returns: after `select`, the selected fields, with the discriminator (the field that says which variant a row is, such as `Task.type`) narrowed to the variant's value when it is selected; after `include`, the variant's row with the included relations.

- Where the code reads a field the `select` leaves out, the compiler now reports it. The value was `undefined` at run time. Add the field to the `select`, or stop reading it.
- Where the code cast the result to reach an included relation, such as `as unknown as Bug & { comments: Comment[] }`, remove the cast.

## `variant-update-applies-both-tables-defaults`

This applies only when a variant is stored in its own table and a field in that table has an update default. In the schema, that is a model with `@@base(...)` and its own `@@map(...)`, and a field such as `updatedAt temporal.UpdatedAt`. If no model is like that, there is nothing to do.

For example, `Feature` has `@@base(Task, "feature")` and `@@map("features")`, and both `Task` and `Feature` have a field with an update default. `db.orm.public.Task.variant('feature').where({ id }).updateAll({ title: 'Later' })` sets a field of `tasks`. It used to change only the timestamp in `tasks`. It now changes the one in `features` too, because the two rows are one feature. `updateAndCount` and `updateFirst` do the same.

In every file matched by `detection`, find `updateFirst`, `updateAll` and `updateAndCount` calls after `variant(...)` of such a variant. Then look for code that reads the timestamp in the variant's table, such as a sync job that selects `features` rows changed since its last run.

- Where that code should see these updates, change nothing. It now does. It still misses three kinds of change, which move only the timestamp in the base table, so read that one too if they matter: an update made without `variant(...)`, and, in an `updateFirst` that sets nothing else, `disconnect` with criteria or `deleteFirst` on a relation whose key is in the base table.
- Where it relied on the timestamp moving only when a field of the variant's own table changed, that no longer holds. Record that change in a field of its own, set by the calls that make it.

## `variant-collection-class-refused`

In every file matched by `detection`, find each `collections` option passed to a SQL client (`postgres()`, `postgresServerless()`, `mysql()`, `mariadb()`, `sqlite()`, `supabase()`) or to `orm()`. For each key, check in the contract source whether the model is a variant: its `model` block in `schema.prisma` has `@@base(Base, "value")`. Skip keys whose model has no `@@base`.

For each key that names a variant:

1. Remove the key from `collections`.
2. Find the code that calls the class's methods on the variant's collection, such as `db.orm.public.Bug.critical()`, and sort the methods by the fields they use.
3. A method that uses only the base model's fields (those of the model named in `@@base`) moves to a class for the base model, `class TaskCollection extends Collection<Contract, 'Task'>`, registered as `collections: { Task: TaskCollection }`. A class's methods are gone after `variant(value)`, so call the method before it, as for a class method `titled(...)` of your own: `db.orm.public.Task.titled('Crash').variant('bug')`.
4. A method that uses a field only the variant declares, such as `severity` on `Bug`, does not compile on the base model's class. Turn it into a fragment made from the variant's collection, and apply it with `with`:

   ```ts
   const critical = db.orm.public.Bug.fragment((bugs) => bugs.where({ severity: 'critical' }));
   await db.orm.public.Bug.with(critical).all();
   ```

   A method that takes arguments becomes a function that returns a fragment: `const bySeverity = (severity: string) => db.orm.public.Bug.fragment((bugs) => bugs.where({ severity }))`.

Run the tests that cover these calls afterwards.

## `fragment-declares-required-variant-field-required`

In every file matched by `detection`, look at the fields each `db.fragment({ ... }, body)` declares. For a field declared with `.optional()`, or with `nullable: true`, check whether the fragment is applied to the collection of a variant that has no `@@map` and declares that field as required, such as `severity String` on `Bug`. TypeScript reports the call to `with`, and at run time it throws `ORM.FIELD_UNKNOWN`.

Remove `.optional()`, or write `nullable: false`. When the same fragment is also applied to a model whose field is optional, define a second fragment for it.

## `error-meta-variant-is-the-discriminator-value`

Where code reads `meta.variant` of an `ORM.OPERATION_UNSUPPORTED` error whose `meta.reason` is `mti-variant` or `variant-already-selected`, and compares or prints it as a model name, read `meta.variantModel` instead. Other codes, such as `ORM.VARIANT_KEY_CONFLICT`, already gave the discriminator value and need no change.

# ORM client, SQL

These entries apply to the ORM client of PostgreSQL, MySQL, MariaDB and SQLite. Type-check first: the compiler reports most of the calls to change. Then search for the ones it cannot see, as each entry says. `all`, `and`, `or`, `not` and `optionalFilters` are exported from the database package's `/orm-client` entry, such as `@prisma/orm-postgres/orm-client`.

## `undefined-in-filter-objects`

In every file matched by `detection`, look at the calls of the SQL ORM client. `detection` also matches calls of the query builders, which are unchanged, and of the MongoDB ORM, which "ORM client, MongoDB" covers.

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

## `undefined-in-comparisons`

The compiler already refuses a comparison value whose type includes `undefined`, so this change finds the values the types do not show: an optional property, a value typed `any`, and plain JavaScript. In each matched file, look at comparisons in SQL ORM callbacks whose value may be missing at run time, and decide what was meant:

- **The value is required.** Check it before the query and stop when it is missing.
- **The filter is optional.** Put the whole `where` inside `with`:

  ```ts
  // Before
  db.orm.public.Article.where((a) => a.createdAt.gte(input.since));

  // After
  const { since } = input;
  db.orm.public.Article.with((q) => since !== undefined && q.where((a) => a.createdAt.gte(since)));
  ```

- **Rows that have no value are meant.** Pass `null` to `eq` or `neq`.

In an `in` or `notIn` list, remove `undefined` items before the call. `having` has no `with` inside it: call `having` only when there is a value. `detection` also matches the query builders, which are unchanged, and the MongoDB ORM, which "ORM client, MongoDB" covers.

## `callback-returns-a-condition`

Find callbacks that can return something other than a condition, most often `value && row.field.eq(value)`, and a ternary whose other branch is `undefined`, `true` or `{}`. Move the test out of the callback:

```ts
// Before
db.orm.public.Article.where((a) => status && a.status.eq(status));

// After
db.orm.public.Article.with((q) => status !== undefined && q.where((a) => a.status.eq(status)));
```

For `first` and `firstOrThrow`, check the value before the query: without a condition they return any row. For an optional part of `and` or `or`, spread it in: `and(a.tenantId.eq(t), ...(status !== undefined ? [a.status.eq(status)] : []))`. In a nested write, call `where` only when there is a value.

Hand-written fakes of the ORM client in unit tests fail only at run time: `and()` now refuses a plain object with `ORM.ARGUMENT_INVALID` (problem `not-a-condition`). Let a fake comparison return a real condition, for example `and()` with no arguments.

## `undefined-in-contributed-methods`

Pass `maxDistance` to a `_nearest` method only when there is one:

```ts
// Before
q.using.embedding_nearest(vector, maxDistance);

// After, when maxDistance may be undefined
maxDistance === undefined
  ? q.using.embedding_nearest(vector)
  : q.using.embedding_nearest(vector, maxDistance);
```

The same holds for every method called through `using`: leave an optional argument out instead of passing `undefined`. For a full-text search whose query may be missing, check it before the call, or write `.with((q) => query !== undefined && q.using.<index>(query))`, which matches every row when there is no query.

A `_nearest` method also refuses a `maxDistance` that is negative, `NaN` or not a number, with `ORM.ARGUMENT_INVALID`. `Infinity` still means no limit.

## `shorthand-where-needs-equality`

A value-object field is a field whose type is a value object: an object defined entirely by its members' values, with no identity of its own, such as an `address` with `street`, `city` and `zip`, stored in one column. In `where({ field: value })` a value no longer compiles for a value-object field, or for a field whose codec cannot compare values for equality, such as a Postgres `Json` field stored as `json`. Such a call already threw `ORM.FILTER_UNSUPPORTED` when it ran. `null` is still accepted, as an `IS NULL` test.

To filter a JSON field by equality, declare it `Json(storage: jsonb)`. The ORM client has no filter on one member of a value object; write the condition as raw SQL in a `where` callback, as here on Postgres, where the value object is stored as `jsonb`:

```ts
db.orm.public.User.where((u, { fns }) => fns.raw`${u.address}->>'city' = ${'Berlin'}`.returns('pg/bool@1'));
```

## `cursor-needs-order-by`

`cursor({ … })` throws `ORM.ARGUMENT_INVALID` when the collection has no `orderBy()`. Its types already required an order, so this reaches only code that went around them. Call `orderBy()` on the columns the cursor values belong to before `cursor()`:

```ts
db.orm.public.Post.orderBy((p) => p.createdAt.desc()).cursor({ createdAt: last.createdAt }).limit(20);
```

## `write-with-an-empty-filter-is-refused`

In every file matched by `detection`, look at the writes of the SQL ORM client. `detection` also matches the MongoDB ORM, which "ORM client, MongoDB" covers, and the query builders, whose `update()` and `delete()` are not these methods.

For each write, follow its collection back to the `where` calls that filter it. The write is now refused when none of them adds a condition:

- **`where({})`, or a filter object built at run time that can be empty**, such as one assembled from a request's query string. Decide what an empty filter should do. If it should change nothing, stop before the write when the filter is empty. If it should change every row, write `where(all())`, with `all` from the ORM client, in place of the empty filter.
- **A `where` callback that returns `and(...conditions)` of a list that can be empty.** The same choice applies.
- **`variant(...)` with no `where`**, such as `db.orm.public.Task.variant('bug').deleteAll()`, which is now a compile error too (see `variant-is-not-a-filter`); in plain JavaScript or past a cast it is refused when it runs. A variant names a kind of row and is not a filter. To change every row of the variant, write `.variant('bug').where(all()).deleteAll()`.
- **A call that got past the compile error with a cast**, such as `(db.orm.public.Session as any).deleteAll()`. Write `where(all())` and remove the cast.

Do not add `where(all())` only to make the error go away: check first that the code is meant to change every row.

`where({ tenantId }).where({})` still runs, because the first `where` adds a condition.

**Nested writes.** In a relation callback of `create` or `updateFirst`, `posts.updateAll(data)` and `posts.deleteAll()` without a `where` still change every row related to the record. After a `where` with no conditions, such as `posts.where(filter).deleteAll()` with an empty `filter`, they are refused. Where every related row was meant, leave the `where` out: `Object.keys(filter).length > 0 ? posts.where(filter).deleteAll() : posts.deleteAll()`.

## `nested-missing-where-code`

Where code catches the error of a nested `updateFirst` or `deleteFirst` on a to-many relation that has no `where`, test `error.code === 'ORM.WHERE_MISSING'` in place of `error.code === 'ORM.ARGUMENT_INVALID'` with `error.meta.problem === 'missing-where'`. The error's `meta` is now `{ model, method, relation }`, where it was `{ kind, relation, problem }`.

## `creates-honor-where`

In every file matched by `detection`, find each `create()`, `createAll()`, `createAndCount()` or `upsert()` of the SQL ORM client called on a collection filtered with `where()` or `whereUnique()`, whether in one chain or through a variable or a query fragment that adds the filter. For each:

- **Check that the values it writes are inside the filter.** The filter does not fill in values: `db.orm.public.Project.where({ tenantId: 7 }).create({ name: 'Roadmap' })` does not set `tenantId`. Give every value the filter fixes, such as `create({ name: 'Roadmap', tenantId: 7 })`. A call that wrote rows outside the filter before now throws and writes nothing.
- **If the call is meant to write outside the filter,** call it on the collection without the filter, such as `db.orm.public.Project.create(...)`.
- **`upsert()` finds its row by the conflict values in `create`, not by the filter.** The filter used to be ignored. Now the call refuses an existing row outside it (`problem: 'existing-row-outside-filter'`) and rolls back a row it wrote outside it. Where the filter was meant to pick the row, as in `where({ email }).upsert({ create, update })`, put the value in `create` and name its field in `conflictOn`: `upsert({ create: { ...create, email }, update, conflictOn: ['email'] })`.
- **The table needs a primary key, or a unique constraint whose columns are all NOT NULL,** so the rows can be read back; a filtered write to a table with neither is refused with `ORM.ROW_IDENTITY_MISSING`. Write through the unfiltered collection instead.
- **The contract needs `conn.interactiveTransactions`.** A filtered write runs in an interactive transaction, so on a contract that does not require the capability it is refused with `ORM.CAPABILITY_MISSING`. Add the driver's list to the contract's capabilities, as `transaction-needs-driver-capabilities` says.
- **On a contract without `db.returning`, as on MySQL and MariaDB,** a filtered `createAndCount()` of several rows whose keys the database generates is refused with `ORM.OPERATION_UNSUPPORTED`: give each row its key, or `create()` each row.

`detection` matches every file that calls one of these methods, MongoDB ORM calls included, because the filter is often added in another file: a scoped collection returned by a helper, held in a variable, or shaped by a fragment. For each call of the SQL ORM client, follow the collection it is called on back to where it was made, and check whether a `where()` or `whereUnique()` was applied on the way. Run the tests that cover these calls afterwards.

The MongoDB ORM is unchanged.

## `creates-refuse-paging`

Find each `create()`, `createAll()`, `createAndCount()` or `upsert()` of the SQL ORM client called on a collection with `limit()`, `offset()`, `cursor()`, `distinct()` or `distinctOn()`, and remove those calls from the chain before the write: they never changed what it wrote. As above, follow each call's collection back to where it was made, since the paging call may be in another file. Keep `where()`, `orderBy()`, `select()` and `include()`.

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

## `upsert-conflict-on-is-a-list`

In every file matched by `detection`, find each `conflictOn` given to an `upsert()` of the SQL ORM client, whether written inline, in shorthand (`upsert({ create, update, conflictOn })`) or held in a variable, and rewrite the object as the list of its keys, in the same order, dropping the values:

- `conflictOn: { email: 'a@example.com' }` becomes `conflictOn: ['email']`.
- `conflictOn: { email }` becomes `conflictOn: ['email']`.
- `conflictOn: { tenantId: t, userId: u }` becomes `conflictOn: ['tenantId', 'userId']`.
- An object built elsewhere, such as a criterion also passed to `whereUnique()`, becomes the list of its field names where `upsert()` is called; keep the object for `whereUnique()`, which still takes one.

`detection` cannot see every case, so also run the type-check in `conflict-on-names-one-conflict-target`: it reports each `conflictOn` that is still an object in the code it checks, and that section's manual search covers the code it does not check.

The row is still found by the `create` values of those fields, so make sure `create` gives each of them. If a value in the old object differed from the one in `create`, the call already used the `create` value; the object's value was never read.

Leave the MongoDB ORM's `where(…).upsert(…)` as it is: it has no `conflictOn`.

## `conflict-on-names-one-conflict-target`

Type-check the project, including its tests, and fix each `conflictOn` the compiler now refuses. The type-check reports a JavaScript file only when the project includes it and either its `tsconfig.json` sets `checkJs` or the file starts with `// @ts-check`, and never one marked `// @ts-nocheck`; it also misses a call under `// @ts-ignore` or `// @ts-expect-error` and any file marked `// @ts-nocheck`. Search every JavaScript file not checked that way, and every such suppressed line or file, for `conflictOn`, and check it against the cases below by hand:

- **An object, such as `conflictOn: { email }` given to `upsert()`.** Rewrite it as the list of its keys, `conflictOn: ['email']`, as `upsert-conflict-on-is-a-list` describes.
- **A list held in a variable typed `string[]`.** The compiler cannot tell which fields it holds. Write the list inline in the call, or declare it with `as const`, such as `const emailKey = ['email'] as const`.
- **An empty list, `conflictOn: []`.** It is refused now. Leave `conflictOn` out instead: `upsert()` then resolves conflicts on the primary key, and `createAll()` and `createAndCount()` with `onConflict: 'skip'` skip on any unique key.
- **Part of a compound key.** Name all its fields.
- **Fields that are unique in the database but not declared unique in the contract**, such as a unique index created by hand. Declare the index in the contract as the database has it. This changes the contract source, so do it before "Emit and plan", or go back there:
  1. In a Prisma schema, write `@@index([a, b], unique: true, map: "<the index's name in the database>")`. In a TypeScript contract, add `constraints.index([cols.a, cols.b], { unique: true, map: '<name of the index in the database>' })` to the model's `.sql(({ cols, constraints }) => ({ indexes: [...] }))`. List the fields in the index's column order. Do not also declare the fields unique (`@unique` or `@@unique`, or `.unique()` or `constraints.unique(...)`), which would add a second unique structure.
  2. After the emit, run `prisma db verify --schema-only` against each database that already has the index. It compares the index by its name, its uniqueness, its column order, its access method and its options; if it reports the index as different, change the declaration until it matches. It also reports the upgrade's other storage changes, which the migration makes later.
  3. The planned migration creates the index on a new database. On a database that has exactly this index, `prisma db migrate` finds it in place and skips the operation.
- **A partial or expression unique index.** It cannot be named in `conflictOn`, because the database needs its condition or expression to match it. Name another key, or write the statement with the raw lane.
- **Fields that are not unique.** The database cannot resolve a conflict on them. Name a key, or leave `conflictOn` out.

If the compiler reports nothing but the call is refused with `ORM.ARGUMENT_INVALID` when it runs, the contract's type is too wide to name its keys, such as a contract typed `Contract<SqlStorage>`, or the list names a field twice: fix the list from the keys the message names.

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

## `cross-space-relation-not-followed`

For every file matched by `detection`, and the files that query the models it defines:

1. Find each `include`, relation filter in `where` and nested write that goes through a relation whose target is a model of another contract space, such as Supabase's `AuthUser`.
2. Remove it. Use the relation's foreign key field, such as `userId`, by value instead.

## `include-saved-over-column`

This affects a project only if a relation has the same name as a column of the model's own table, and code includes that relation:

```prisma
model User {
  id     Int    @id
  legacy Json   @map("posts")
  posts  Post[]
}
```

With `include('posts')`, on a read or on a write that returns the row, `legacy` held the related posts, or a count for `include('posts', (posts) => posts.count())`. There was no error, and the type was still the column's. The field is right now. Saving it again, as in `updateFirst({ legacy: user.legacy })`, stored the related rows in the column. The table shows what `8.0.0-rc.29` did:

| Database | Accepted the save | Refused it |
| --- | --- | --- |
| PostgreSQL | JSON, text, lists of JSON or text, and any empty list of related rows into a list column | integers, boolean, float, decimal, date, bytes, UUID |
| SQLite, MariaDB | JSON | text, integers, boolean, float, decimal, date, bytes |
| MySQL | Nothing: the read itself failed | |

So an integer foreign key such as `authorId Int @map("author")` was read wrongly, but not overwritten.

1. **Find the columns.** Save this as `find-clashes.cjs`, run it with `node find-clashes.cjs <path to contract.json>`, and delete it afterwards. It also covers a TypeScript contract, which `detection` does not find:

   ```js
   const contract = JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8'));
   for (const { models } of Object.values(contract.domain.namespaces))
     for (const [name, { relations = {}, storage }] of Object.entries(models)) {
       const { columns } = contract.storage.namespaces[storage.namespaceId].entries.table[storage.table];
       for (const relation of Object.keys(relations))
         if (Object.hasOwn(columns, relation))
           console.log(`${name}.${relation}: column ${storage.table}.${relation}, ${columns[relation].codecId}`);
     }
   ```

   If it prints nothing, or only columns of a type that refused the save, there is nothing more to do. The table lists every type that was tried.
2. **Look for code** that includes such a relation and writes the field it read. If there is none, and never was, stop here.
3. **List the suspicious rows,** with your own table, key and column:

   ```sql
   -- PostgreSQL, a JSON column
   select id, posts from users where jsonb_typeof(posts::jsonb) = 'array' or posts::jsonb ? 'value';
   -- PostgreSQL, a text column
   select id, posts from users where posts = '{}' or posts like '{"%';
   -- PostgreSQL, a list column
   select id, posts from users where posts = '{}' or posts[1]::text like '{"%';
   -- SQLite
   select id, posts from users where json_type(posts) = 'array' or json_type(posts, '$.value') is not null;
   -- MariaDB
   select id, posts from users where posts = '[]' or instr(posts, '__prisma_') > 0;
   ```

   A damaged value is an array of objects whose keys are column names of the related table, such as `[{"id": 11, "title": "Hello", "author_id": 1}]`, or the count, `{"value": "1"}`. On MariaDB each object also has a key that starts with `__prisma_`. With no related rows, it is an empty array, or `{}` in a text column. The queries also list good values of the same form, so compare each with what the column should hold.
4. **Show the user the rows.** The lost value is not in the row and cannot be worked out from it. Ask the user where it can come from, such as a backup, and change nothing without their decision.

MongoDB still has a fault of this kind: with such an `include`, the field that is stored under the relation's name is missing from the result. Until that is fixed, read that field in a query without the `include`.

## `sqlite-char-read-as-stored`

SQLite does not pad a `CHAR` value to its length, so a value written as `'a '` is stored as `'a '`. The SQLite codec of `sql.Char(n)` used to strip trailing spaces when it read the value, in a row and through `include()`, so the ORM returned `'a'`. A filter on the value read then did not find the row, because the database compares the stored `'a '`. The codec now returns the value as stored.

This matters only on SQLite, and only for a field whose stored values end in spaces. That is a `sql.Char(n)` field, or a field of an alias stored as `sql.Char(n)`: `sql.UuidString`, `sql.Ulid`, `sql.Nanoid`, `sql.Cuid2` and `sql.Ksuid`. The identifiers the client generates for those aliases never end in spaces, so only a value written by hand can. PostgreSQL pads a `char(n)` value to its length and its codec still reads it without the padding.

`detection` matches each file that declares such a field: a Prisma schema with `sql.Char(n)` or one of the aliases, such as `sql.Ulid`, or a TypeScript contract with `type.sql.Char(n)` or `type.sql.Ulid()`. For each such field on a SQLite contract, find the code that reads it and decide:

- **Keep the value as stored.** Change nothing. Comparisons in your code now see the trailing spaces, as the database does.
- **Keep the old value.** Remove the trailing spaces where you read it. `trimEnd()` would also remove tabs and newlines, and a regular expression such as `/ +$/` takes time quadratic in the number of spaces on some values, so count them:

  ```ts
  function withoutTrailingSpaces(value: string): string {
    let end = value.length;
    while (end > 0 && value[end - 1] === ' ') end -= 1;
    return value.slice(0, end);
  }
  ```

  Filter with the value as stored, not the trimmed one, or the filter does not find the row.

# Conditions and operation results in the SQL ORM client

Type-check first: the compiler reports most of these changes. The entries also say how to find an `instanceof` check or a cast through `unknown`, which it does not report. Code that writes each condition where it is used, as in `where((p) => or(p.title.ilike(a), p.body.ilike(b)))`, needs no change.

## Terms

In the examples:

- `p` is the model accessor a `where` callback receives, as in `db.orm.public.Post.where((p) => p.views.gt(100))` on a Postgres client.
- `fns` is the member of the callback's second argument, as in `where((p, { fns }) => fns.eq(p.id, 1))`.
- `CodecField`, `Condition`, `and`, `or`, `not` and `all` come from `@prisma/orm-postgres/orm-client`, or from the same path of `@prisma/orm-mysql`, `@prisma/orm-mariadb` or `@prisma/orm-sqlite`, called the `orm-client` path below.
- `Contract` is the type of your emitted `contract.d.ts`.

Terms:

- A syntax-tree node, or node, is a value of the type `AnyExpression`, such as `OperationExpr` or `AndExpr`. Relation filters such as `p.comments.some()`, and `all()`, the condition every row meets, as in `where(all())`, return nodes.
- An expression is a value with `returnType` and `buildAst()`, which returns its node. An expression without methods is one that has nothing else.
- A predicate operation is one whose declared result is boolean: `ilike`, `fullTextMatches` (Postgres); `stDwithin`, `stContains`, `stWithin`, `stIntersects`, `stIntersectsBbox` (PostGIS, without the `st` prefix in `8.0.0-rc.29`). Its result when it is called as a method on a field, as in `p.title.ilike('%x%')`, is a predicate result: the field of the codec the operation declares, `pg/bool@1` for each of these, which is the Boolean field on Postgres.
- A value operation is any other: `fullTextRank`, `fullTextHeadline` (Postgres); `cosineDistance`, `cosineSimilarity` (pgvector); `stDistance`, `stDistanceSphere` (PostGIS, `distance` and `distanceSphere` in `8.0.0-rc.29`). Its result when it is called as a method on a field is a value result.
- An operation another extension registers follows the same rules. The detection patterns name only the operations above: search for calls of other operations on fields too.
- `CodecField<Contract, CodecId, N>` is the type a model field of the codec `CodecId` has, nullable when `N` is `true`. Which comparison methods it has depends on the traits the codec declares, such as `equality` and `order`.
- A condition is what `where` accepts: a node, or an expression of the contract's boolean codec.
- A Boolean field is the `CodecField` of the contract's boolean codec: `CodecField<Contract, 'pg/bool@1', false>` on Postgres, `true` as the third argument when it is nullable. The boolean codec is `mysql/boolean@1` on MySQL and MariaDB and `sqlite/boolean@1` on SQLite.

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

An operation result is nullable when the field it is called on, or a column or value passed to it, can be null, as `operation-results-can-be-null` says for an operation called through `fns`: `p.embedding.cosineDistance(v)` on a nullable `embedding` is `CodecField<Contract, 'pg/float8@1', true>`, and `p.title.ilike(p.subtitle)` with a nullable `subtitle` is `CodecField<Contract, 'pg/bool@1', true>`. A result of PostGIS's `stDistance` and `stDistanceSphere` is always nullable. On a field that cannot be null the method has two signatures, so call it to get the exact type: `ReturnType<typeof p.title.ilike>` reads the last one, which is nullable. A comparison on a value result is nullable when the result or the argument is. The nullability of the other entries in the table is what it was, except as `operation-results-can-be-null`, `in-over-a-list-with-nulls-can-be-null` and `fns-and-or-typed-by-predicate-results` say.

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
import { not } from '@prisma/orm-postgres/orm-client';

// before: db.orm.public.Post.where((p) => p.title.ilike('%x%').not());
db.orm.public.Post.where((p) => not(p.title.ilike('%x%')));
```

Call any other node method, such as `collectColumnRefs()` or `toExpr()`, on the node: `p.title.ilike('%x%').buildAst().collectColumnRefs()`.

## `predicate-result-is-not-a-node`

- An `instanceof` check on the result is now `false` at run time, and TypeScript does not report it. Check the node instead.

  ```ts
  // before: result instanceof OperationExpr
  result.buildAst() instanceof OperationExpr
  ```

- A cast to a node class, such as `OperationExpr` from `@prisma/orm-postgres/relational-core/ast`, no longer compiles. A cast through `unknown` compiles, and a node member read on it is `undefined` at run time. Cast the node instead.

  ```ts
  // before: const op = p.title.ilike('%x%') as OperationExpr;
  const op = p.title.ilike('%x%').buildAst() as OperationExpr;
  ```

- A variable annotated `AnyExpression` that holds a predicate result: remove the annotation, or annotate it `Condition<Contract>` where the code only passes it on.

  ```ts
  import type { Condition } from '@prisma/orm-postgres/orm-client';

  // before: const matches: AnyExpression = p.title.ilike('%x%');
  const matches: Condition<Contract> = p.title.ilike('%x%');
  ```

- A function whose parameter is typed `AnyExpression` and that receives a predicate result: pass the node, as in `walk(p.title.ilike('%x%').buildAst())`. Or type the parameter `Expression<{ codecId: 'pg/bool@1'; nullable: boolean }>`, a type that takes both nullabilities, with `Expression` from `@prisma/orm-postgres/builder/types`, and call `buildAst()` on it where the body needs the node.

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
import type { CodecField } from '@prisma/orm-postgres/orm-client';

// before: expectTypeOf(p.views.gt(1)).toEqualTypeOf<Expression<{ codecId: 'pg/bool@1'; nullable: false }>>();
expectTypeOf(p.views.gt(1)).toEqualTypeOf<CodecField<Contract, 'pg/bool@1', false>>();
// before: expectTypeOf(p.title.ilike('%a%')).toEqualTypeOf<AnyExpression>();
expectTypeOf(p.title.ilike('%a%')).toEqualTypeOf<CodecField<Contract, 'pg/bool@1', false>>();
```

The detection also finds assertions of other values; change only those whose subject is one of the conditions above.

# ORM client, MongoDB

## `mongo-undefined-filter-value-is-refused`

In every file matched by `detection`, look at the `where` calls of the MongoDB ORM (`db.orm.<root>`, from `@prisma/orm-mongo`). `detection` also matches the SQL ORM client and the query builders, which other sections cover.

For each value in a `where` object, and each value in a filter expression such as `MongoFieldFilter.eq('status', status)`, decide what it means when it is `undefined`:

- **The value is required**, such as a tenant or an id. Check it before the query, and stop when it is missing. Do not use `with` for it: `.where({ tenantId }).with((q) => id !== undefined && q.where({ id })).deleteAll()` deletes everything the tenant has when `id` is missing.
- **The filter is optional**, such as a value from a query string. Move it into `with`: `.where({ tenantId, status })` becomes `.where({ tenantId }).with((q) => status !== undefined && q.where({ status }))`. `with` leaves the collection unchanged when its function returns `undefined`, `null`, `false` or `''`. Write `value !== undefined && …` for identifiers, numbers and booleans, which keeps `0`, `false` and `''` as values to filter by; `value && …` is right only for text and dates where a blank means no filter, and does not compile for a number or an optional boolean. A filter expression goes the same way: `.with((q) => since && q.where(MongoFieldFilter.gte('createdAt', since)))`.
- **Documents that have no value are meant.** Pass `null`, which matches a `null` or missing field: `where({ authorId: authorId ?? null })`.

The compiler reports a value that may be `undefined` in a `where` object with a message that starts "this value may be undefined". A value that may be `undefined` passed to `MongoFieldFilter`, such as `MongoFieldFilter.eq('status', status)`, is a compile error too. The compiler does not see an object typed with optional properties, a value inside an embedded document (its fields are typed `unknown`), a cast, a value wrapped in `MongoParamRef`, or plain JavaScript; those throw `ORM.ARGUMENT_INVALID` with `meta.problem: 'undefined-filter-value'` or `'undefined-comparison-value'` when the call runs, and `meta.field` names the path. Search for `where(` given a variable.

An `undefined` item of a list, such as `where({ tags: [tag, other] })` or `MongoFieldFilter.in('status', statuses)` with an `undefined` in `statuses`, is refused too: remove such items before the call, as in `statuses.filter((s) => s !== undefined)`.

A type written as `Parameters<typeof collection.where>[0]` now names `MongoFilterExpr` or a hint, because `where` checks an object against the argument it is given, so it does not name the object filter type. Name the filter type instead: `MongoWhereFilter<Contract, 'Model'>` from `@prisma/orm-mongo/orm` for the object form, or `MongoFilterExpr` from `@prisma/orm-mongo/query-ast/execution`, or pass the object to `where` directly.

`where` given `undefined`, `null`, a number, a string, an array or a promise is refused with `ORM.ARGUMENT_INVALID`. A number or a promise used to add no condition; `undefined` and `null` threw a `TypeError`, and a string or an array filtered on fields named `0`, `1`, …

## `mongo-write-with-an-empty-filter-is-refused`

For each write of the MongoDB ORM matched by `detection`, follow its collection back to the `where` calls that filter it. What is newly refused is a write after `variant(...)` alone. A write after `where({})` was refused before too; only its error changed:

- **`where({})`, or a filter object built at run time that can be empty.** The error now has the code `ORM.WHERE_MISSING`. If the code should survive an empty filter, decide what it means. If it should change nothing, stop before the write. If it should change every document, write `where(all())` in place of the empty filter, with `import { all } from '@prisma/orm-mongo/orm'`. This works for `updateAll`, `updateAndCount`, `deleteAll` and `deleteAndCount` only. `updateFirst`, `deleteFirst` and `upsert` need a condition that names the document: the MongoDB ORM takes no `orderBy` before `updateFirst` or `deleteFirst`, so `where(all())` would change any document, and `upsert` finds its document by the filter. Give them one, or the code was relying on whichever document came first.
- **`variant(...)` with no `where`**, such as `db.orm.tasks.variant('bug').deleteAll()`. A variant names a kind of document and is not a filter. To change every document of the variant, write `.variant('bug').where(all()).deleteAll()`. `.variant('bug').upsert(...)` needs a `where` that names the document.

Do not add `where(all())` only to make the error go away: check first that the code is meant to change every document. `where({ tenantId }).where({})` still runs, because the first `where` adds a condition.

Code that matched the old message, `<method>() requires a .where() filter`, matches `error.code === 'ORM.WHERE_MISSING'` instead. The message is now `Cannot <method> <Model>: its filter has no condition`, or `Cannot <method> <Model>: where(all()) names no document` for `updateFirst`, `deleteFirst` and `upsert` after `where(all())`, and `meta` is `{ model, method }`.

## `mongo-prepared-parameter-undefined`

Where a MongoDB prepared statement runs with a parameter that may be `undefined`, decide what it means. For a value to write, pass `null` to store no value. In a filter, `null` is a value, not "no filter": it matches a `null` or missing field. If the filter is optional, prepare a second statement without the parameter, and run it when there is no value. Code that reads `error.details.name` from `RUNTIME.PREPARE_MISSING_PARAM` reads `error.meta.name`.

# SQL query builder

## `builder-field-reads-refuse-unknown-columns`

In a callback of the `sql()` query builder, such as `select('x', (f) => …)` or `where((f, fns) => …)`, the field argument `f` now throws when the code reads a column it does not have:

- `f.<column>` that no table in the query has throws `ORM.COLUMN_UNKNOWN`. Its message names the column and the tables in the query. Correct the column name.
- `f.<table>.<column>` that the table does not have throws `ORM.COLUMN_UNKNOWN` naming the table. Correct the column name, or read it from the table that has it.
- `f.<column>` that more than one joined table has throws `ORM.COLUMN_AMBIGUOUS`. Its `fix` lists the reads to choose from; write `f.<table>.<column>`, as `f.users.id`, or `f['user-profiles'].id` for a table name that is not a JavaScript identifier.

Code that tested a column's presence on `f` needs a change:

- `f.x !== undefined` and `f.x ?? …` now throw instead of giving `undefined`. Test the name against the table's columns in the contract instead, as `Object.hasOwn(contract.storage.namespaces['public'].entries.table.users.columns, name)`.
- `name in f` and `Object.hasOwn(f, name)` do not work either: they are false even for a column the table has.
- Awaiting `f`, `JSON.stringify(f)` and test matchers such as `expect(f)` do not throw.

## `raw-returns-refuses-unregistered-codec`

`fns.raw`…`.returns(<codec id>)` in a `select` throws `RUNTIME.CODEC_DESCRIPTOR_MISSING` when the codec id is not one the client registers, usually because it is misspelt or because the extension that provides the codec is not in the client's stack. Correct the id, or add the extension. Only a single-value projection is checked: a list projection, `.returns({ codecId, many: { … } })`, is not checked when the query is built. A registered codec that needs type parameters, such as an enum codec, still gives the column no codec, as before.

## `operation-results-can-be-null`

PostgreSQL only. Type-check the project. Where the compiler reports that a selected operation's result can be null, decide what a missing value means, and say it where you read the row:

```ts
// embedding is an optional field
const [row] = await db.query(
  db.sql.public.post.select('distance', (f, fns) => fns.cosineDistance(f.embedding, vector)).build(),
);

// Before: compiled, and failed on a row with no embedding
row.distance.toFixed(2);

// After
row.distance?.toFixed(2) ?? 'no embedding';
```

- Do not silence the error with `!` or a cast: the value can be null. A filter such as `fns.ne(f.embedding, null)` removes those rows, but does not change the type; there, skip the row or throw when the value is null.
- PostGIS's `stDistance`, `stDistanceSphere` and `stDistanceMeters` can be null for every column, required or not, because a distance to an empty geometry is null.
- Where such a result goes into a place that takes no null, such as the text of `fns.websearchToTsquery(...)`, the update value of a required field, or your own function that takes a `nullable: false` expression, give it a value in SQL: ``fns.raw`coalesce(${fns.unaccent(f.nullableName)}, '')`.returns('pg/text@1')``.
- A required field of a variant that shares its base's table, such as `severity` of `Bug`, is typed as nullable in a callback, because its column is. So in `Task.variant('bug').where({ id }).updateAll((b, { fns }) => ({ flagged: fns.ilike(b.severity, '%x%') }))`, where `flagged` is a required field, the value is refused now. Write ``flagged: fns.raw`coalesce(${fns.ilike(b.severity, '%x%')}, false)`.returns('pg/bool@1')``, which also compiles when a later release types the field as required.

No query and no result changes. Apart from the three distances and such a variant's fields, a result over required fields keeps its type.

## `in-over-a-list-with-nulls-can-be-null`

Where the compiler reports a selected `fns.in(value, list)` or `fns.notIn(value, list)` over a list whose elements can be null, treat null as "not known": the value was not found, and the list holds a null. In a `where`, nothing changes.

# Clients, runtimes and middleware

## `client-runtime-is-queryable`

Type-check the project, including its tests, and fix each error that this change causes:

- **`db.runtime().close()`, or `close()` on the runtime `await db.connect(...)` returned.** Call `db.close()` on the client instead. Where a helper returns the runtime so its caller can close it later, return the client's `close` with it, such as `{ runtime, close: () => db.close() }`.
- **`runtime.prepare(declaration, callback)` on the client's runtime.** Call `db.prepare(declaration, callback)`. It takes the same arguments, and its statement runs on `db.runtime()`, a connection or a transaction as before.
- **`db.runtime().telemetry()`.** It is gone from the client's runtime. To see what each statement did, write a middleware (see the runtime reference of the `prisma-8` skill).
- **A variable, parameter or return type written `Runtime` that holds `db.runtime()` or what `db.connect(...)` returns.** Write `ClientRuntime`, imported from the same module as `Runtime`, such as `import type { ClientRuntime } from '@prisma/orm-postgres/family-runtime'`. Keep `Runtime` only for a runtime the code itself creates and closes.

Code that passes `db.runtime()` to a prepared statement's `query` or `execute`, to `withTransaction`, to `startActivityOn` or to `orm({ runtime })`, or that calls `db.runtime().connection()`, needs no change.

## `undefined-prepared-parameter`

Find where a prepared statement runs (`ps.query(target, params)` and its other run methods) with a parameter that may be `undefined`.

- **A value to write**, in a prepared insert or update. It used to be sent as `NULL`. Pass `null` to keep storing no value:

  ```ts
  // Before
  await insertUser.execute(db.runtime(), { email, bio });

  // After
  await insertUser.execute(db.runtime(), { email, bio: bio ?? null });
  ```

- **A value in a filter.** Pass a value. `null` is a value, not "no filter": it never removes the condition. If the filter is optional, prepare a second statement without the parameter, and run it when there is no value.

## `explicit-pool-binding-is-checked`

`postgres({ binding: { kind: 'pgPool', pool } })` and `supabase({ binding: { kind: 'pgPool', pool } })` throw `RUNTIME.BINDING_INVALID` when `pool` is not a `pg.Pool`, and `binding: { kind: 'pgClient', client }` when `client` is not a `pg.Client`. The check is the one the `pg` option already used:

- A pool must have the members `totalCount`, `idleCount` and `waitingCount`; a client must have `escapeIdentifier` and `escapeLiteral`.
- A client passed as `pool`, or a pool passed as `client`, is refused. To switch, change both the kind and the property, as `{ kind: 'pgClient', client }`.
- A test that passes a plain object as a pool needs a real `pg.Pool`, or a fake with those members.

## `lints-and-budgets-middleware-removed`

Remove these names from imports, each `lints(…)` and `budgets(…)` call, and each use of a value one of those calls returned, such as an entry in a `middleware` array. Remove a `middleware` option left empty, helpers that only built these middleware, and comments or README text that mention them or their settings.

Also remove `mode: 'permissive'` or `mode: 'strict'` from the client, unless a middleware of your own reads `ctx.mode`.

## `lint-and-budget-error-codes-removed`

Remove code that handles these codes, and code whose only purpose is to trigger them. Keep a query that used to trigger one, and keep handling of a code your own middleware raises.

## `select-all-intent-removed`

Remove `selectAllIntent` keys, reads and `.withSelectAllIntent(…)` calls.

## `supabase-admin-root-login-role`

No code change is required. Queries through `db.asServiceRole().supabase` (its `sql`, `orm`, `query` and `execute`) now run as the role the client logs in as, without switching to `service_role`. The rest of the `asServiceRole()` client still runs as `service_role`.

For every file matched by `detection` that uses `.supabase` from `asServiceRole()`, the login-role note below applies. For every file matched by `detection` that grants `service_role` privileges on an `auth` table only so that `.supabase` could read it, tell the user the grant is no longer needed, and leave it in place unless they ask to remove it.

If the application's database connection (its `DATABASE_URL`, or the `pg.Pool` it passes to `supabase()`) logs in as a role other than `postgres`, for example a role created for Prisma, `.supabase` reads of `auth.*` now run with that role's privileges. Supabase gives a new role none on `auth`, so unless that role was given privileges on the tables it reads, they now fail with `permission denied for table …`. Most `auth` and `storage` tables also have row-level security enabled, so a role without `BYPASSRLS` can now get fewer rows, with no error. Before, `.supabase` ran as `service_role`, which bypasses row-level security; `postgres` does too. Tell the user that `.supabase` reads `auth.*` with the project's `postgres` connection string.

Writes change too. On a Supabase project, creates, updates and deletes on `auth.*` through `.supabase` used to fail with `permission denied`; as `postgres` they now succeed. Look for code that relied on the refusal, and use `.supabase` for reads only. To manage users, prefer the Supabase Auth admin API.

# Command output and errors

For scripts, CI steps, and code that calls `prisma` or the control client.

## `dry-run-and-status-take-no-from`

A dry run answers "what will `db migrate` do on this database?", and `db migrate` always starts where the database is. With `--from`, the preview started from a contract the database might not be at, and with none of the data changes the database has had, so it could refuse a deploy that would succeed.

For each `db migrate --dry-run` or `migration status` that passes `--from`:

1. Remove `--from` and its value.
2. Make sure the command reaches the database you want to preview, with `--db <url>` or the config's `db.connection`. To preview a deploy, use a connection to that environment's database; a role that may read Prisma's own tables (on PostgreSQL, the schema `prisma`) and nothing else is enough, since the dry run writes nothing, takes none of the locks the run takes, and reads no application data. Run such a job only where the pull request's code is trusted, not on pull requests from forks, since code in the pull request can use the credential.
3. Keep `--to`. To preview the deploy of a ref, run `prisma db migrate --dry-run --to <ref> --db <url>`.

A preview without any database has no replacement: nothing offline knows which contract a database is at or which data changes it has had. In a pull request check that cannot reach production, leave the preview out; the deploy itself refuses before it applies any migration, for every reason the dry run gives except a database a Prisma 8 release candidate left behind. Replace a step that checked which migrations a new database would run (`migration status --from @empty`) with a look at `prisma migration graph`.

## `status-origin-given-unknown-removed`

Code that reads `migration status --json` and handles `origin: "given"` or `origin: "unknown"`, or a missing `state`, can drop those branches.

## `missing-driver-is-driver-required`

Code or scripts that handle `CONFIG.DB_CONNECTION_REQUIRED` with an empty `missingFlags` from `migration status`, `migration log` or `db migrate --dry-run`, to detect a config with a connection and no driver, handle `CONFIG.DRIVER_REQUIRED` instead. `CONFIG.DB_CONNECTION_REQUIRED` from these commands now always means no connection was given, and its `missingFlags` names `--db`.

## `ref-set-promotion-keeps-both-refs-invariants`

`prisma migration ref set production staging` gives `production` staging's contract and every invariant either ref requires. It used to keep only `production`'s invariants, so a deploy to `production` could skip a data change staging required. `production` keeps its own policies, and a hash or migration as the second argument keeps the ref's invariants as they were.

1. Find scripts and CI steps that promote one ref to another with `migration ref set <ref> <other-ref>`. Usually nothing needs to change: the target now also requires the other ref's data changes, which is what a promotion should carry. A script that reads the `--json` result with a schema that rejects unknown fields must accept the new `addedInvariants` array.
2. Find scripts that add or remove an id in a ref file's `invariants` by editing the JSON. Replace each with `prisma migration ref invariant add <ref> <id>...` or `prisma migration ref invariant delete <ref> <id>...`. `add` refuses an id no migration provides. If you just wrote the `dataTransform`, find its migration (`grep -rl '<id>' migrations/app/*/migration.ts`) and run it first: `node migrations/app/<dir>/migration.ts`, which writes the id into that migration's `migration.json`.

Every command that writes a ref now writes its invariants sorted, so the next write of a ref file may reorder them. The order has no meaning; commit the reordered file.

## `no-invariant-path-payload`

A ref names the contract a database must reach, and the data changes it must have had on the way. A data change is a `dataTransform` a migration runs, named by its `invariantId`. When no migration path from the database's contract to the ref's contract provides all of them, `db migrate`, its dry run and `migration status --to <ref>` now refuse with the same error. Only the last command of its fix differs. From `db migrate`, it is the `db migrate` that was run; from `migration status`, it is `db migrate --to <ref>`. The fix is to add one migration that provides the data changes. It no longer suggests changing the ref.

For code that reads the error's `meta`:

1. Read `missing` as the data changes no path provides. It no longer lists a data change that some path provides. Code that treated every entry in `missing` as unreachable needs no change. To get the data changes missing from the path `db migrate` takes, compute `required` minus the `invariants` of the edges in `structuralPath`.
2. Read `required` as the data changes the database's contract signature does not record. `db migrate` used to put every data change the ref lists there. For the full list, read the ref file's `invariants`.
3. Expect `spaceId` on every `NO_INVARIANT_PATH`, `app` for the application space. Code that took a missing `spaceId` to mean the application space should read the value instead.
4. Read `providedBy` (`[{ invariantId, migrations }]`) for the data changes a new migration must provide, each with the directory names of the migrations that provide it elsewhere. When `missing` is empty, `providedBy` names the data changes missing from the path `db migrate` takes.
5. The dry run's error now has the same fields as the run's. `meta.spaceId` and `meta.missing` are still there.

## `status-data-changes-pending`

Scripts that treat `Up to date` in `migration status` output as "nothing to deploy" keep working. For a database that still needs a data change, status no longer prints `Up to date`. Its pending count now matches what `db migrate --to <ref>` and its dry run would run. To act on it, run the command the status prints, `prisma db migrate --to <ref>`.

Code that reads `migration status --json` sees the same change. Where it used to see `spaces[].state: "up-to-date"` and no `pending` migrations, it now sees `state: "pending"`, and the data-only migrations are marked `status: "pending"`. A data-only migration the ledger records as applied can be `pending` again: `db migrate` runs it again when the ref requires a data change it provides and the database's contract signature does not record that data change. The `MIGRATION.MISSING_INVARIANTS` diagnostic names the data changes.

## `planner-warnings-have-own-codes`

For every file matched by `detection`, find code that reads the planner's warnings or conflicts from the `--json` envelope of `db init`, `db update` or `migration plan`, or from the control client.

- Code that picks warnings by `code === 'MIGRATION.PLANNER_WARNING'`: to take every warning, select the diagnostics whose `severity` is `"warn"`; to react to one, compare the code with its own, for example `MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY`.
- Code that reads a warning's `meta.kind`: read its `code` instead. `meta` keeps `refusedOperationClass`, `refusedStatement` and `leaveOut`.
- Code that compares the `kind` of a conflict in `MIGRATION.PLANNING_FAILED`'s `meta.conflicts`, or of a planner result's `conflicts` or `warnings`, with a name: compare it with the code instead. Where the table gives two codes for a name, the conflict's fields tell them apart: a conflict that carries `refusedOperationClass` is `MIGRATION.POLICY_VIOLATION`.

| Name before | Code now |
| --- | --- |
| `typeMismatch`, `nullabilityConflict`, `indexIncompatible`, `rlsPolicyIncompatible`, `foreignKeyConflict`, `missingButNonAdditive` | `MIGRATION.POLICY_VIOLATION` when the conflict carries `refusedOperationClass`; otherwise `MIGRATION.CHANGE_CANNOT_BE_PLANNED`, except that `nullabilityConflict` with `meta.valueObjectField` is `MIGRATION.REQUIRED_FIELD_NOT_FILLED` |
| `unsupportedOperation` | `MIGRATION.CHANGE_CANNOT_BE_PLANNED`; `MIGRATION.CONTRACT_SPACE_VIOLATION` for a name reserved for Prisma's own storage; `MIGRATION.POLICY_VIOLATION` when the policy leaves out `additive` or the conflict carries `refusedOperationClass` |
| `policy-violation` (MongoDB) | `MIGRATION.POLICY_VIOLATION`; `MIGRATION.CHANGE_CANNOT_BE_PLANNED` for a collection option MongoDB cannot change |
| `fieldFillRefused`, `fieldRemovalRefused`, `typeChangeRefused` | `MIGRATION.CHANGE_CANNOT_BE_PLANNED` |
| `controlPolicySuppressedCall` | `MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY` |
| `tableNameCaseChanged` | `MIGRATION.TABLE_NAME_CASE_CHANGED` |
| `statementRefused` | `MIGRATION.STATEMENT_REFUSED`; `MIGRATION.POLICY_VIOLATION` when the conflict carries `refusedOperationClass` |
| `documentsNotRewritten` | `MIGRATION.DOCUMENTS_NOT_REWRITTEN` |
| `requiredFieldNotFilled` | `MIGRATION.REQUIRED_FIELD_NOT_FILLED` |

`migration plan` with no earlier contract and nothing to create used to fail with `MIGRATION.PLANNING_FAILED`, whose message was `Migration planning failed`, whose `why` was `This contract describes nothing migration plan can create, so there is no first migration to plan.`, whose `fix` was the advice to run `prisma migration new`, and whose `meta.conflicts` held one conflict of kind `nothingToCreate`. It now fails with its own code, `MIGRATION.NOTHING_TO_CREATE`, at the same exit code: its message is that sentence, its `why` is the advice to run `prisma migration new`, and it has no `fix` and no `meta.conflicts`. Code that looked for that conflict compares the error's `code` instead, and code that read the advice from `fix` reads `why`.

The detection also matches these names where they mean something else; change only the comparisons described above.

```ts
// before
const warnings = envelope.diagnostics.filter((d) => d.code === 'MIGRATION.PLANNER_WARNING');
const suppressed = warnings.filter((d) => d.meta?.kind === 'controlPolicySuppressedCall');
// after
const warnings = envelope.diagnostics.filter((d) => d.severity === 'warn');
const suppressed = warnings.filter((d) => d.code === 'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY');
```

## `init-warnings-have-own-codes`

For every file matched by `detection`, find code that reads `CLI.INIT_WARNING` or `CLI.INIT_NOTE` from the `diagnostics` of `prisma orm init --json`.

- To take every warning, as before, select the diagnostics whose `severity` is `"warn"`; to take every note, those whose `severity` is `"info"`.
- To react to one warning, compare with its own code. The [error reference](https://www.prisma.io/docs/orm/reference/error-reference) lists each one; they all begin `CLI.INIT_`. For example, `.env` left untouched is `CLI.INIT_ENV_FILE_KEPT`, a pnpm catalog that pins a package init installs is `CLI.INIT_PNPM_CATALOG_OVERRIDE`, a probe that could not tell the server version is `CLI.INIT_PROBE_FAILED` with `severity` `"warn"`, and the note that init merged `tsconfig.json` is `CLI.INIT_TSCONFIG_UPDATED`.

```ts
// before
const warnings = envelope.diagnostics.filter((d) => d.code === 'CLI.INIT_WARNING');
// after
const warnings = envelope.diagnostics.filter((d) => d.severity === 'warn');
```

## `ledger-read-failed-code`

For every file matched by `detection`:

1. Find code that handles `CONTRACT.SIGNATURE_READ_FAILED` from a command or call that reads the ledger: `prisma migration status`, `prisma migration log`, `prisma db migrate`, `prisma db verify`, or the control client's `readLedger`, `migrate` or `dbVerify`. (`db verify` reads the ledger of Prisma's own contract space when it checks where that space is.)
2. Make it also handle `CONTRACT.LEDGER_READ_FAILED`, which these now raise when the read of the ledger fails.
3. Keep the `CONTRACT.SIGNATURE_READ_FAILED` case: a read of the contract signature still raises it.
4. Leave handlers for these three as they are; they pass through unchanged and keep their code:
   - a Prisma error with a code of its own, such as `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`;
   - a driver error whose code begins `DRIVER.`;
   - an internal error Prisma raises when its own code is wrong (`InvariantError`).

   Any other failure, including an ordinary `TypeError` or a plain driver error with a code such as `ECONNRESET`, gets the new code.

For example, a script that reads the `--json` envelope of `prisma migration status`:

```ts
// before
if (envelope.error?.code === 'CONTRACT.SIGNATURE_READ_FAILED') {
  reportUnreadable(envelope.error);
}
// after
if (
  envelope.error?.code === 'CONTRACT.SIGNATURE_READ_FAILED' ||
  envelope.error?.code === 'CONTRACT.LEDGER_READ_FAILED'
) {
  reportUnreadable(envelope.error);
}
```

Where the code compares `meta.spaceId` with `"*"` for this error, test that `meta.spaceId` is absent instead.

## `control-api-migrate-signature`

For every file matched by `detection` that reads the value a successful `migrate` call of the control client returns (`ControlClient.migrate`, whose success is `MigrateSuccess`), replace the field `signatureHash` with `signature.storageHash`:

- a property read, `result.signatureHash`, becomes `result.signature.storageHash`;
- a destructuring, `const { signatureHash } = result`, becomes `const { signature: { storageHash: signatureHash } } = result`;
- an object written in the shape of a `MigrateSuccess`, such as a test double, writes `signature: { storageHash: <hash> }` in place of `signatureHash: <hash>`.

Leave every other `signatureHash` as it is: the name is common, and this change renames only the field of the `migrate` result. The `--json` result of `prisma db migrate` already wrote `signature: { storageHash }` and does not change.

## `error-links-name-the-entry`

Where your code or tests compare an error's `docsUrl` with `https://www.prisma.io/docs/orm/reference/error-reference/<CODE>`, compare it with `https://www.prisma.io/docs/orm/reference/error-reference#<CODE>` for links Prisma ORM sets itself, or match only the code. Both forms open the same entry.

## `ci-notice-wording`

Where a script matches the text of the `MIGRATION.REF_NOT_ADVANCED_IN_CI` notice, match the code `MIGRATION.REF_NOT_ADVANCED_IN_CI` instead.

## `contract-infer-lists-capabilities`

No change for an existing project.

# Deploy and sign every database

The new capability keys change what a database's contract signature records (its `profile_hash`), so `prisma db verify` fails with "The database is signed for other capabilities" until the database is signed again. A project whose `storageHash` and `profileHash` both stayed the same, and that uses no extension with a contract of its own, deploys as usual and skips this section, as every MongoDB project does. You usually cannot reach production: tell the user what to run.

**Signing also affects checkouts that are still on `8.0.0-rc.29`,** such as open branches whose CI checks one shared database. Once this release has signed that database, their `prisma db verify` fails. Their `db migrate` and `migration status` still work, but if this upgrade applied a migration there, their `db migrate` fails too. Merge the upgrade into each branch, or give its CI a database of its own. Do not run `prisma db sign` or `prisma db update` from the old checkout, although its errors suggest them: both sign the database back, so that `db verify` fails on this release, and `db update` also undoes what the upgrade changed there, such as a new check constraint.

- **If you revert the upgrade,** signing back is right, whether or not it applied a migration to that database: in that deploy, run `prisma db sign --no-advance-ref` of `8.0.0-rc.29` before its `db migrate` and `db verify`. Add `--force` where the database's change policy permits only migrations. The database keeps what the upgrade changed there, such as a new check constraint.
- **An open branch that adds a migration** must run `prisma contract emit` again after it takes in the upgrade, and commit the snapshot that changes. Otherwise `prisma db sign <ref>` signs the old keys, and `db verify` fails.

Which commands to run depends on how the project changes its databases:

- **It has no migrations** (`migrations/app/` holds only `refs/`, or does not exist): run `prisma db update` against each database. Where the upgrade changed storage, ask the user before you run it against production. It makes the storage changes and signs the application's contract for the new keys. Do not run `db migrate`, which refuses with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. If an extension in `prisma.config.ts` has tables of its own, its signature still records the old keys. Nothing fails because of that: `prisma db verify` passes, and running clients log nothing. To update it too, run `prisma db sign --no-advance-ref` after `prisma db update`; for Supabase, read the note below first. Skip the rest of this section, except that note.
- **Another tool migrates the database,** such as Prisma 7: run only `prisma db sign --no-advance-ref`, once that tool's migrations have run. Do not run `prisma db update`. The point on `--force` below applies.
- **It keeps migrations:** in the deploy of the release that upgrades Prisma, run these in this order:

```sh
prisma db migrate
prisma db sign --no-advance-ref
```

- **Migrate first.** `db sign` checks the database against the new contract, so before the planned migration it fails for `"app"` with `MIGRATION.SIGN_SPACES_NOT_SIGNED` and `CONTRACT.SCHEMA_VERIFICATION_FAILED`. Do not run the `prisma db update` it suggests: run `prisma db migrate`, then sign. Where the schema happens to match, it signs the database past a migration that then never runs.
- **Sign even when `db migrate` ran.** `db migrate` records the new keys only for a contract it applies a migration to. One `db sign` covers the application, every extension and every entry in this guide. Where there is nothing left to sign, it changes nothing.
- Add `--force` to `db sign` where the database's change policy permits only migrations (usually production). It overrides only that refusal; the schema is still checked. Ask the user before running it against production yourself.
- If the deploy names a ref, such as `prisma db migrate --to production`, sign for the same one: `prisma db sign production --no-advance-ref`.
- Run both from a checkout of the deployed commit. `--no-advance-ref` keeps the checkout unchanged.
- **A new, empty database** needs only `db migrate`. The `db sign` after it does no harm, so one script can serve both.
- Until a database is signed, running clients log one `CONTRACT.SIGNATURE_MISMATCH` warning each; queries still run.

**On a Supabase project, `prisma db sign` can end with an error although it did what this upgrade needs.** Supabase's extension for Prisma describes the tables Supabase owns, such as those in `storage`, as an older Supabase version made them, so on a current hosted project some differ. 8.0.0-rc.29 does the same. The command then exits with code 2 and prints, with a number that can differ:

```text
✘ [MIGRATION.SIGN_SPACES_NOT_SIGNED] Database schema does not satisfy contract for space "supabase"; signed "app"
✘ [CONTRACT.SCHEMA_VERIFICATION_FAILED] Database schema does not satisfy contract (37 failures)
```

- **`signed "app"` means that the application's signature is up to date.** That is all this upgrade needs, and running clients stop logging the warning. If the message does not say that `"app"` was signed, or names another space than `"supabase"`, it is a different error: fix that one.
- **Leave the listed differences alone.** They are in tables Supabase owns. Do not change those tables, and do not run the `prisma db update` the error suggests.
- **A deploy script that stops on an error** has to allow for this one, and only when the error names no space but `"supabase"` before `signed`, and names `"app"` after it.
- `prisma db verify` fails with `CONTRACT.SCHEMA_VERIFICATION_FAILED` for the same differences, before and after the upgrade.
- A project with no migrations does not need `db sign`: `prisma db update` has signed the application.
- Where the Supabase tables match, there is no error, and the same `prisma db sign --no-advance-ref` also updates the extension's record.

Do the same for each development and test database that is not created anew. After every database is deployed, `prisma db verify` passes, except for the Supabase differences above; then remove the `db sign` line.
