---
from: "8.0.0-rc.28"
to: "8.0.0-rc.29"
changes:
  - id: other-sql-oldest-supported-version-enforced
    summary: |
      `prisma db sign`, `db verify`, `db migrate`, `db update` and `db init` now refuse a database older than the oldest version Prisma supports: MySQL 8.4, MariaDB 10.11, SQLite 3.38. Every MySQL 8.0 to 8.3 server is refused, and so is a MySQL-compatible server that reports a MySQL 8.0 version, such as Aurora MySQL 3 or TiDB, and a server behind ProxySQL when ProxySQL answers `SELECT VERSION()` itself. No Prisma setting relaxes the check. Check every database's version before any other change; on an older database, stay on the release you are on.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:mysql|mariadb|sqlite)/config[''"]'
  - id: mysql-prisma-tables-renamed
    summary: |
      On MySQL and MariaDB, Prisma's own tables `_prisma_marker` and `_prisma_ledger` are replaced by `prisma_signatures` (one row per contract space: `space`, `core_hash`, `profile_hash`, `invariants`, `signed_at`), `prisma_config` (at most one row, the database's policies in `policies`) and `prisma_ledger`. The first `db migrate`, `db update`, `db init` or `db sign` of this release migrates the Prisma contract space from its earlier contract to this release's: it copies the rows and drops the old tables, unless something in the database depends on them, which stops it first. Queries, scripts and project docs that name `_prisma_marker` or `_prisma_ledger` name the new tables instead.
    detection:
      glob: "**/*"
      matches:
        - '\b_prisma_(?:marker|ledger)\b'
  - id: mongo-prisma-collections-renamed
    summary: |
      On MongoDB, Prisma's own collection `_prisma_migrations` is replaced by `prisma_signatures` (one document per contract space: `_id` is the space, with `storageHash`, `profileHash`, `invariants`, `updatedAt`), `prisma_config` (at most one document, `_id: 1`, the database's policies in `policies`) and `prisma_ledger` (one document per applied migration). The first `db migrate`, `db update`, `db init` or `db sign` of this release migrates the Prisma contract space from its earlier contract to this release's: it copies the documents and drops `_prisma_migrations`. Code, scripts and project docs that read `_prisma_migrations` read the new collections instead.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-mongo"'
  - id: engine-pin-moves-to-0-12-2
    summary: |
      The toolchain now requires `@prisma/cli-engine@0.12.2` (up from 0.10.4 in the last release, or 0.11.0, 0.12.0 or 0.12.1 in a development build). A project that depends on `@prisma/cli-engine` itself and uses it with the ORM toolchain must move to `0.12.2`; a pin no package uses with the toolchain can stay, as listed below.
    detection:
      glob: "**/{package.json,pnpm-workspace.yaml}"
      matches:
        - '(?<![\s\S])(?:(?=\s*\{)(?=[\s\S]*(?:"@prisma/orm-[a-z-]+"\s*:|"(?:overrides|resolutions)"\s*:\s*\{(?:[^{}]|\{[^{}]*\})*?(?:\{[^{}]*?)?@prisma/cli-engine(?:@[^"\s]*)?"\s*:))|(?!\s*\{))[\s\S]*@prisma/cli-engine(?:@[^''"\s:]*)?[''"]?\s*:(?!\s*[''"]?0\.12\.2[''"]?\s*(?:[,}\r\n#]|$))'
  - id: psl-namespace-unbound-spelling
    summary: |
      PSL reads only `namespace unbound { … }` as the late-binding namespace. `namespace __unbound__ { … }`, which it read as the same namespace, is now an ordinary namespace named `__unbound__`: on PostgreSQL it declares a schema of that name, and SQLite, MySQL, MariaDB and MongoDB refuse it, as they refuse every namespace block. Rename each `namespace __unbound__` block to `namespace unbound`, and each type qualified as `__unbound__.Name` to `unbound.Name`, before you emit the contract with this release.
    detection:
      glob: "**/*.prisma"
      matches:
        - '\bnamespace\s+__unbound__\b'
        - '\b__unbound__\.[A-Za-z_]'
  - id: unbound-namespace-id
    summary: |
      The late-binding namespace, whose database or schema comes from the connection, has the id `unbound` in every file Prisma writes; until now `contract.json`, `contract.d.ts` and a migration's operations called it `__unbound__`. Every model on SQLite, MySQL, MariaDB and MongoDB is in it, and so is everything PSL declares in `namespace unbound { … }` on PostgreSQL, so the storage hash of every such contract changes, and with it the snapshot directories, the migrations and the refs that name it. Before upgrading, deploy every pending migration to every database. Then, in a release of your own app that upgrades Prisma and every extension and adds no migration that changes the database, run the colocated script, which renames the id and rewrites every hash in the project's stored files, run `prisma contract emit`, and rename `__unbound__` to `unbound` in your code, such as `FieldOutputTypes['__unbound__']`, `FieldInputTypes['__unbound__']` and `db.enums.__unbound__`. In that release's deploy, run `prisma db sign --no-advance-ref` and then `prisma db migrate` against every database that existed before it.
    detection:
      glob: "**/*.{json,ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '__unbound__'
    script: ./scripts/unbound-namespace-id/unbound-namespace-id.ts
  - id: other-sql-contract-lists-required-capabilities
    summary: |
      A MySQL, MariaDB or SQLite contract now lists every capability it requires, in its own source, and the list is required. A Prisma schema writes it in a `capabilities` block: `capabilities { +mysql8_4 +mysqlDriver }`, one entry per line. A TypeScript contract writes it in `defineContract`: `defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, ...)`, with the lists imported beside `defineContract`. MariaDB's lists are `mariadb10_11` and `mariadbDriver`, SQLite's `sqlite3_38` and `sqliteDriver`. A Prisma schema's list may instead be written in the config, as `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }`, but not in both places. A TypeScript contract without the list is a type error; a contract with no list anywhere is refused when it is read. Then run `prisma contract emit` and commit what it writes. Each database that existed before is signed again with `prisma db sign --no-advance-ref`, in the deploy that `unbound-namespace-id` describes.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:mysql|mariadb|sqlite)/(?:config|contract-builder)[''"]'
  - id: other-sql-hand-built-config-lists-capabilities
    summary: |
      A config that builds a MySQL, MariaDB or SQLite contract source with `prismaContract(path, options)` from `@prisma/orm-family-sql/contract-psl/provider`, rather than through the database's `defineConfig`, passes `requiredCapabilities` in its options, imported from the database's `/config`. Without it the contract requires nothing: nothing adds the adapter's list any more.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprismaContract\s*\('
  - id: other-sql-adapter-capability-exports-removed
    summary: |
      `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed. Replace a spread of one with the database version's list and the driver's, such as `[...mysql8_4, ...mysqlDriver]`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:mysql|mariadb|sqlite)AdapterCapabilities\b'
  - id: other-sql-capability-keys-removed
    summary: |
      MySQL, MariaDB and SQLite contracts no longer list `db.limit`, `db.orderBy`, `db.foreignKeys` or `db.enums`. Nothing read them as capabilities. Remove them from any list written by hand in TypeScript. Never edit `contract.json` by hand: `prisma contract emit` removes them from it. The client's `db.enums` accessor is unrelated and unchanged.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,json}"
      matches:
        - '[''"]db\.(?:limit|orderBy|foreignKeys|enums)[''"]'
  - id: psl-decimal-reads-a-bignumber
    summary: |
      On PostgreSQL, MySQL, MariaDB and MongoDB, a `Decimal` field written without `as` now reads and writes a `BigNumber` from `bignumber.js` where it read and wrote decimal text, such as `"12.50"`. The column, or the BSON type, and the stored values do not change. To keep reading text, write `Decimal(as: string)`, keeping the other arguments; to take the new value, pass and read `BigNumber` values, imported from the target's package. A Prisma 7 PostgreSQL schema read with `prisma7Schema` and a Prisma 6 MongoDB schema read with `prisma6Schema` read their `Decimal` fields as a `BigNumber` too. SQLite is not affected.
    detection:
      glob: "**/*.prisma"
      matches:
        - '(?:\n[ \t]*|\{[ \t]*)[A-Za-z_]\w*[ \t]+(?:=[ \t]*)?Decimal(?![\w$])(?![ \t]*\{)(?!\([^)]*(?<![\w$])as[ \t]*:)'
  - id: ts-decimal-reads-a-bignumber
    summary: |
      In a TypeScript contract on PostgreSQL, MySQL, MariaDB or MongoDB, `type.Decimal(...)` now reads and writes a `BigNumber`. To keep reading decimal text, call `type.Decimal({ as: 'string', ... })` with the other options; to take the new value, pass and read `BigNumber` values.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?<![\w$])type\.Decimal\((?![^)]*(?<![\w$])as[ \t]*:)'
  - id: contract-types-list-the-bignumber-aggregates
    summary: |
      The `contract.d.ts` that `prisma contract emit` writes for a PostgreSQL, MySQL or MariaDB contract now lists the aggregate results of the new `BigNumber` codecs, whether or not the contract has a `Decimal` field. Re-emit each contract; `contract.json` and its hashes do not change unless a field is a `Decimal` without `as`.
    detection:
      glob: "**/contract.d.ts"
      matches:
        - "(?<![\\s\\S])(?![\\s\\S]*-bignumber@1')[\\s\\S]*readonly '(?:pg/numeric|mysql/decimal)@1'"
  - id: query-operations-by-codec
    summary: |
      An emitted `contract.d.ts` now joins the query operations of the target and each extension with `|`, one record for each package, where it joined them with `&`. Run `prisma contract emit` again so the file has the new form. A file emitted earlier keeps compiling while no two packages give an operation one name, which was the only case it supported. Migration snapshots need no change.
    detection:
      glob: "**/contract.d.ts"
      matches:
        - 'export type QueryOperationTypes =[^;]*&'
  - id: re-emit-for-numeric-operations
    summary: |
      The SQL query builder's `fns` gains `add`, `subtract`, `multiply` and `divide` on every SQL database, and `integerDivide` on SQLite, MySQL and MariaDB. A Postgres contract has their types without being emitted again. A SQLite, MySQL or MariaDB contract gets them when its `contract.d.ts` is emitted again, so run `prisma contract emit` for it. No application code changes.
    detection:
      glob: "**/contract.d.ts"
      matches:
        - 'export type QueryOperationTypes = Record<string, never>'
  - id: postgres-postcheck-create-index-ordering
    summary: |
      On PostgreSQL, the check that runs after `createIndex` also checks the sort direction and the nulls placement of each column of the index. An `ops.json` written before this change keeps its old check, which compares only the names of the columns, so the runner can find it already true for an index of the same name and columns with another ordering, and then skip the operation. Run `migration.ts` again for each migration that is not applied yet.
    detection:
      glob: "**/ops.json"
      matches:
        - '"description": "create index \\"(?:[^"\\]|\\.)*?\\"",(?:(?!"postcheck")[\s\S])*?"postcheck": \[\s*\{\s*"description": "verify index \\"(?:[^"\\]|\\.)*?\\" exists on \\"(?:[^"\\]|\\.)*?\\" with the planned definition",\s*"sql": "(?!(?:[^"\\]|\\.)*indoption)(?:[^"\\]|\\.)*key_attribute'
  - id: mongo-check-paths-cross-arrays
    summary: |
      On MongoDB, a migration check whose field path passes through an array now looks into the array's elements, as a MongoDB query does, where before it found nothing. Only checks written by hand in a project's `migration.ts` can be affected.
    detection:
      glob: "**/migrations/**/ops.json"
      matches:
        - '"kind": "field"'
  - id: orm-update-first-delete-first
    summary: |
      The ORM write that changes the first matching row is `updateFirst()`, and the one that removes it is `deleteFirst()`. They were `update()` and `delete()`. This applies to a collection of the SQL ORM client and of the MongoDB ORM (`db.orm...`), and to the parameter of a relation callback in the SQL ORM client. The old names are gone. The SQL query builder's `update()` and `delete()` (`db.sql...`) keep their names. The detection matches `.update(` and `.delete(` calls, with or without space before the `(` and also in the optional form `.update?.(`, and `['update']` and `['delete']` lookups, so it also matches code that needs no change.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\.(?:update|delete)\s*(?:\?\.\s*)?\('
        - '\[\s*[''"`](?:update|delete)[''"`]\s*\]'
  - id: orm-update-one-type-argument
    summary: |
      `updateFirst` on an ORM collection has a second type parameter, so a call with one explicit type argument, such as `updateFirst<typeof posts>(...)`, no longer compiles. Remove the type argument.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\.update(?:First)?<'
  - id: orm-update-first-parameter-field
    summary: |
      A type that reads a field from the first parameter of `updateFirst`, such as `Parameters<Db['public']['Post']['updateFirst']>[0]['comments']`, no longer compiles. Write `MutationUpdateInput<Contract, 'Post'>['comments']`. For a scalar field, write `ScalarUpdateInput<Contract, 'Post'>['title']`, which has the type the parameter's field had; `MutationUpdateInput<Contract, 'Post'>['title']` now also includes `Expression`. In code generic over the model, read a relation callback's mutator with `... extends (mutator: infer P) => unknown ? P : never` instead of `Parameters<NonNullable<MutationUpdateInput<C, M>[R]>>`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - 'Parameters<[^>]*update[^>]*>\[0\]\['
        - 'Parameters<NonNullable<MutationUpdateInput<'
  - id: orm-update-function-on-model-without-relations
    summary: |
      On a model without relations, a function passed to `updateFirst` compiled as the object form and the call changed nothing; it is now the callback form, and the values it returns are written. An object held in a variable with no field of the model and a key that is not a field compiled and failed with `ORM.FIELD_UNKNOWN`; it no longer compiles. Do not edit such a call: report it to the user, say what it did before and what it does now, and ask.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\.update(?:First)?\(\s*(?:async\s+)?(?:\([^()]*\)|[\w$]+)\s*=>(?!\s*\[)'
        - '\.update(?:First)?\(\s*(?:async\s+)?function\b'
        - '\.update(?:First)?\(\s*[\w$.]+\s*\)(?!\s*\.digest\()'
  - id: orm-update-callback-list-expression-for-scalar-field
    summary: |
      In the callback of `updateFirst`, `updateAll` and `updateAndCount`, an expression whose type is a list (`many: true`) set to a field that is not a list no longer compiles; the database refused that statement before. The type error finds it. Do not edit such a call: report it to the user and ask which value was meant.
  - id: orm-update-input-scalar-field-expression
    summary: |
      A scalar field of `MutationUpdateInput`, such as `MutationUpdateInput<Contract, 'Post'>['title']`, now also has the type `Expression`, so code that reads it as a plain value, or passes a `MutationUpdateInput` value as the `update` part of `upsert`, no longer compiles. Use `ScalarUpdateInput<Contract, 'Post'>`, which has the plain field types.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - 'MutationUpdateInput<'
  - id: relation-update-callback
    summary: |
      A relation's nested `updateFirst` and `updateAll` take a callback that returns the values to set. `updateFirst` is the name `orm-update-first-delete-first` gives `update`, so the code may still say `update`. `updateFirst` on a relation the record holds the key for, such as `Post.author`, and `updateFirst` and `updateAll` on a many-to-many relation used to accept any function and update nothing; such a function is now the callback, so its result is checked and written. Remove a call whose function does not return an object, such as `author.updateFirst(() => 1)`, which no longer compiles. Do not edit a call whose function returns an object other than `{}`, which now writes where it wrote nothing: report it to the user and ask. A scalar field read from the `data` member of an `updateFirst` or `updateAll` descriptor also has the type `Expression`: report code that reads it as a plain value to the user.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.update(?:First|All)?\(\s*(?:async\s+)?(?:function\b|(?:<[^>]*>\s*)?\([^)]*\)\s*(?::[^=]*)?=>|[\w$]+\s*=>)'
        - '\.update(?:First|All)?\(\s*[\w$.]+\s*\)'
  - id: field-comparison-is-a-condition
    summary: |
      A comparison on a field of the ORM's model accessor, such as `p.views.gt(100)`, returns an expression of the contract's boolean codec, not a syntax-tree node; a node method or member read on it no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\.(?:eq|neq|gt|gte|lt|lte|like|in|notIn|isNull|isNotNull)\([^()]*\)\s*\.(?:not\(|kind\b|left\b|right\b|op\b|expr\b|accept\(|rewrite\()'
  - id: and-or-not-return-conditions
    summary: |
      `and`, `or` and `not` from `@prisma/orm-family-sql/orm-client` return an expression when every operand is typed as an expression, and a node or an expression when the operands are a spread or typed `Condition<Contract>`; `AndExpr`, `OrExpr` and node methods or members on such a result no longer compile.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(?:and|or|not)\((?:[^()]|\([^()]*\))*\)\s*\.(?:not\(|exprs\b|kind\b|expr\b)'
        - '\b(?:AndExpr|OrExpr)\b'
        - '\bParameters<typeof (?:and|or)>'
  - id: condition-takes-the-contract
    summary: |
      `Condition` and `WhereCallbackResult` from `@prisma/orm-family-sql/orm-client` take the contract, as `Condition<Contract>`; a use without a type argument no longer compiles.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<!\b(?:import|export)\s+(?:type\s+)?\{[^}]*)\b(?:Condition|WhereCallbackResult)\b(?!\s*<)'
  - id: where-takes-only-boolean-conditions
    summary: |
      A `where` callback, the filter callback of `first` and `firstOrThrow`, the predicate of `some`, `every`, `none` and `count`, the `where` of a fragment body and the `where` of a nested relation write return a syntax-tree node or an expression of the contract's boolean codec; an expression of another codec, such as a text field, does not compile.
  - id: fns-and-or-typed-by-comparisons
    summary: |
      `fns.and` and `fns.or` count a field comparison among their operands with the comparison's own nullability, so their result may be typed not nullable.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\bfns\.(?:and|or)\('
  - id: mongo-orm-select-narrows-every-row
    summary: |
      In the MongoDB ORM, a collection after `select(...)` now has one row type: only the selected fields, and `_id` only when it is selected. Reads already returned only those fields at run time; their types now say so, and `create`, `createAll`, `updateFirst`, `deleteFirst` and `upsert` after `select(...)` now also return only the selected fields, where they returned the whole document. Reading an unselected field of such a row is a type error, and a collection after `select(...)` is no longer assignable to the plain collection type.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-mongo)[\s\S]*\.select\('
  - id: mongo-orm-variant-updates-take-variant-fields
    summary: |
      In the MongoDB ORM, `updateFirst`, `updateAll`, `updateAndCount` and `upsert` on a collection narrowed with `variant(...)` now accept the variant's own fields, by object and in an update callback. A `// @ts-expect-error` written to set such a field is now unused, which TypeScript reports as an error: remove it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*\.variant\()(?=[\s\S]*@prisma/orm-mongo)[\s\S]*@ts-expect-error'
  - id: mongo-query-builder-find-and-modify-decodes
    summary: |
      In the MongoDB query builder, the document `findOneAndUpdate()` and `findOneAndDelete()` return is now decoded as a read's rows are: `_id` and every other `ObjectId` field is a hex string, not an `ObjectId`, and each field has the value its codec reads, as the row type already said.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-mongo)[\s\S]*(?<![\w$])findOneAnd(?:Update|Delete)\('
  - id: mongo-query-builder-to-object-id
    summary: |
      In the MongoDB query builder, `fn.toObjectId(...)` no longer throws, and its result is typed as an `ObjectId` field (`mongo/objectId@1`), not as a field of its argument's type.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\w$])fn\.toObjectId\('
  - id: mongo-query-builder-operators-take-bson-scalars
    summary: |
      In the MongoDB query builder, the filter operators (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `nin`) and the update operators (`set`, `min`, `max`, `push`, `addToSet`, `pull`, `pullAll`, `setOnInsert`) now take a BSON scalar such as an `ObjectId` directly as the operand. A BSON scalar inside an array or document operand, such as `f.refs.set([id])`, still needs a `MongoParamRef`; the lists of `in`, `nin` and `pullAll` are the exception and take one directly. A `MongoParamRef` written only to pass one still works.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-mongo)[\s\S]*(?<![\w$])MongoParamRef(?![\w$])'
  - id: mongo-query-builder-unknown-root-message
    summary: |
      The `ORM.MODEL_UNKNOWN` error that the MongoDB query builder's `from(name)`, and `from(name)` inside `lookup()`, raise for a name the contract has no root for now reads `from(): the contract has no root "<name>". A root is a model's name on the ORM client, such as "users" in db.orm.users. Roots: <roots>`, and its `meta` is `{ root }`. Code that matches the old text, `Unknown root: "<name>". Valid roots: ...` or `lookup() unknown root: ...`, must match the new text or the code.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap}"
      matches:
        - '[Uu]nknown root|Valid roots'
  - id: scalars-and-shape-from-components-runtime
    summary: |
      `Scalars` and `Shape` are no longer exported from a facade's `family-contract/types` (`family-contract` on MongoDB) or `contract-types` paths, nor from the SQL and MongoDB family packages' `contract` paths. Import them from your facade's `components/runtime`, such as `@prisma/orm-postgres/components/runtime`; the types do not change.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb)/family-contract/types['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb)/family-contract/types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\(\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb)/family-contract/types['\"`]\\s*\\)\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])"
        - "export\\s+(?:type\\s+)?\\*\\s*(?:as\\s+[\\w$]+\\s+)?from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb)/family-contract/types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-mongo/family-contract['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-mongo/family-contract['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\(\\s*['\"`]@prisma/orm-mongo/family-contract['\"`]\\s*\\)\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])"
        - "export\\s+(?:type\\s+)?\\*\\s*(?:as\\s+[\\w$]+\\s+)?from\\s*['\"`]@prisma/orm-mongo/family-contract['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/contract-types['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/contract-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\(\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/contract-types['\"`]\\s*\\)\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])"
        - "export\\s+(?:type\\s+)?\\*\\s*(?:as\\s+[\\w$]+\\s+)?from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/contract-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-sql/contract(?:/types)?['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-sql/contract(?:/types)?['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\(\\s*['\"`]@prisma/orm-family-sql/contract(?:/types)?['\"`]\\s*\\)\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])"
        - "export\\s+(?:type\\s+)?\\*\\s*(?:as\\s+[\\w$]+\\s+)?from\\s*['\"`]@prisma/orm-family-sql/contract(?:/types)?['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-mongo/contract['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-mongo/contract['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\(\\s*['\"`]@prisma/orm-family-mongo/contract['\"`]\\s*\\)\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])"
        - "export\\s+(?:type\\s+)?\\*\\s*(?:as\\s+[\\w$]+\\s+)?from\\s*['\"`]@prisma/orm-family-mongo/contract['\"`]"
  - id: names-re-exported-from-another-package
    summary: |
      Some paths of each database's facade forward a platform path whole, and that platform path no longer passes on names another package owns, so the facade's path loses them too. Most stay published on another path of the facade, with the same declaration, mainly `components/runtime`; the few that no facade path publishes are not part of what an application uses. `@prisma/orm-extension-supabase/runtime` no longer exports `IsolationLevel`; import it from `@prisma/orm-postgres/runtime`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RelationNamesOf|BsonInputValue|BsonScalar|BsonValue|ShapeSpec)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mongo)/contract-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/contract-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family-contract/types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mongo)/family-contract['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family-runtime['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RuntimeTargetInstance)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mongo)/family-runtime['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family/control['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ContractSpaceHeadRef)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mongo|mysql|postgres|sqlite)/migration-tools/spaces['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SimplifyDeep)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mongo)/orm['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/relational-core/ast['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:sqlite)/target/codec-ids['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mysql|postgres)/target/codec-ids['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:mongo)/target/codec-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:IsolationLevel)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-extension-supabase/runtime['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mongo)/contract-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RelationNamesOf|BsonInputValue|BsonScalar|BsonValue|ShapeSpec)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RelationNamesOf|BsonInputValue|BsonScalar|BsonValue|ShapeSpec)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RelationNamesOf|BsonInputValue|BsonScalar|BsonValue|ShapeSpec)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/contract-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RelationNamesOf|ShapeSpec)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RelationNamesOf|ShapeSpec)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family-contract/types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RelationNamesOf|ShapeSpec)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RelationNamesOf|ShapeSpec)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mongo)/family-contract['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RelationNamesOf|ShapeSpec)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RelationNamesOf|ShapeSpec)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family-runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mongo)/family-runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RuntimeTargetInstance)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RuntimeTargetInstance)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RuntimeTargetInstance)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/family/control['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mongo|mysql|postgres|sqlite)/migration-tools/spaces['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ContractSpaceHeadRef)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ContractSpaceHeadRef)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ContractSpaceHeadRef)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mongo)/orm['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SimplifyDeep)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SimplifyDeep)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SimplifyDeep)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mariadb|mysql|postgres|sqlite)/relational-core/ast['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:sqlite)/target/codec-ids['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mysql|postgres)/target/codec-ids['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:mongo)/target/codec-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:BsonInputValue|BsonScalar|BsonValue)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-extension-supabase/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:IsolationLevel)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:IsolationLevel)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:IsolationLevel)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
  - id: sql-family-names-an-extension-uses
    summary: |
      Each SQL facade's `family-runtime` path no longer exports `StatementActivity` or `StatementEnded`. Import them from the same facade's `components/runtime`, which exports the same declarations.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:StatementActivity|StatementEnded)(?![\\w$])[^}]*\\}\\s*from\\s*['\"\\`]@prisma/orm-(?:postgres|mysql|mariadb|sqlite)/family-runtime['\"\\`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"\\`]@prisma/orm-(?:postgres|mysql|mariadb|sqlite)/family-runtime['\"\\`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:StatementActivity|StatementEnded)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:StatementActivity|StatementEnded)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:StatementActivity|StatementEnded)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
  - id: target-postgres-names-an-extension-uses
    summary: |
      `@prisma/orm-postgres`'s `target/codec-ids` and `target/runtime` paths no longer export names nothing outside the PostgreSQL target imported. An application that imports one of them changes the import as the step says.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-postgres/target/codec-ids['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-postgres/target/runtime['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-postgres/target/codec-ids['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-postgres/target/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
  - id: toolchain-names-an-extension-uses
    summary: |
      Each facade's `migration-tools/aggregate`, `migration-tools/hash`, `migration-tools/io` and `migration-tools/spaces` paths no longer export the names nothing outside the toolchain imported. An application that imports one of them runs the `prisma` command for that step instead.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ContractSignatureCheckSection|buildFabricatedMigrationEdge|ContractSignatureCheckResult|createAggregateContractSpace|createContractSpaceAggregate|ContractSignatureRecordLike|allStorageElementsExternal|collectAggregateNamespaces|computeIntegrityViolations|loadContractSpaceAggregate|ResolveRecordedPathOutcome|IntegrityComputationInput|ResolveRecordedPathInputs|AggregateCurrentDBState|contractHashAtSignature|AggregateContractSpace|AppSpacePlanningInputs|ContractSpaceAggregate|ContractSpaceWithGraph|DeclaredExtensionEntry|loadProblemToViolation|IntegrityQueryOptions|IntegritySpaceState|resolveRecordedPath|IntegrityViolation|LoadAggregateInput|SchemaCheckSection|spacesInApplyOrder|ContractAtOptions|ContractAtResult|VerifierSuccess|verifyMigration|PlannerSuccess|requireHeadRef|VerifierOutput|planMigration|PlannerOutput|VerifierError|VerifierInput|CallerPolicy|PerSpacePlan|PlannerError|PlannerInput)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/migration-tools/aggregate['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:verifyMigrationHash|VerifyResult)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/migration-tools/hash['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:materialiseMigrationPackage|ReadMigrationsDirResult|formatMigrationDirName|writeMigrationMetadata|readMigrationPackage|copyFilesWithRename|PackageLoadProblem|readMigrationsDir|writeMigrationOps)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/migration-tools/io['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ComputeExtensionSpaceApplyPathInputs|ClassifyInstalledSpaceRowInputs|computeExtensionSpaceApplyPath|ExtensionSpaceApplyPathOutcome|gatherDiskContractSpaceState|listContractSpaceDirectories|RESERVED_SPACE_SUBDIR_NAMES|VerifyContractSpacesInputs|VerifyContractSpacesResult|classificationNeedsLedger|classifyInstalledSpaceRow|readContractSpaceHeadRef|ContractSpaceHeadRecord|DiskContractSpaceState|InstalledSpacePosition|SpaceVerifierViolation|SpaceSignatureRecord|verifyContractSpaces|assertValidSpaceId|SPACE_REFS_DIRNAME|SpaceApplyInput|SpacePlanOutput|isValidSpaceId|SpacePlanInput|planAllSpaces|ValidSpaceId)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/migration-tools/spaces['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/migration-tools/aggregate['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ContractSignatureCheckSection|buildFabricatedMigrationEdge|ContractSignatureCheckResult|createAggregateContractSpace|createContractSpaceAggregate|ContractSignatureRecordLike|allStorageElementsExternal|collectAggregateNamespaces|computeIntegrityViolations|loadContractSpaceAggregate|ResolveRecordedPathOutcome|IntegrityComputationInput|ResolveRecordedPathInputs|AggregateCurrentDBState|contractHashAtSignature|AggregateContractSpace|AppSpacePlanningInputs|ContractSpaceAggregate|ContractSpaceWithGraph|DeclaredExtensionEntry|loadProblemToViolation|IntegrityQueryOptions|IntegritySpaceState|resolveRecordedPath|IntegrityViolation|LoadAggregateInput|SchemaCheckSection|spacesInApplyOrder|ContractAtOptions|ContractAtResult|VerifierSuccess|verifyMigration|PlannerSuccess|requireHeadRef|VerifierOutput|planMigration|PlannerOutput|VerifierError|VerifierInput|CallerPolicy|PerSpacePlan|PlannerError|PlannerInput)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ContractSignatureCheckSection|buildFabricatedMigrationEdge|ContractSignatureCheckResult|createAggregateContractSpace|createContractSpaceAggregate|ContractSignatureRecordLike|allStorageElementsExternal|collectAggregateNamespaces|computeIntegrityViolations|loadContractSpaceAggregate|ResolveRecordedPathOutcome|IntegrityComputationInput|ResolveRecordedPathInputs|AggregateCurrentDBState|contractHashAtSignature|AggregateContractSpace|AppSpacePlanningInputs|ContractSpaceAggregate|ContractSpaceWithGraph|DeclaredExtensionEntry|loadProblemToViolation|IntegrityQueryOptions|IntegritySpaceState|resolveRecordedPath|IntegrityViolation|LoadAggregateInput|SchemaCheckSection|spacesInApplyOrder|ContractAtOptions|ContractAtResult|VerifierSuccess|verifyMigration|PlannerSuccess|requireHeadRef|VerifierOutput|planMigration|PlannerOutput|VerifierError|VerifierInput|CallerPolicy|PerSpacePlan|PlannerError|PlannerInput)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ContractSignatureCheckSection|buildFabricatedMigrationEdge|ContractSignatureCheckResult|createAggregateContractSpace|createContractSpaceAggregate|ContractSignatureRecordLike|allStorageElementsExternal|collectAggregateNamespaces|computeIntegrityViolations|loadContractSpaceAggregate|ResolveRecordedPathOutcome|IntegrityComputationInput|ResolveRecordedPathInputs|AggregateCurrentDBState|contractHashAtSignature|AggregateContractSpace|AppSpacePlanningInputs|ContractSpaceAggregate|ContractSpaceWithGraph|DeclaredExtensionEntry|loadProblemToViolation|IntegrityQueryOptions|IntegritySpaceState|resolveRecordedPath|IntegrityViolation|LoadAggregateInput|SchemaCheckSection|spacesInApplyOrder|ContractAtOptions|ContractAtResult|VerifierSuccess|verifyMigration|PlannerSuccess|requireHeadRef|VerifierOutput|planMigration|PlannerOutput|VerifierError|VerifierInput|CallerPolicy|PerSpacePlan|PlannerError|PlannerInput)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/migration-tools/hash['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:verifyMigrationHash|VerifyResult)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:verifyMigrationHash|VerifyResult)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:verifyMigrationHash|VerifyResult)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/migration-tools/io['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:materialiseMigrationPackage|ReadMigrationsDirResult|formatMigrationDirName|writeMigrationMetadata|readMigrationPackage|copyFilesWithRename|PackageLoadProblem|readMigrationsDir|writeMigrationOps)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:materialiseMigrationPackage|ReadMigrationsDirResult|formatMigrationDirName|writeMigrationMetadata|readMigrationPackage|copyFilesWithRename|PackageLoadProblem|readMigrationsDir|writeMigrationOps)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:materialiseMigrationPackage|ReadMigrationsDirResult|formatMigrationDirName|writeMigrationMetadata|readMigrationPackage|copyFilesWithRename|PackageLoadProblem|readMigrationsDir|writeMigrationOps)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/migration-tools/spaces['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ComputeExtensionSpaceApplyPathInputs|ClassifyInstalledSpaceRowInputs|computeExtensionSpaceApplyPath|ExtensionSpaceApplyPathOutcome|gatherDiskContractSpaceState|listContractSpaceDirectories|RESERVED_SPACE_SUBDIR_NAMES|VerifyContractSpacesInputs|VerifyContractSpacesResult|classificationNeedsLedger|classifyInstalledSpaceRow|readContractSpaceHeadRef|ContractSpaceHeadRecord|DiskContractSpaceState|InstalledSpacePosition|SpaceVerifierViolation|SpaceSignatureRecord|verifyContractSpaces|assertValidSpaceId|SPACE_REFS_DIRNAME|SpaceApplyInput|SpacePlanOutput|isValidSpaceId|SpacePlanInput|planAllSpaces|ValidSpaceId)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ComputeExtensionSpaceApplyPathInputs|ClassifyInstalledSpaceRowInputs|computeExtensionSpaceApplyPath|ExtensionSpaceApplyPathOutcome|gatherDiskContractSpaceState|listContractSpaceDirectories|RESERVED_SPACE_SUBDIR_NAMES|VerifyContractSpacesInputs|VerifyContractSpacesResult|classificationNeedsLedger|classifyInstalledSpaceRow|readContractSpaceHeadRef|ContractSpaceHeadRecord|DiskContractSpaceState|InstalledSpacePosition|SpaceVerifierViolation|SpaceSignatureRecord|verifyContractSpaces|assertValidSpaceId|SPACE_REFS_DIRNAME|SpaceApplyInput|SpacePlanOutput|isValidSpaceId|SpacePlanInput|planAllSpaces|ValidSpaceId)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ComputeExtensionSpaceApplyPathInputs|ClassifyInstalledSpaceRowInputs|computeExtensionSpaceApplyPath|ExtensionSpaceApplyPathOutcome|gatherDiskContractSpaceState|listContractSpaceDirectories|RESERVED_SPACE_SUBDIR_NAMES|VerifyContractSpacesInputs|VerifyContractSpacesResult|classificationNeedsLedger|classifyInstalledSpaceRow|readContractSpaceHeadRef|ContractSpaceHeadRecord|DiskContractSpaceState|InstalledSpacePosition|SpaceVerifierViolation|SpaceSignatureRecord|verifyContractSpaces|assertValidSpaceId|SPACE_REFS_DIRNAME|SpaceApplyInput|SpacePlanOutput|isValidSpaceId|SpacePlanInput|planAllSpaces|ValidSpaceId)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
  - id: contract-signature-fields-removed
    summary: |
      A contract signature, as a control client's `readSignature()` or `readAllSignatures()` returns it, no longer has `contractJson`, `canonicalVersion`, `appTag` or `meta`; it has only `storageHash`, `profileHash`, `updatedAt` and `invariants`. No target fills the four fields any more. Read the database's policies with the control client's `readDatabaseConfig()`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(readSignature|readAllSignatures|ContractSignatureRecord)\b'
  - id: control-client-read-contract
    summary: |
      `ControlClient`, from `@prisma/orm-toolchain/cli/control-api`, has a new required method `readContract(storageHash)`, and `bringPrismaContractSpaceUpToDate` takes an optional `{ ledgerContracts }`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\bControlClient\b'
  - id: app-control-policy-may-grow
    summary: |
      `ControlPolicy` (`'managed'`, `'tolerated'`, `'external'` or `'observed'`, set on an object in a contract or as the contract's `defaultControlPolicy`) is now `NonExhaustive<…>`, so a later 8.x release may add a policy. A policy decides both whether Prisma may change an object and how strictly verification checks it, so code that meets one it does not know must not guess either.

      What to do:

      - Where code checks every policy, with a `switch` or a `const unreachable: never = policy` assignment, add a `default` branch that refuses the policy: change nothing and report it. Do not treat it as `'managed'`, which could change an object the application must never touch.
      - Name all four policies (`managed`, `tolerated`, `external`, `observed`) in their own cases before the `default` branch; the compiler cannot check that you handled every one.

      ```ts
      import { effectiveControlPolicy } from '@prisma/orm-framework/contract';

      const policy = effectiveControlPolicy(table.control, contract.defaultControlPolicy);
      switch (policy) {
        case 'managed': /* … */ break;
        case 'tolerated': /* … */ break;
        case 'external': /* … */ break;
        case 'observed': /* … */ break;
        default:
          throw new Error(`Unknown control policy ${policy}; change nothing.`);
      }
      ```

      - A misspelled policy, such as `control: 'extrenal'`, no longer fails to compile. It is refused, naming the value, when the contract is validated: by `contract emit`, by any command that reads the contract, and when the client loads it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bControlPolicy\b'
        - '\b(?:controlPolicy|defaultControlPolicy)\b'
        - '\.control\b'
  - id: prisma-contract-space-names
    summary: |
      Names that said "Prisma space" now say "Prisma contract space". From `@prisma/orm-framework`: `PRISMA_SPACE_ID` is `PRISMA_CONTRACT_SPACE_ID` (still `'_prisma'`) and `isPrismaSpace` is `isPrismaContractSpace`. From `@prisma/orm-toolchain`'s control client: `bringPrismaSpaceUpToDate` is `bringPrismaContractSpaceUpToDate`, `PrismaSpaceListener` is `PrismaContractSpaceListener`, `onPrismaSpaceApplied` is `onPrismaContractSpaceApplied`, and `ExecuteDbVerifyOptions.prismaSpace` is `prismaContractSpace`. On MongoDB, `ContractSignatureOperations` from `@prisma/orm-family-mongo` is `PrismaCollectionOperations`, `MongoRunnerDependencies.signatureOps` is `prismaCollectionOps`, `MongoMigrationPlanner.plan` has a new required option, `spaceId`, and from `@prisma/orm-family-sql`, the signature read's kind `'earlier-release'` is `'earlier-contract'`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\w$])(?:PRISMA_SPACE_ID|isPrismaSpace|bringPrismaSpaceUpToDate|PrismaSpaceListener|onPrismaSpaceApplied|ContractSignatureOperations|signatureOps)(?![\w$])'
        - '(?<![\w$])prismaSpace\s*:'
        - 'MongoMigrationPlanner'
        - 'earlier-release'
  - id: prisma-contract-space-behind
    summary: |
      The error code `CONTRACT.PRISMA_SPACE_BEHIND` is renamed `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, and its `meta` no longer has `situation`: it has only `spaceId`. Code and agent guidance that match on the old code, or on `meta.situation` (`releaseCandidateSchema`, `missingRow`, `olderContract`), match on the new code alone. `errorPrismaSpaceBehind` from `@prisma/orm-framework/errors` is renamed `errorPrismaContractSpaceBehind` and no longer takes `situation`.
    detection:
      glob: "**/*"
      matches:
        - '(?<![\w$])(?:PRISMA_SPACE_BEHIND|errorPrismaSpaceBehind|releaseCandidateSchema)(?![\w$])'
  - id: json-output-is-one-envelope
    summary: |
      Under `--json`, a Prisma ORM command now prints exactly one JSON envelope on stdout: no event lines and no `{ "kind": "result", "envelope": … }` wrapper. A script that read `.envelope.result` or `.envelope.error` from the last line reads `.result` or `.error` from the whole output.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap,json,sh,bash,yml,yaml}"
      matches:
        - '\.envelope\??\.(?:result|error|ok|exitCode|diagnostics|nextActions|commandId)\b'
        - 'kind\s*===?\s*[''"]result[''"]'
        - '"kind":\s*"result"'
        - 'kind:\s*[''"]result[''"]'
  - id: orm-json-results-renamed
    summary: |
      The `--json` result of every Prisma ORM command now uses one name per concept, carries no `ok`, `summary`, `timings` or `null`, and reports warnings in the envelope's `diagnostics`. Code that reads a field of a command's `result` must read the new names.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap,json,sh,bash,yml,yaml}"
      matches:
        - '\b(?:fromContract|toContract|migrationsApplied|migrationsTotal|plannerWarnings|tieBreakReasons|nextSteps|plannedAdvanceRef|signatureHash|pendingPlaceholders|emittedExtensionDirs)\b'
        - '\bresult\??\.(?:ok|summary|timings|warnings|target|package|failures|records\[\d+\]\.(?:space|name|hash))\b'
        - '(?:orm init|migration (?:status|list|log|graph|show|check|plan|new|ref)|db (?:init|update|migrate|verify|sign|schema)|contract (?:emit|print|infer|format))[^\n]*--json'
  - id: db-migrate-show-is-dry-run
    summary: |
      `db migrate --show` is now `db migrate --dry-run`, as in `db init` and `db update`. `--show` stops with an error that names `--dry-run`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,sh,bash,yml,yaml,md}"
      matches:
        - 'db migrate[^\n]*--show\b'
        - '[''"]migrate[''"],\s*[''"]--show[''"]'
  - id: db-sign-unsigned-space-fails-the-run
    summary: |
      When `db sign` leaves a contract space unsigned, it now fails: `ok: false`, exit code 2, and the error `MIGRATION.SIGN_SPACES_NOT_SIGNED`, whose `meta.spaces` says how every space ended. It exited 4 with `ok: true` before. The other spaces are still signed.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,sh,bash,yml,yaml}"
      matches:
        - 'db sign'
  - id: orm-init-failures-fail-the-run
    summary: |
      When `orm init` cannot install the dependencies or emit the contract, it now fails: `ok: false`, exit code 2, and the error `CLI.INIT_INSTALL_FAILED` or `CLI.INIT_EMIT_FAILED`. It exited 4 or 5 with `ok: true` before.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,sh,bash,yml,yaml}"
      matches:
        - 'orm init'
  - id: error-meta-one-name-per-concept
    summary: |
      Wherever an error code is raised, its `meta` now names each thing the same way, as the commands' results do: a contract space is `spaceId`, a ref is `ref: { name }` (or `{ name, hash }`), a database signature is `signature: { storageHash, profileHash? }`, a migration is `dirName`, and a contract hash on its own is `storageHash`. Some sites of a code still add fields or carry another documented payload. Code that reads the `meta` of these errors must read the new names.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap,json,sh,bash,yml,yaml}"
      matches:
        - 'SIGNATURE_READ_FAILED|SIGNATURE_ROW_CORRUPT|CONCURRENT_CHANGE|CONTRACT_SPACE_VIOLATION|INVALID_OPERATION_ENTRY|PRINT_UNSUPPORTED|INSTALLED_SPACE_UNREACHABLE|SIGNATURE_ORIGIN_MISMATCH|INVALID_REF_NAME|UNKNOWN_REF\b|NO_INVARIANT_PATH|UNKNOWN_INVARIANT|REF_NOT_RESOLVABLE|BUNDLE_NOT_FOUND_FOR_GRAPH_NODE|REF_NOT_WRITTEN|REF_TARGET_EMPTY|HASH_NOT_IN_GRAPH|REF_SET_BUNDLE_NOT_FOUND|REF_SET_EMPTY_SENTINEL|SAME_SOURCE_AND_TARGET|DATA_PROTECTION_FORBIDS|(?<!CONTRACT_)SNAPSHOT_MISSING|STATEMENT_ORIGIN_UNKNOWN'
        - '\bmeta\??\.(?:space|refName|signatureHash|resolvedHash|signatureStorageHash|signatureProfileHash|explicitLabel|identifier|viaRef|migration|hash|name)\b'
        - '\bmeta\??\.?\[\s*[''"`](?:space|refName|signatureHash|resolvedHash|signatureStorageHash|signatureProfileHash|explicitLabel|identifier|viaRef|migration|hash|name)[''"`]\s*\]'
        - '\boperations\??(?:\[[^\]]*\])\??\.migration\b'
        - '\b(?:op|operation)\??\.migration\b'
        - '\{[^{}]*\b(?:space|refName|signatureHash|resolvedHash|signatureStorageHash|signatureProfileHash|explicitLabel|identifier|viaRef|migration|hash|name)\b[^{}]*\}\s*=\s*[\w$.?]*\bmeta\b'
  - id: error-links-move-to-prisma-io
    summary: |
      The `docsUrl` of a Prisma ORM error is now `https://www.prisma.io/docs/orm/reference/error-reference/<CODE>`. It was `https://docs.prisma.io/docs/orm/v8/reference/error-reference#<CODE>` or `…/error-reference/<CODE>`. Code or snapshots that match the old address must use the new one.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap,json,sh,bash,yml,yaml,md}"
      matches:
        - 'docs\.prisma\.io/docs/orm/v8/reference/error-reference'
  - id: contract-infer-asks-before-overwriting
    summary: |
      `prisma contract infer` now asks before it replaces a file at its output path, unless the file is the untouched starter contract `prisma orm init` wrote. A script or CI job that runs it over a contract that already exists must pass `--confirm <path>`, or it fails with `CLI.CONSENT_REQUIRED`.
    detection:
      glob: "**/{package.json,*.sh,*.yml,*.yaml,Makefile}"
      matches:
        - 'contract infer(?![^\n]*--confirm)'
  - id: contract-format-writes-lf
    summary: |
      `prisma contract format` writes LF line endings when the config names none, as the editor extension does. It used the operating system's line ending, CRLF on Windows. To keep CRLF, set `formatter: { newline: 'CRLF' }` in the config.
  - id: prisma6-side-by-side-postinstall
    summary: |
      A project that runs Prisma 6 beside Prisma 8 as the `prisma6` npm alias needs a `postinstall` script that generates the Prisma 6 client. Without it, a fresh install leaves the client ungenerated and the app fails with "@prisma/client did not initialize yet". `prisma orm init` now prints this step.
    detection:
      glob: "**/package.json"
      matches:
        - '(?<![\s\S])(?![\s\S]*"postinstall"\s*:[^\n]*prisma6)[\s\S]*node_modules/prisma6/build/index\.js'
  - id: init-new-app-is-an-es-module
    summary: |
      `prisma orm init` now sets `"type": "module"` in the `package.json` of a new app, one that listed no `dependencies` before init ran and declares no `type`. An existing app's `type`, and a `type` the new app already declares, are left as they are.
  - id: typescript-contract-loads-in-a-commonjs-package
    summary: |
      A `contract.ts` in a package whose `package.json` says `"type": "commonjs"` now loads; `contract emit` used to fail with `CONTRACT.SOURCE_LOAD_FAILED`.
  - id: same-named-types-told-apart-by-schema
    summary: |
      On PostgreSQL, `prisma db verify` and `prisma contract infer` tell apart two types that have one name in different schemas, such as pgvector's `vector` and ParadeDB's `pdb.vector`. A contract that declares a column as one of them no longer verifies against a column of the other. ``Raw(sql`pdb.vector(8)`)`` names the schema and matches the type in it.
  - id: prisma-contract-space-behind-deploy-sign
    summary: |
      The upgrade to `8.0.0-rc.26` told projects to guard a `prisma db sign --no-advance-ref` line in their deploy script with `case "$verify" in *'"situation":"releaseCandidateSchema"'*)`, to sign once each PostgreSQL or SQLite database last deployed before `8.0.0-rc.26`. `db verify --json` no longer prints `situation`, so the guard matches nothing. Make sure every such database has been deployed at least once with `8.0.0-rc.26` or later, then delete the guard block. Do not match the new code in its place. Leave the guard that `unbound-namespace-id` adds, which matches `CONTRACT.SIGNATURE_MISSING`.
    detection:
      glob: "**/*"
      matches:
        - '"situation":"releaseCandidateSchema"'
        - 'db verify --signature-only --json'
---

# 8.0.0-rc.28 → 8.0.0-rc.29 — User upgrade instructions

# Order of the steps

Skip a step that does not apply to the project.

1. **Before you upgrade, with the release you are on now:**
   - MySQL, MariaDB or SQLite: check every database's version (`other-sql-oldest-supported-version-enforced`). An older database ends the upgrade.
   - MySQL, MariaDB or MongoDB: do the checks in `mysql-prisma-tables-renamed` or `mongo-prisma-collections-renamed`. A rename migration they call for is planned and applied with the release you are on now, before the next item.
   - If any file in the project contains `__unbound__` (every SQLite, MySQL, MariaDB and MongoDB project, and some PostgreSQL ones), deploy every pending migration, the application's and every extension's, to every database, including any rename migration from the item above (`unbound-namespace-id`).
   - If the deploy script has the `8.0.0-rc.26` guard that matches `"situation":"releaseCandidateSchema"`, ask the user whether every database it reaches was deployed at least once with `8.0.0-rc.26` or later (`prisma-contract-space-behind-deploy-sign`).
   - If an extension the project uses has no release for `8.0.0-rc.29`, stop and tell the user.
2. **Bump and install** in a release of the application that adds no migration that changes the database. Before installing, fix the `@prisma/cli-engine` pins (`engine-pin-moves-to-0-12-2`). Move every `@prisma/orm-*` package and every extension to this release.
3. **Change the contract source**, without emitting yet: `psl-namespace-unbound-spelling`, the capability list on MySQL, MariaDB and SQLite (`other-sql-contract-lists-required-capabilities` and the three entries after it), and the `Decimal` choice (`psl-decimal-reads-a-bignumber`, `ts-decimal-reads-a-bignumber`).
4. **Stored files:** commit, so the script's changes can be reviewed and undone with git; run the `unbound-namespace-id` script, then `prisma contract emit` once with the CLI in each Prisma project folder. That emit covers every entry that says to emit. Then plan the `Decimal` migration if one is needed, and write again the `ops.json` of unapplied migrations (`postgres-postcheck-create-index-ordering`). Commit.
5. **Application code:** `orm-update-first-delete-first` first, then the other ORM, MongoDB, moved-name and control client entries, and `__unbound__` in code. Type-check and test.
6. **Scripts and the project's own text:** `--json` readers, error `meta` readers, changed command lines, and anything that names `_prisma_marker` or `_prisma_ledger` (MySQL and MariaDB) or `_prisma_migrations` (MongoDB only: on the other databases it is Prisma 7's table; leave it alone). Never edit a planned migration by hand.
7. **Deploy** as "Deploy and sign every database" says.

# Before you upgrade

## `other-sql-oldest-supported-version-enforced`

Every `db` command refuses MySQL older than 8.4, MariaDB older than 10.11 and SQLite older than 3.38. Check every database (development, test, CI, production):

- MySQL and MariaDB: `SELECT VERSION();` over the connection Prisma uses, through any proxy. Also check CI images such as `mysql:8.0`.
- SQLite: `node -p process.versions.sqlite` with the Node of each environment.

If you cannot reach a database, ask the user for its version and wait.

| Setup | Remedy |
| --- | --- |
| MySQL 8.0 to 8.3, MariaDB before 10.11 | Upgrade the server. |
| Aurora MySQL 3 | Move to Aurora MySQL 8.4. |
| TiDB | Set `server-version` to 8.4 or later. |
| Vitess before 23 | Set `mysql_server_version` to 8.4 or later, or move to Vitess 23. |
| ProxySQL with `mysql-select_version_forwarding` 0, or 2 when it cannot forward | Set it to 1 or 3. |
| Node whose SQLite is older than 3.38 | Use the official Node binaries or a newer Node. |

Changing a server setting is the user's decision: ask first. If any database is too old and cannot be fixed now, stay on the current release: revert the bump if you made it, and make no other change in this guide.

## `mysql-prisma-tables-renamed`

The first command of this release that changes a MySQL or MariaDB database (in this upgrade, usually the deploy's `db sign`) copies `_prisma_marker` and `_prisma_ledger` into `prisma_signatures`, `prisma_config` and `prisma_ledger`, then drops the old tables.

Before that command runs anywhere:

- Tell the user: every service and pipeline that changes a database moves to this release at once; stop every command of an older release first, including a running deploy; back up each database; never roll a deploy back to a release candidate once this release has started to change a database (the old tool would apply every migration again). A command that stopped at one of the checks below changed nothing.
- Look for anything the first command stops on, and remove it first: a view, trigger, routine, event, foreign key or check constraint that names the old tables; a column the project added to them (copy its data out, then drop it); a view or project table named `prisma_signatures`, `prisma_config` or `prisma_ledger`; a check constraint named `prisma_config_single_row` on another table. The command does not see objects of other databases, or definitions its role cannot read, so look with a role that can.
- Ask the user whether the project has its own table named `prisma_signatures`, `prisma_config` or `prisma_ledger`. If it has, rename it with the release you are on now: a table no model maps to with `RENAME TABLE`; a table a model maps to by changing its mapped name, and a migration of its own (`prisma migration plan --no-interactive` refuses and prints the `rawSql` rename call; put it in a migration made with `prisma migration new --name <name> --from <hash from migration status>`, run `node` on its `migration.ts`, and apply it with `prisma db migrate`). A project that uses `db update` and has no migrations renames the table by hand with `RENAME TABLE`, then runs `prisma db update`. If a database may be set up from empty, plan a baseline after the upgrade: `prisma migration plan --from @empty --name baseline`.
- Before renaming, find out whether this release has already started on a database: it has if the database has a `prisma_signatures` table with Prisma's columns (`space`, `core_hash`, `profile_hash` as `varchar`, `invariants` as `text`). Ask the user to look, or check directly. `prisma db verify` reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` in both cases, so it cannot tell them apart. If it has started on any database, stop and ask the user before renaming anything.

In the project, outside `node_modules` and build output, replace each use of the old tables:

- Signatures, hashes, invariants: `prisma_signatures`; `updated_at` is `signed_at`; `contract_json`, `canonical_version`, `app_tag` and `meta` are gone.
- Policies from `JSON_EXTRACT(meta, '$.policies')`: the `policies` column of `prisma_config`.
- The ledger: `prisma_ledger`, without `contract_json_before` and `contract_json_after`.
- Lists of spaces leave out the space `_prisma`: `SELECT space, core_hash FROM prisma_signatures WHERE space <> '_prisma'`.

Read planned migrations but do not edit them. If an unapplied one names an old table, stop and tell the user. A role granted `SELECT` on the old tables by name needs `SELECT` on `prisma_signatures`, `prisma_config` and `prisma_ledger`; tell the user to grant it, and to revoke the old grants once the tables are gone. An interrupted first command is finished by running it again.

## `mongo-prisma-collections-renamed`

Only for a project on `@prisma/orm-mongo`. The first command of this release that changes the database copies `_prisma_migrations` into `prisma_signatures`, `prisma_config` and `prisma_ledger`, then drops it. The same warnings as `mysql-prisma-tables-renamed` apply: move every service at once, back up, never roll back to a release candidate.

Before that command runs anywhere:

- Move any document in `_prisma_migrations` that no Prisma release wrote into a collection of the project's own.
- Drop each view that reads from `_prisma_migrations` (check every view's definition, including inside `$facet`), and create it again over the new collections afterwards.
- Ask the user whether the project has its own collection named `prisma_signatures`, `prisma_config` or `prisma_ledger`. If it has, rename it with the release you are on now: one no model maps to with `db.<collection>.renameCollection('<other name>')`; one a model maps to by changing the mapped name and applying the planned `renameCollection` migration (stop if the plan drops or creates the collection instead). A project that uses `db update` and has no migrations renames the collection by hand, then runs `prisma db update`. Plan a baseline afterwards as for MySQL.
- Before renaming, find out whether this release has already started on a database: it has if the database has a `prisma_signatures` collection whose validator declares `_id`, `storageHash` and `profileHash` as strings and `invariants` as an array. `prisma db verify` reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` in both cases, so it cannot tell them apart. If it has started on any database, stop and ask the user before renaming anything.

In the project, replace each use of `_prisma_migrations`:

- Signatures: `prisma_signatures`, whose `_id` is the space; `space`, `contractJson`, `canonicalVersion`, `appTag` and `meta` are gone.
- Policies from `meta.policies`: the `policies` field of the one document of `prisma_config`.
- The ledger (`type: "ledger"`): `prisma_ledger`, without `type` and `edgeId`.
- Leave out the space `_prisma`: `db.prisma_signatures.find({ _id: { $ne: '_prisma' } }, { storageHash: 1 })`.

A role needs `listCollections` and read access to the three collections (`read`), and write access for the commands that change the database (`readWrite`). A test that runs the migration runner or signs directly first calls `bringPrismaContractSpaceUpToDate()` on `createMongoControlClient({ connection: url })` from `@prisma/orm-mongo/control`, then `close()`.

# Install

## `engine-pin-moves-to-0-12-2`

The toolchain requires exactly `@prisma/cli-engine@0.12.2`. Change every other version of it to exactly `0.12.2`, then install:

- a dependency in a `package.json` that lists an `@prisma/orm-*` package;
- a top-level `overrides` or `resolutions` entry (in npm's `{ ".": "…" }` form, change `"."`; write a direct dependency on the engine in the same file the same way);
- npm's nested override under an `@prisma/orm-*` package or a package that depends on one, and pnpm's `"@prisma/orm-…>@prisma/cli-engine"`;
- a `pnpm-workspace.yaml` pin, or a workspace-root pin, that a package listing an `@prisma/orm-*` package takes the engine from. Check a root `package.json` by hand: the detection misses one with no `@prisma/orm-*` package and no override.

Leave a pin that is already `0.12.2`, and a pin that applies only to a package with no Prisma ORM dependency.

# The late-binding namespace is `unbound`

The namespace whose schema comes from the connection was called `__unbound__` in `contract.json`, `contract.d.ts` and migrations. It is now `unbound`, which changes the storage hash of every contract that has it. A project needs this if any file contains `__unbound__`: every SQLite, MySQL, MariaDB and MongoDB project; a PostgreSQL project with `namespace unbound { … }`; a PostgreSQL project with an extension whose contract has the namespace, such as pgvector, PostGIS or citext. A PostgreSQL project with none of these skips this section.

## `psl-namespace-unbound-spelling`

Before emitting, rename each `namespace __unbound__ {` to `namespace unbound {`, and each `__unbound__.Name` to `unbound.Name`. Otherwise PostgreSQL reads it as a schema named `__unbound__`, and the other databases refuse it.

## `unbound-namespace-id`

1. **Before upgrading**, with the current release, deploy every pending migration (the application's in `migrations/app/` and each extension's in `migrations/<extension>/`) to every database. `prisma migration status` lists what is pending.
2. **Upgrade** Prisma and every extension in a release with no migration that changes the database: the deploy signs each database at the newest contract, so `db migrate` would skip such a migration. A migration with no operations, such as the `Decimal` one, may be included. Commit, then run the script from the project root, after the contract source changes and before emitting:

   ```sh
   node .agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/scripts/unbound-namespace-id/unbound-namespace-id.ts .
   ```

   It renames the id and rewrites every hash in contracts, snapshots (and their folder names), `migration.json`, `ops.json`, `migration.ts` and ref files, including the copies of extension migrations. It checks everything first and changes nothing if a check fails. Exit code 1 means a check failed, or some files were left unchanged; each printed line says what to do. It removes an extension's migration in `migrations/<extension>/` that names a contract the project has no snapshot of, and leaves that extension's `refs/head.json`; the emit writes both again from the upgraded extension. For an application ref, set it again after the upgrade with `prisma migration ref set <name> <contract>`. Running it twice is safe.
3. **Emit and change code.** Run `prisma contract emit`. Then rename `__unbound__` to `unbound` in code: `FieldOutputTypes['unbound']`, `FieldInputTypes['unbound']`, `db.enums.unbound.Role`, `typeof models.unbound.User`. `Models.unbound_User` is unchanged. Type-check, and commit with the script's changes.
4. **Deploy:** see "Deploy and sign every database".

A test or example project whose own script deletes and plans its migrations again runs that script instead, and recreates its databases.

# The contract source

## `other-sql-contract-lists-required-capabilities`

MySQL, MariaDB and SQLite only. The contract lists its capabilities; nothing is added for it any more. Include the version list and the driver list:

| Package | Lists |
| --- | --- |
| `@prisma/orm-mysql` | `mysql8_4`, `mysqlDriver` |
| `@prisma/orm-mariadb` | `mariadb10_11`, `mariadbDriver` |
| `@prisma/orm-sqlite` | `sqlite3_38`, `sqliteDriver` |

A Prisma schema writes a block after `// use prisma-8`, and the config keeps `contract: './prisma/contract.prisma'`:

```prisma
capabilities {
  +mysql8_4
  +mysqlDriver
}
```

The list may instead stay in the config's contract entry, `contract: { path: './prisma/contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }` with the lists imported from `@prisma/orm-mysql/config`, but never in both places. Prefer the block.

A TypeScript contract:

```ts
import { defineContract, mysql8_4, mysqlDriver } from '@prisma/orm-mysql/contract-builder';

export const contract = defineContract({ requiredCapabilities: [...mysql8_4, ...mysqlDriver] }, ({ field, model, type }) => ({
  // ...
}));
```

A TypeScript contract without the list does not compile, and an empty list is refused when `defineContract` runs, as on `prisma contract emit`. A PSL contract with neither a block nor a list in the config is refused when it is read.

If a server made to report 8.4 (TiDB, ProxySQL answering itself) lacks a feature, ask the user, and leave out its key: in the block, list the keys you keep in place of `+mysql8_4`; in TypeScript, `mysql8_4.filter((c) => c !== 'db.defaultInInsert')`. The keys are `db.defaultInInsert`, `db.jsonAgg`, `db.jsonAggWithoutTruncation` and `db.outerReferencesInDerivedTables`.

An extension built for an earlier release lists removed keys and is refused ("requires unrecognized database capabilities"). Upgrade it to a release for this one, or stop.

## `other-sql-hand-built-config-lists-capabilities`

A config that calls `prismaContract(path, options)` from `@prisma/orm-family-sql/contract-psl/provider` itself adds `requiredCapabilities: [...mysql8_4, ...mysqlDriver]` to the options, imported from the database's `/config` path. If the PSL contract has a `capabilities` block instead, pass `capabilityMixins` from the same `/config` path, so `+mysql8_4` resolves; `prismaContract` supplies none by default. Without either, the contract requires nothing and the ORM falls back or refuses features. A PostgreSQL config of this kind needs no change.

## `other-sql-adapter-capability-exports-removed`

Replace `...mysqlAdapterCapabilities` (or the MariaDB or SQLite one) with `...mysql8_4, ...mysqlDriver` (or that database's lists).

## `other-sql-capability-keys-removed`

Remove `'db.limit'`, `'db.orderBy'`, `'db.foreignKeys'` and `'db.enums'` from lists written by hand. Never edit `contract.json`; emit removes them. The client's `db.enums` accessor is unrelated.

After the emit, commit `contract.json`, `contract.d.ts` and any snapshot under `migrations/snapshots/` that emit reports it rewrote. If emit warns `MIGRATION.CONTRACT_SNAPSHOT_PROFILE_NOT_UPDATED`, restore that snapshot from git, run the `unbound-namespace-id` script and emit again. This change needs no migration.

## `psl-decimal-reads-a-bignumber`

On PostgreSQL, MySQL, MariaDB and MongoDB, a `Decimal` field without `as` reads and writes a `BigNumber`, not text such as `"12.50"`. Columns and stored values do not change. SQLite is not affected. Choose per field:

- **Keep text:** add `as: string`, keeping the other arguments: `Decimal(as: string, precision: 10, scale: 2)`, `Decimal(as: string)[]`, also in a type alias. No migration and no code change.
- **Take `BigNumber`:** keep the field, then:
  1. Import `BigNumber` from `@prisma/orm-postgres/runtime`, `@prisma/orm-mysql/runtime`, `@prisma/orm-mariadb/runtime` or `@prisma/orm-mongo/bson`, never from `bignumber.js`.
  2. After the emit, fix what the type check reports. Writes, filters and update operands take a `BigNumber` only (`new BigNumber('12.5')`); strings, numbers and bigints fail with `RUNTIME.ENCODE_FAILED`. Reads, and `sum`, `min` and `max` (and `avg` on PostgreSQL) are `BigNumber`; `avgDecimal` stays text. Compare with `a.eq(b)`, `a.lt(b)`, `a.gt(b)`, never `<`, `>` or `===`. Compute with `plus`, `minus`, `times`, `div` (20 decimal places by default). Print with `toFixed()`: `toString()` and `JSON.stringify` can use exponent notation, and trailing zeros are dropped (`1.50` prints `1.5`; `toFixed(2)` keeps them). Build from text, not a `number`.
  3. The field's codec changes, so the storage hash changes. With migrations, run `prisma migration plan` after the emit: it writes a migration with no operations. With `db update`, run it. If the project also needs `unbound-namespace-id`, the deploy's `db sign` records the new contract and `db migrate` skips this empty migration, which loses nothing.
  4. On PostgreSQL, a `Decimal` default with trailing zeros, such as `@default(1.50)`, is written to new columns as `1.5`. Use `as: string` if that matters.

`prisma contract infer` writes `numeric` as `Decimal`; add `as: string` where text is wanted. A schema read with `prisma7Schema` or `prisma6Schema` reads `Decimal` as `BigNumber` and has no `as`; to keep text, write it as a Prisma 8 schema (`prisma contract print` gives a start).

## `ts-decimal-reads-a-bignumber`

In a TypeScript contract, `type.Decimal({ as: 'string', precision: 10, scale: 2 })` keeps text; without `as` it reads `BigNumber`, as above. Leave SQLite's `type.Decimal()` alone. Search for `.Decimal(` by hand where the contract renames `type`. `type.NumericString(...)` and MongoDB's `type.Decimal128()` stay text.

## `contract-types-list-the-bignumber-aggregates`

Emit each PostgreSQL, MySQL and MariaDB contract; `contract.d.ts` gains the `BigNumber` aggregate types. Leave the `contract.d.ts` files under `migrations/snapshots/` to the script and emit.

## `query-operations-by-codec`

Emit again. `QueryOperationTypes` in `contract.d.ts` joins packages with `|` where it used `&`. If start-up or emit now fails with `CONTRACT.PACK_CONTRIBUTION_INVALID`, two packages provide a clashing operation name; the message names them. Compose only one, or upgrade the extension. A misspelt `fns` function or field method that typed as `never` now fails to compile: correct it.

## `re-emit-for-numeric-operations`

Emit each SQLite, MySQL and MariaDB contract again to get `fns.add`, `subtract`, `multiply`, `divide` and `integerDivide` in its types. No code change.

## `same-named-types-told-apart-by-schema`

PostgreSQL only, when two types share a name in different schemas (pgvector's `vector`, ParadeDB's `pdb.vector`). Run `prisma db verify`. If it reports a column as `pdb.vector(8)`, write ``Raw(sql`pdb.vector(8)`)`` (``rawColumn(sql`pdb.vector(8)`)`` in TypeScript), or use the type of the extension that owns it, or put its schema first on the connection's `search_path`. Then emit and plan.

# Migrations planned before this release

## `postgres-postcheck-create-index-ordering`

For each matched `ops.json` whose migration no database has applied, run `node migration.ts` in its folder (after the `unbound-namespace-id` script, if the project runs it). Applied migrations need nothing.

## `mongo-check-paths-cross-arrays`

A hand-written `precheck` or `postcheck` filter in a `migration.ts` whose field path crosses an array now looks into the array's elements. If such a check is in a migration that will still run and its result changes, stop and tell the user. Do not edit migrations.

# ORM writes and conditions

## `orm-update-first-delete-first`

Do this first. `update()` and `delete()` on an ORM collection, and on the parameter of a relation callback, are now `updateFirst()` and `deleteFirst()`, with the same arguments and results:

```ts
await db.orm.public.User.where({ id }).updateFirst({
  name: 'Ada',
  posts: (posts) => posts.where({ id: 1 }).updateFirst({ title: 'Draft' }),
});
await db.orm.users.where({ email }).deleteFirst(); // MongoDB
```

Rename calls on `db.orm.…` and `tx.orm.…` collections, variables holding one, `this` in a custom collection class, and relation callback parameters, including after `where`, `select`, `include`, `orderBy` or `variant`. Leave the SQL query builder (`db.sql.….update()`), `updateAll`, `deleteAll`, `updateAndCount`, `deleteAndCount`, the `update` key of `upsert`, and other objects alone.

Run the type check and rename at each `TS2339` on `update` or `delete`; repeat until none remain (calls inside relation callbacks show up only after the outer write is renamed). Then search with the detection patterns for calls the type check misses: values typed `any`, unchecked JavaScript, and `collection.update?.(…)`, which silently does nothing. Also rename interface members, test doubles, overrides in custom collection classes, docs, and strings or tests that compare error text or `meta`: messages, `meta.kind`, `meta.method`, `meta.operation`, `meta.action`, `details.terminalName` and `fix` now say `updateFirst` and `deleteFirst`.

## `orm-update-one-type-argument`

Remove an explicit type argument from `updateFirst<…>(…)`.

## `orm-update-first-parameter-field`

Replace `Parameters<…['updateFirst']>[0]['comments']` with `MutationUpdateInput<Contract, 'Post'>['comments']`, and a scalar field with `ScalarUpdateInput<Contract, 'Post'>['title']`. Replace `Parameters<NonNullable<MutationUpdateInput<C, M>[R]>>` with `NonNullable<MutationUpdateInput<C, M>[R]> extends (mutator: infer P) => unknown ? P : never`.

## `orm-update-function-on-model-without-relations`

On a model without relations, a function passed to `updateFirst` used to change nothing and now writes what it returns; an object held in a variable with unknown keys used to fail with `ORM.FIELD_UNKNOWN` and now does not compile. Check that each matched call is on such an ORM collection. Do not edit it: report it to the user with what it did before and now, and ask.

## `orm-update-callback-list-expression-for-scalar-field`

A callback of `updateFirst`, `updateAll` or `updateAndCount` that sets a list expression (`many: true`) on a field that is not a list no longer compiles; the database refused it before. Do not edit it: report it and ask which value was meant.

## `orm-update-input-scalar-field-expression`

A scalar field of `MutationUpdateInput` now also has the type `Expression`. Where code reads one as a plain value, or passes the value as `upsert`'s `update`, type it as `ScalarUpdateInput<Contract, 'Post'>` instead.

## `relation-update-callback`

Inside a relation callback, a relation's `updateFirst` and `updateAll` take a callback `(model, { fns, indexes }) => values`. On a to-one relation the record holds the key for, and on many-to-many, a function used to update nothing; now it writes what it returns. For each call on a relation mutator that passes a function:

- If it does not return an object (`() => 1`), it no longer compiles: remove that operation, and report it.
- If it returns an object other than `{}`, do not edit it: report the file, relation and values to the user, and ask whether to keep it.

Code that reads a scalar field from `.data` of such a call as a plain value no longer compiles and has no type to switch to: report it.

## `field-comparison-is-a-condition`

A field comparison (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like`, `in`, `notIn`, `isNull`, `isNotNull`) returns an expression of the boolean codec, not a syntax-tree node. `where`, `and`, `or`, `not` and `fns.and`/`fns.or` accept it as before. Fix:

- `p.id.eq(1).not()` becomes `not(p.id.eq(1))`.
- Reading `.kind`, `.left`, `.right`, `.op`, `.accept(…)`, `.rewrite(…)`, passing it where a node is expected, or comparing it with a node in a test: call `.buildAst()` first.
- An annotation `AnyExpression`: remove it, or use `Condition<Contract>`.

## `and-or-not-return-conditions`

`and`, `or` and `not` from `@prisma/orm-family-sql/orm-client` (or the database package's `orm-client`) return an expression when every operand is a separate argument typed as an expression; then replace `AndExpr`, `OrExpr` or `AnyExpression` annotations, `.exprs`, `.kind` and `.not()` as above. With a spread (`and(...conditions)`) or `Condition<Contract>` operands the result may be either kind: write `not(and(...))` and pass it on as it is. Replace `Parameters<typeof and>[number]` with `Condition<Contract>`.

## `condition-takes-the-contract`

Write `Condition<Contract>` and `WhereCallbackResult<Contract>`, with `Contract` from the contract's `contract.d.ts`.

## `where-takes-only-boolean-conditions`

A `where` callback, `first`/`firstOrThrow` filter, `some`/`every`/`none`/`count` predicate, fragment `where` or nested write `where` must return a condition or a boolean field. `where((p) => p.title)` no longer compiles: write `where((p) => p.title.neq(''))`. The type check finds each one.

## `fns-and-or-typed-by-comparisons`

`fns.and` and `fns.or` are nullable only when an operand is. Change an assertion or annotation that says `nullable: true` for operands that are not nullable, or leave the type to inference.

# MongoDB ORM and query builder

## `mongo-orm-select-narrows-every-row`

After `select(...)`, rows, and the results of `create`, `createAll`, `updateFirst`, `deleteFirst` and `upsert`, have only the selected fields (`_id` only when selected). Add a field you read to `select(...)`, or call the write before `select(...)`. A parameter typed as the plain collection takes `typeof selected` instead.

## `mongo-orm-variant-updates-take-variant-fields`

Remove each `// @ts-expect-error` that suppressed setting a variant's field through `updateFirst`, `updateAll`, `updateAndCount` or `upsert` after `variant(...)`.

## `mongo-query-builder-find-and-modify-decodes`

The document from `findOneAndUpdate()` and `findOneAndDelete()` is decoded: `ObjectId` fields are hex strings. Remove `.toHexString()` calls and any decoding done by hand.

## `mongo-query-builder-to-object-id`

Remove workarounds for `fn.toObjectId(...)` throwing. Its result is now typed as an `ObjectId` field.

## `mongo-query-builder-operators-take-bson-scalars`

Optional: a `MongoParamRef` that only wraps a whole operand of a filter or update operator can be replaced by the value. Keep it inside array or document operands, except the lists of `in`, `nin` and `pullAll`.

## `mongo-query-builder-unknown-root-message`

Match `ORM.MODEL_UNKNOWN` and `meta.root`, or the new text `from(): the contract has no root "<name>"…`, where code or snapshots matched `Unknown root: "<name>"` or `lookup() unknown root`.

# Names that moved

A type check reports each import to change. Change only the path; the declaration is the same. `<database>` is `postgres`, `mysql`, `mariadb`, `sqlite` or `mongo`.

## `scalars-and-shape-from-components-runtime`

Import `Scalars` and `Shape` from `@prisma/orm-<database>/components/runtime`, not from `family-contract/types` (`family-contract` on MongoDB), `contract-types`, `@prisma/orm-family-sql/contract`, `@prisma/orm-family-sql/contract/types` or `@prisma/orm-family-mongo/contract`. This covers `import('…').Shape<…>` and `export * from …` too.

## `names-re-exported-from-another-package`

| Old path | Names | New path |
| --- | --- | --- |
| `contract-types`; `family-contract/types` (`family-contract` on MongoDB) | `RelationNamesOf`, `ShapeSpec` | `components/runtime` |
| `contract-types`, `target/codec-types` (MongoDB) | `BsonInputValue`, `BsonScalar`, `BsonValue` | `value` |
| `family-runtime` (SQL) | `Activity`, `ActivityEndedResult`, `ActivityFinalizedResult`, `ActivityInterceptResult`, `ActivityParent`, `ClientActivity`, `ClientActivityEnd`, `ClientActivityKind`, `ClientActivityResult`, `ExecuteInterceptResult`, `QueryInterceptResult`, `RuntimeMode`, `StartActivity` | `components/runtime` |
| `family-runtime` (SQL) | `Log` | `RuntimeLog` from `components/runtime` |
| `relational-core/ast` (SQL) | `CodecDescriptor` | `contract-builder` |
| `target/codec-ids` (`sqlite`, `mysql`, `postgres`) | `SQL_CHAR_CODEC_ID`, `SQL_RAW_CODEC_ID`, `SQL_VARCHAR_CODEC_ID`, and on SQLite `SQL_FLOAT_CODEC_ID`, `SQL_INT_CODEC_ID` | `relational-core/ast` |

`@prisma/orm-extension-supabase/runtime` no longer exports `IsolationLevel`: import it from `@prisma/orm-postgres/runtime`.

These are no longer published anywhere: `RuntimeTargetInstance` (`family-runtime`, MongoDB), `MigrationOperationClass`, `MigrationOperationPolicy`, `MigrationPlan`, `MigrationPlannerConflict`, `MigrationPlanOperation`, `TargetMigrationsCapability` (`family/control`), `ContractSpaceHeadRef` (`migration-tools/spaces`), `SimplifyDeep` (`orm`, MongoDB), `CodecCallContext`, `CodecRef`, `CodecTrait` (`relational-core/ast`). Tell the user to describe the use in an issue at https://github.com/prisma/prisma.

## `sql-family-names-an-extension-uses`

Import `StatementActivity` and `StatementEnded` from `@prisma/orm-<database>/components/runtime`, not `family-runtime`. Other names, such as `SqlMiddlewareContext`, stay in `family-runtime`.

## `target-postgres-names-an-extension-uses`

From `@prisma/orm-postgres`: `SQL_FLOAT_CODEC_ID`, `SQL_INT_CODEC_ID` and `SQL_TEXT_CODEC_ID` move from `target/codec-ids` to `relational-core/ast`; `PostgresFullTextMethods` moves from `target/runtime` to `runtime`. `PG_CHAR_CODEC_ID`, `PG_FLOAT_CODEC_ID`, `PG_TEXT_ARRAY_CODEC_ID`, `PG_VARCHAR_CODEC_ID`, `decodePostgresListText`, `postgresNowGenerators` and `validatePostgresIsolationLevel` are no longer published: report a use to the user.

## `toolchain-names-an-extension-uses`

The `migration-tools/aggregate`, `hash`, `io` and `spaces` paths drop their internal names (the detection lists them). Replace `materialiseMigrationPackage` with `materialiseExtensionMigrationPackageIfMissing` from the same path, which writes only when the folder is missing. For the others, run the `prisma` command instead, such as `prisma migration plan`, `prisma db migrate` or `prisma migration check`, or report the use to the user.

# Control client, signatures and the Prisma contract space

## `contract-signature-fields-removed`

A signature from `readSignature()` or `readAllSignatures()` has only `storageHash`, `profileHash`, `updatedAt` and `invariants`. Remove reads of `contractJson`, `canonicalVersion`, `appTag` and `meta`. Read policies instead with:

```ts
import { databasePoliciesOf } from '@prisma/orm-framework/components/control';

const read = databasePoliciesOf(await client.readDatabaseConfig());
if (!read.ok) throw new Error(read.failure.why);
const policies = read.value;
```

## `control-client-read-contract`

An object that implements `ControlClient` itself, such as a test double, adds `readContract: async () => ({ kind: 'unsupported' })`. A double of `bringPrismaContractSpaceUpToDate` may accept an optional `{ ledgerContracts }`.

## `app-control-policy-may-grow`

`ControlPolicy` may gain values. A `switch` over it names all four policies and adds a `default` that changes nothing and reports the value; never treat an unknown policy as `'managed'`. A misspelt policy is now refused when the contract is validated, not at compile time.

## `prisma-contract-space-names`

Rename where the project uses them:

| Before | After |
| --- | --- |
| `PRISMA_SPACE_ID`, `isPrismaSpace` | `PRISMA_CONTRACT_SPACE_ID`, `isPrismaContractSpace` |
| `bringPrismaSpaceUpToDate()` | `bringPrismaContractSpaceUpToDate()` |
| `onPrismaSpaceApplied`, `PrismaSpaceListener` | `onPrismaContractSpaceApplied`, `PrismaContractSpaceListener` |
| `ContractSignatureOperations`, `signatureOps` (MongoDB) | `PrismaCollectionOperations`, `prismaCollectionOps` |
| kind `'earlier-release'` | `'earlier-contract'` |

`executeDbVerify` is no longer published; call the control client's `dbVerify` instead. `MongoMigrationPlanner`'s `plan` takes a required `spaceId`: `'app'` for the application's space.

## `prisma-contract-space-behind`

Replace `CONTRACT.PRISMA_SPACE_BEHIND` with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, and `errorPrismaSpaceBehind` with `errorPrismaContractSpaceBehind` (no `situation`). Stop reading `meta.situation` (`releaseCandidateSchema`, `missingRow`, `olderContract`): match the code alone and keep the branch's action, such as running `db migrate`. Never match `why`. Code that runs `db sign` on this error: stop and ask the user, except the deploy guard, which `prisma-contract-space-behind-deploy-sign` removes.

# Command output and errors

Apply in order: read the whole envelope, then rename `result` fields, then `meta` keys.

## `json-output-is-one-envelope`

`--json` prints exactly one envelope on stdout: `{"formatVersion":1,"ok":true,"commandId":…,"exitCode":0,"result":{…},"diagnostics":[],"nextActions":[]}`, or `ok: false` with `error`. No event lines and no `{ "kind": "result", "envelope": … }` wrapper.

- `JSON.parse(lines.at(-1)).envelope.result` becomes `JSON.parse(stdout).result`; a search for `kind === "result"` becomes `JSON.parse(stdout)`.
- `jq '.envelope.result'` becomes `jq '.result'`; `.envelope.error.code` becomes `.error.code`.
- A test using `createTestCli` from `@prisma/cli-engine/testing` reads `run.envelope`.
- Parse stdout only; human text goes to stderr.

## `orm-json-results-renamed`

Rename fields of a command's `result`. Everywhere: `ok`, `summary` and `timings` are gone (a check reports `outcome`); values that were `null` are left out (test `=== undefined`); a migration is `{ dirName, migrationHash, from, to }` (was `name`, `hash`, `fromContract`, `toContract`); a space is `spaceId`; the target is `target: { familyId, id }`; hashes are `contract: { storageHash, profileHash }` and `signature: { storageHash, profileHash }`; paths are `path`, `baselinePath`, `placeholderPaths`, `sourcePaths`, never `dir`; preview statements are `{ body, language }`; warnings are envelope `diagnostics` with a `code` (planner warnings `MIGRATION.PLANNER_WARNING`); statements use `fromCoordinate`, `toCoordinate`, `coordinate`; `appliedStatements[].description` and `.verb` are gone (read `statement.kind`). In command error `meta`, a ref is `ref: { name, hash? }` and `MIGRATION.AMBIGUOUS_MIGRATION_REF`'s `ref` is `reference`.

| Command | Changes |
| --- | --- |
| `migration list`, `log`, `graph`, `show` | migration and space fields as above; `graph`'s `contracts[].hash` is `storageHash` |
| `migration status` | `currentContract` and `status` left out when empty; findings only in envelope `diagnostics`; each space gains `origin` and `state`, read where the summary sentence was read |
| `migration check` | `outcome` (`passed` or `failed`); failures are `error` diagnostics with `meta.spaceId` |
| `migration plan`, `new` | `path`, `baselinePath`, `placeholderPaths`, `emittedExtensionMigrations`; warnings as diagnostics (`MIGRATION.PLAN_ORIGIN_FORKS`) |
| `migration ref list` | `refs` is a sorted array of `{ name, hash, invariants, policies }` |
| `migration ref set`, `delete`, `policy …` | `ref: { name, … }`; undeclared policy settings and `before`/`after` left out |
| `db init`, `db update` | `target`, `to`, `operations`, `preview`; one `advancedRef` read with `mode`; `argument` replaces each `text` |
| `db migrate` | `mode`, `migrations[]` (count with `.length`), `perSpace`, `pathDecision.{from, to, ref}`, `advancedRef`, `signature`; `selectedPath[].providedInvariants`; `tieBreakReasons` gone |
| `db verify` | one shape: `mode`, `outcome` (`match`, `signature-mismatch`, `schema-drift`), `contract`, `target`, `signature`, `schemaVerification`, and with a schema check `strict`, `spaces[]`, `unclaimed` |
| `db sign` | `spaces[].{spaceId, outcome, contract, previous}`, `advancedRefs[].spaceId` |
| `db schema`, `contract print`, `contract infer` | `meta.dbUrl` gone; `contract print`'s `source` is `sourcePaths` |
| `contract emit` | `contract: { storageHash, executionHash, profileHash }`; `outDir` gone; `rewrittenSnapshot.path` |
| `orm init` | `targetPackage: { name, shortName }`; next steps in `nextActions`; warnings as `CLI.INIT_WARNING` |

Each result's JSON Schema is published as `@prisma/orm-toolchain/cli/<command>-output.schema.json`.

## `error-meta-one-name-per-concept`

For the codes the detection lists, rename `meta` keys (by property, bracket or destructuring): `space` is `spaceId`; `refName`, `explicitLabel`, `identifier` (a ref) and `name` (a ref) are `ref.name`, and a ref's `hash` is `ref.hash`; `signatureHash` and `signatureStorageHash` are `signature.storageHash`, `signatureProfileHash` is `signature.profileHash`; `resolvedHash` and a contract `hash` are `storageHash`; `migration` is `dirName` (`operations[].dirName` in `MIGRATION.DATA_PROTECTION_FORBIDS`). `MIGRATION.SNAPSHOT_MISSING` has `ref.name` or `storageHash` and no `viaRef`. `MIGRATION.STATEMENT_ORIGIN_UNKNOWN` leaves out `storageHash` where it was `null`. MySQL's `CONTRACT.SIGNATURE_ROW_CORRUPT` no longer has `detail`. Rename `meta.name`, `meta.hash` and `meta.migration` only for those codes.

## `error-links-move-to-prisma-io`

Replace `https://docs.prisma.io/docs/orm/v8/reference/error-reference#<CODE>` and `…/error-reference/<CODE>` with `https://www.prisma.io/docs/orm/reference/error-reference/<CODE>`.

## `db-migrate-show-is-dry-run`

Replace `db migrate --show` with `db migrate --dry-run`. Its result has `mode: "plan"`.

## `db-sign-unsigned-space-fails-the-run`

A script that treated `db sign` exit code 4 as "some spaces not signed" now checks exit code 2 with `MIGRATION.SIGN_SPACES_NOT_SIGNED`, and reads each space's `outcome` from `error.meta.spaces`.

## `orm-init-failures-fail-the-run`

A script that treated `orm init` exit codes 4 or 5 as "finish the scaffold" now checks exit code 2 with `CLI.INIT_INSTALL_FAILED` or `CLI.INIT_EMIT_FAILED`. What init changed is in the error's `meta`.

# Other command changes

## `contract-infer-asks-before-overwriting`

Where a script or CI job runs `prisma contract infer` over an existing contract, add `--confirm <output path>`. `--yes` does not consent.

## `contract-format-writes-lf`

To keep CRLF in `.prisma` files, add `formatter: { newline: 'CRLF' }` to the config.

## `prisma6-side-by-side-postinstall`

In a `package.json` with a `prisma6` script and no such `postinstall`, add (with your package manager's command; join an existing `postinstall` with `&&`):

```json
"postinstall": "node -e \"if (require('fs').existsSync('node_modules/prisma6')) require('child_process').execSync('npm run prisma6 -- generate', { stdio: 'inherit' })\""
```

## `init-new-app-is-an-es-module`

No change for an existing project.

## `typescript-contract-loads-in-a-commonjs-package`

A `contract.ts` in a `"type": "commonjs"` package now loads. A rename or `type` change made only as a workaround can be undone.

# Deploy and sign every database

A PostgreSQL project without `unbound-namespace-id` deploys as usual. Remove the `8.0.0-rc.26` guard if present (below).

Every other project signs each database that existed before, once, in the deploy of the release that upgrades Prisma. That `db sign` writes the new hashes (`unbound-namespace-id`), records the new capability list on MySQL, MariaDB and SQLite (no other sign is needed for it), and on MySQL, MariaDB and MongoDB moves Prisma's own tables or collections (if it stops, the message names the cause; see `mysql-prisma-tables-renamed` or `mongo-prisma-collections-renamed`). You usually cannot reach production: tell the user what to run.

In the deploy, in place of `prisma db migrate` alone:

```sh
prisma db sign --no-advance-ref
prisma db migrate
```

- Add `--force` to `db sign` where the change policy permits only migrations (usually production). It overrides only that refusal; the schema is still checked. Ask the user before running it against production yourself.
- Run from a checkout of the deployed commit. `--no-advance-ref` keeps the checkout unchanged.
- A database created during or after the deploy needs only `db migrate`. `db sign` on an empty database fails.
- If one script both upgrades old databases and creates new ones (with `--force` on its `db sign` where the first point says):

  ```sh
  verify=$(prisma db verify --signature-only --json || true)
  case "$verify" in
    *'"code":"CONTRACT.SIGNATURE_MISSING"'*) ;;
    *) prisma db sign --no-advance-ref ;;
  esac
  prisma db migrate
  ```

- A database behind in application migrations only: `prisma db sign --no-advance-ref <last applied migration directory>` (the last `app` row of `prisma migration log`), then `prisma db migrate`. One behind in an extension's migrations must be brought up to date with the old release first.
- Do not add `db sign` to the application's start script. Until a database is signed, clients log one `CONTRACT.SIGNATURE_MISMATCH` warning each; queries still run.
- After every database is deployed, `prisma db verify --signature-only` passes; then remove the `db sign` line.

## `prisma-contract-space-behind-deploy-sign`

Find the `8.0.0-rc.26` guard: `prisma db verify --signature-only --json`, then `prisma db sign --no-advance-ref` when the output contains `"situation":"releaseCandidateSchema"` or, on MySQL, MariaDB or MongoDB, an old storage hash. It no longer matches anything. If every database the deploy reaches was deployed at least once with `8.0.0-rc.26` or later, delete the `verify=` line and the `case` block, and keep `prisma db migrate`. If not, stop: the user deploys it once with `8.0.0-rc.26` to `8.0.0-rc.28` first. Never rewrite the guard to match `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`. The detection also matches this release's guard above, which matches `CONTRACT.SIGNATURE_MISSING`: keep that one.
