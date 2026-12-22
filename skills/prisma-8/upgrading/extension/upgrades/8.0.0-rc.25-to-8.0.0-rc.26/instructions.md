---
from: "8.0.0-rc.25"
to: "8.0.0-rc.26"
changes:
  - id: prisma-packages-are-peer-dependencies
    summary: |
      Every `@prisma/orm-*` package an extension's shipped code uses, another extension published from the Prisma repository included, is now a peer dependency, never an ordinary dependency. Move each such entry from `dependencies` (and `optionalDependencies`) to `peerDependencies`, and list it under `devDependencies` too, all at the same exact version.
    detection:
      glob: "**/package.json"
      matches:
        - '"(?:dependencies|optionalDependencies)"\s*:\s*\{[^}]*"@prisma/orm-'
  - id: facade-paths-an-application-uses
    summary: |
      The database packages (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo`) now publish only the paths an application, a generated file or the documentation imports. The paths they forwarded from the platform packages and no application needs are removed: every `utils` and `driver` path, every `relational-core` path but `relational-core/ast`, the `control` path of the adapter, driver and target, and most of the `adapter`, `target`, `components`, `contract`, `family-contract` and `family` paths. Each removed module is still published by a platform package, under that package's own name. An extension builds on the platform packages: run this guide's colocated script, which changes each such import to the platform package's path, then list each platform package the extension now imports as a peer dependency.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(utils|driver)(/[A-Za-z0-9_./-]*)?['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(adapter|builder|components|contract|relational-core|query-ast)['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb)/family-contract['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(builder/(?!runtime['\"`]|types['\"`])|components/(?!runtime['\"`])|contract/(?!types['\"`])|family-contract/(?!types['\"`])|family/(?!control['\"`])|relational-core/(?!ast['\"`])|migration-tools/(?!aggregate['\"`]|hash['\"`]|io['\"`]|spaces['\"`])|query-ast/(?!execution['\"`])|query-builder/|schema-ir/|value/)"
        - "['\"`]@prisma/orm-postgres/adapter/(?!column-types['\"`])"
        - "['\"`]@prisma/orm-sqlite/adapter/(?!codec-types['\"`]|column-types['\"`])"
        - "['\"`]@prisma/orm-(mysql|mariadb)/adapter/(?!codec-types['\"`])"
        - "['\"`]@prisma/orm-mongo/adapter/"
        - "['\"`]@prisma/orm-postgres/target/(?!codec-ids['\"`]|codec-types['\"`]|full-text['\"`]|migration['\"`]|operation-types['\"`]|planner-target-details['\"`]|runtime['\"`])"
        - "['\"`]@prisma/orm-sqlite/target/(?!codec-ids['\"`]|codec-types['\"`]|migration['\"`]|planner-target-details['\"`]|runtime['\"`])"
        - "['\"`]@prisma/orm-(mysql|mongo)/target/(?!codec-ids['\"`]|codec-types['\"`]|migration['\"`]|runtime['\"`])"
        - "['\"`]@prisma/orm-mariadb/target/(?!migration['\"`]|runtime['\"`])"
    script: ./scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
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
  - id: contract-types-exports-types-only
    summary: |
      The `contract-types` entry of `@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo` now declares types only, as it always exported at run time. Its declarations used to list runtime values, such as `coreHash`, that it never exported, so importing one compiled and then failed when the module loaded. Such an import now fails to compile with TS1362 or TS1361. Import the type with `import type`, or import the value from the path of the same package that exports it: `contract/types` or `family-contract/types` (`family-contract` on MongoDB). Imports of types do not change, and neither do generated `contract.d.ts` files.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/contract-types[''"]'
  - id: contract-signature-flag
    summary: |
      `prisma db verify --marker-only` is now `prisma db verify --signature-only`; the old flag is refused. Run this guide's colocated script: it changes the flag wherever it is written as a whole word, in `package.json` scripts, CI workflow files, shell scripts and code, including an argument array that spreads the command over several lines.
    detection:
      glob: "**/*"
      matches:
        - '(?<![\w-])--marker-only(?![\w-])'
    script: ./scripts/contract-signature-names/contract-signature-names.ts
  - id: contract-signature-error-codes
    summary: |
      Nine error codes are renamed. Six say SIGNATURE where they said MARKER, such as `CONTRACT.MARKER_MISSING`, now `CONTRACT.SIGNATURE_MISSING`; `MIGRATION.MARKER_MISMATCH` and `MIGRATION.MARKER_NOT_IN_HISTORY`, which reported one condition from two commands, are one code, `MIGRATION.SIGNATURE_NOT_IN_GRAPH`; `MIGRATION.MARKER_CAS_FAILURE` is `MIGRATION.CONCURRENT_CHANGE`. `CONTRACT.MARKER_REQUIRED` and `CONFIG.FAMILY_READ_MARKER_REQUIRED`, which no command raised, are gone. The script renames the nine wherever they are written outside Markdown, and lists the lines of Markdown that name them; remove code that matches the two removed ones.
    detection:
      glob: "**/*"
      matches:
        - '(?<![\w.])(?:CONTRACT|MIGRATION)\.MARKER_[A-Z_]+'
        - 'CONFIG\.FAMILY_READ_MARKER_REQUIRED'
    script: ./scripts/contract-signature-names/contract-signature-names.ts
  - id: contract-signature-json-fields
    summary: |
      In `--json` output the field `marker` is now `signature` (in `db verify`, `db init`, `db update` and each `perSpace` entry of `db init`, `db update` and `db migrate`), `markerHash` of `db migrate` is `signatureHash`, and the `db verify` mode `marker-only` is `signature-only`. The error values `orphanMarker` and `markerChanged` are `orphanSignature` and `signatureChanged`, and the scope of the client's warnings about the contract signature, `marker-verification`, is `contract-signature-verification`. The script renames them where it can tell they are Prisma's; the guide says how to find the rest.
    detection:
      glob: "**/*"
      matches:
        - '--json[\s\S]*\.marker(?:Hash)?(?![\w$])'
        - '--json[\s\S]*\{[^{}]*(?<![\w$.])marker(?:Hash)?(?![\w$])[^{}]*\}\s*=(?![=>])'
        - '\bdb\s+(?:verify|init|update|migrate)\b[^\n]*--json[^\n]*\.marker'
        - "['\"`](?:orphanMarker|markerChanged|marker-only|marker-verification)['\"`]"
    script: ./scripts/contract-signature-names/contract-signature-names.ts
  - id: contract-signature-published-names
    summary: |
      Every name the platform packages published with Marker in it says Signature: a type that stands alone in an import says `ContractSignature`, such as `MarkerDestination`, now `ContractSignatureDestination`, and the adapter methods `readMarker`, `readAllMarkers`, `initMarker` and `updateMarker` are `readSignature`, `readAllSignatures`, `initSignature` and `updateSignature`; the outcome of signing a space, `SpaceSignature`, is `SpaceSignOutcome`. The path `@prisma/orm-target-mysql/target/marker-lock` is `@prisma/orm-target-mysql/target/signature-lock`. The script renames a name where a file imports it from an `@prisma/orm-*` package, and a renamed member where such a file reads, writes or declares it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\w$])(?:buildSignMarkerBootstrapQueries|MARKER_LOCK_TIMEOUT_SECONDS|withMarkerReadErrorHandling|VERIFY_CODE_MARKER_MISSING|VERIFY_CODE_HASH_MISMATCH|ContractMarkerRecordLike|SpaceMarkerHashConflict|parseContractMarkerRow|rethrowMarkerReadError|errorMarkerReadFailed|errorMarkerRowCorrupt|ContractMarkerRecord|contractHashAtMarker|parseMarkerRowSafely|SpaceMarkerConflict|MarkerCheckSection|VerifyMarkerOption|errorMarkerMissing|ContractMarkerRow|MarkerCheckResult|MarkerDestination|MarkerSwapFailure|SpaceMarkerRecord|acquireMarkerLock|errorHashMismatch|markerSwapFailure|releaseMarkerLock|MarkerOperations|MarkerReadResult|sameMarkerHashes|SpaceSignature|withMarkerLock|MarkerHashes|MarkerInsert|MarkerReader)(?![\w$])[^;]*?\bfrom\s*[''"]@prisma/orm-'
        - '@prisma/orm-[\s\S]*(?:\.\s*(?:bootstrapSignMarkerQueries|databaseMarkerHashBySpace|currentMarkerStorageHash|currentMarkerInvariants|readMarkerDiscriminated|currentMarkerHash|markerRowsBySpace|markerInvariants|markersBySpaceId|holdMarkerLock|markerLocation|readAllMarkers|currentMarker|orphanMarkers|insertMarker|markerReader|updateMarker|verifyMarker|markerCheck|markerDrift|initMarker|lockMarker|markerHash|readMarker|skipMarker|markerOps)(?![\w$])|(?:(?<!\$)\{|[,;])\s*(?:(?:readonly|async|public|private|protected|static|override)\s+)*(?:bootstrapSignMarkerQueries|databaseMarkerHashBySpace|currentMarkerStorageHash|currentMarkerInvariants|readMarkerDiscriminated|currentMarkerHash|markerRowsBySpace|markerInvariants|markersBySpaceId|holdMarkerLock|markerLocation|readAllMarkers|currentMarker|orphanMarkers|insertMarker|markerReader|updateMarker|verifyMarker|markerCheck|markerDrift|initMarker|lockMarker|markerHash|readMarker|skipMarker|markerOps)\s*\??\s*[:(]|\breadonly\s+(?:bootstrapSignMarkerQueries|databaseMarkerHashBySpace|currentMarkerStorageHash|currentMarkerInvariants|readMarkerDiscriminated|currentMarkerHash|markerRowsBySpace|markerInvariants|markersBySpaceId|holdMarkerLock|markerLocation|readAllMarkers|currentMarker|orphanMarkers|insertMarker|markerReader|updateMarker|verifyMarker|markerCheck|markerDrift|initMarker|lockMarker|markerHash|readMarker|skipMarker|markerOps)\s*=)'
        - '@prisma/orm-target-mysql/target/marker-lock'
    script: ./scripts/contract-signature-names/contract-signature-names.ts
  - id: postgres-client-parts-early-access-names
    summary: |
      The PostgreSQL facade's `internal/options`, `internal/static-context`, `internal/transaction-members` and `internal/validate-contract` entries are removed. The parts of `postgres()` they exported have Early Access names on existing entries, and `PostgresRuntimeImpl` is renamed. Import `ea_connectWithBinding`, `ea_resolveOptionalPostgresBinding`, `Ea_PostgresBindingRules`, `ea_validateTransactionOptions`, `ea_validateCursorOptions`, `ea_toDriverCursorOptions`, `ea_buildPostgresQueryMembers` and `Ea_PostgresRuntimeImpl` from `@prisma/orm-postgres/runtime`, and `ea_buildPostgresStaticContext` and `ea_validatePostgresContract` from `@prisma/orm-postgres/static`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '@prisma/orm-postgres/internal/'
        - '@internal/postgres/internal/'
        - '(?<![\w$])PostgresRuntimeImpl(?![\w$])'
  - id: sql-prepared-query-early-access-names
    summary: |
      The `runtime/internal/prepared-query` entry of `@prisma/orm-family-sql` is removed, and so is `family-runtime/internal/prepared-query` on `@prisma/orm-postgres`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-sqlite`. Import `ea_preparedStatementQuery`, `ea_preparedStatementExecute`, `ea_transactionStart`, `ea_createTransactionStart`, `Ea_PreparedStatementQueryTarget`, `Ea_PreparedStatementExecuteTarget` and `Ea_TransactionStartTarget` from `@prisma/orm-family-sql/runtime` (or a facade's `family-runtime` entry). The entry's other names are no longer exported.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - 'runtime/internal/prepared-query'
  - id: extension-code-reads-required-capabilities
    summary: |
      A contract of every database, MongoDB included, stores what it requires as `requiredCapabilities` in place of `capabilities`, with each key prefixed by who provides it: `conn.interactiveTransactions` for the connection, and `db.` for every other key. Extension code that reads `contract.capabilities` reads `contract.requiredCapabilities`: the list is sorted capability keys, so `contract.capabilities.sql.returning` becomes `contract.requiredCapabilities.includes('db.returning')`, and `contract.capabilities.postgres.distinctOn` becomes `contract.requiredCapabilities.includes('db.distinctOn')`. A contract built by hand, such as one in a test, renames its field and keys the same way. `computeProfileHash` from `@prisma/orm-framework/contract/hashing` takes `requiredCapabilities` in place of `capabilities`. `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities`, `sqliteAdapterCapabilities`, `lockOptionCapabilities` and `lockStrengthCapabilities` are lists of keys too, such as `['conn.interactiveTransactions', 'db.enums', …]`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bcontract\s*(?:\?\.|\.)\s*capabilities\b'
        - '\.capabilities\s*(?:\?\.|\.)\s*(?:sql|postgres)\b|\.capabilities\s*(?:\?\.)?\[\s*[''"](?:sql|postgres)\b'
        - '\bcapabilities[''"]?\s*:\s*\{\s*[''"]?(?:sql|postgres)[''"]?\s*:'
        - '\bcomputeProfileHash\s*\('
        - '\b(?:(?:mysql|mariadb|sqlite)AdapterCapabilities|lockOptionCapabilities|lockStrengthCapabilities)\b'
        - 'Object\.(?:entries|keys|values)\(\s*[\w.?]*\.(?:required)?[cC]apabilities\b'
  - id: extension-stored-contract-needs-the-upgrade-script
    summary: |
      This release refuses to read a `contract.json` that a release candidate wrote, for every database, with `CONTRACT.VALIDATION_FAILED`, because it stores `capabilities`. A migration snapshot a release candidate wrote is refused before that, with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. Run the `contract-hash-inputs` script of this release on the extension package, which rewrites both, and then `prisma contract emit`, as the `contract-hash-inputs` instructions say, and publish the rewritten files. For PostgreSQL, see also `extension-contract-lists-required-capabilities` and the entries after it.
    detection:
      glob: "**/contract.json"
      matches:
        - '(?<![\s\S])(?![\s\S]*"requiredCapabilities")(?![\s\S]*"target"\s*:\s*"postgres")(?=[\s\S]*"targetFamily")[\s\S]*"capabilities"\s*:'
  - id: required-capabilities-as-list
    summary: |
      A contract's `requiredCapabilities` and a component's `capabilities` are lists of keys, such as `['db.returning']`, not maps grouped by namespace as `8.0.0-rc.25` wrote them (`{ sql: { returning: true }, postgres: { distinctOn: true } }`) or by prefix as a development build did (`{ db: { returning: true } }`). Code that read `requiredCapabilities.db.returning` checks `requiredCapabilities.includes('db.returning')`, and a target, adapter or driver declares `capabilities: ['db.returning']`, each key renamed as `extension-code-reads-required-capabilities` says; one that still declares the grouped form is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID`. Removed: `mergeCapabilityMatrices` and `CapabilityMatrix` (`@prisma/orm-framework/components`, replaced by `unionCapabilityKeys`), `isCapabilityKey`, `CapabilityKey`, `capabilitiesFromKeys`, `CapabilitiesFromKeys`, `capabilityKeysOf` and `CapabilityKeysOf` (`@prisma/orm-family-sql/contract-ts/contract-builder`), `isCapabilityProvider` (`@prisma/orm-family-sql/contract`), `missingCapability` and `CapabilityRequirement` (`@prisma/orm-family-sql/relational-core`), and `postgresRequiredCapabilities` and `PostgresRequiredCapabilities` (`@prisma/orm-postgres/config`). Changed: `DatabaseCapabilities` and `ConnectionCapabilities` are lists of keys, `InteractiveTransactionsCapability` is the key `'conn.interactiveTransactions'`, and `GatedMethod`'s second type argument is a key such as `'db.distinctOn'`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - 'requiredCapabilities\??\.(db|conn)\b'
        - 'requiredCapabilities(\?\.)?\[\s*[''"](db|conn)[''"]'
        - '\b(mergeCapabilityMatrices|CapabilityMatrix|isCapabilityKey|CapabilityKey|capabilitiesFromKeys|CapabilitiesFromKeys|capabilityKeysOf|CapabilityKeysOf|isCapabilityProvider|missingCapability|CapabilityRequirement|[Pp]ostgresRequiredCapabilities)\b'
        - '\b(DatabaseCapabilities|ConnectionCapabilities|InteractiveTransactionsCapability)\b'
        - '\bGatedMethod\s*<[^>]*\{\s*[''"]?(db|conn|sql|postgres)\b'
        - '\bcapabilities[''"]?\s*:\s*\{\s*[''"]?(db|conn|sql|postgres)\b'
        - '[cC]apabilities\s*(?::[^=;]*)?=\s*(?:Object\.freeze\(\s*)?\{\s*[''"]?(?:db|conn|sql|postgres)[''"]?\s*:'
        - 'Object\.(?:entries|keys|values)\(\s*[\w.?]*\.(?:required)?[cC]apabilities\b'
  - id: extension-contract-lists-required-capabilities
    summary: |
      A PostgreSQL contract now lists every capability it requires. An extension's shipped contract requires what the oldest PostgreSQL version the extension supports provides, and the driver's: `defineContract({ requiredCapabilities: [...postgres15, ...postgresDriver], ... })`, or `requiredCapabilities: [...postgres15, ...postgresDriver]` for a `prismaContract` source. Each key names who provides it: `db.` for the database, `conn.` for the connection. Then run `prisma contract emit`, after the `contract-hash-inputs` script, and sign each test database again with `prisma db sign`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-postgres/(?:config|contract-builder)[''"]'
        - '@internal/postgres/(?:config|contract-builder)[''"]'
        - '\bprisma(?:7)?Contract\s*\('
  - id: extension-descriptor-declares-no-capabilities
    summary: |
      An extension's descriptors no longer declare capabilities. Remove the `capabilities` field from the extension's pack metadata and descriptors: an extension descriptor or pack ref that declares one no longer type-checks, and `prisma contract emit` no longer adds an extension's flags to the application's contract.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - 'kind\s*:\s*[''"]extension[''"][\s\S]*\bcapabilities\s*:\s*\{'
  - id: extension-capability-flags-removed
    summary: |
      PostgreSQL contracts no longer list `postgres.orderBy`, `postgres.limit`, `postgres.lateral`, `postgres.jsonAgg`, `postgres.returning`, `sql.enums`, `postgres.pgvector.cosine`, `postgres.postgis.geometry` or `postgres.paradedb/bm25`. Nothing read them, and no `db.` key replaces them. Remove any code that reads or writes them.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bpostgres\.(?:orderBy|limit|lateral|jsonAgg|returning)\b'
        - 'pgvector\.cosine|postgis\.geometry|paradedb/bm25'
  - id: extension-client-goes-by-the-contract
    summary: |
      The SQL runtime no longer adds the target's, adapter's, driver's and extensions' capabilities to the contract's. `createExecutionContext` ignores its `driver` option, and Prisma 9.0 removes it. A contract stores what it requires as `requiredCapabilities`, a sorted list of keys prefixed `db.` or `conn.`, such as `db.returning`. A contract built by hand, as in a test, lists every capability the code uses there, and `transaction()` needs it to require `conn.interactiveTransactions`.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\bcreateExecutionContext\s*\('
        - '\.transaction\s*\('
        - '\.capabilities\s*(?:\?\.|\.)\s*(?:sql|postgres)\b|\.capabilities\s*(?:\?\.)?\[\s*[''"](?:sql|postgres)\b'
        - '\bcapabilities[''"]?\s*:\s*\{\s*[''"]?(?:sql|postgres)[''"]?\s*:'
  - id: extension-capability-exports-moved
    summary: |
      `postgresAdapterCapabilities` is now empty, and Prisma 9.0 removes it. `POSTGRES_MIN_SERVER_VERSION`'s new home is `@prisma/orm-target-postgres/target/server-version-range`; its old import path keeps working until Prisma 9.0 removes it. `renderLoweredSql` ignores its last argument, the capabilities, and Prisma 9.0 removes it. `PostgresDatabaseSchemaNode.pgVersion` is replaced by `serverVersionNumber`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bpostgresAdapterCapabilities\b'
        - '\bPOSTGRES_MIN_SERVER_VERSION\b'
        - '\brenderLoweredSql\s*\('
        - '\bpgVersion\b'
  - id: data-type-param-keys
    summary: |
      A data type with a parameter schema now declares its parameters beside it as `paramKeys`, each one `'required'` or `'optional'`, in `sqlDataType(...)` from `@prisma/orm-family-sql/contract/data-type`, `mongoDataType(...)` from `@prisma/orm-family-mongo/contract/data-type` and `dataType(...)` from `@prisma/orm-framework/components/codec`. A declaration with `params` and no `paramKeys` no longer type-checks, and fails at run time with an `InvariantError`. A declaration without `params` must now have parameters that name no keys and narrow no values: the broad `DataTypeParams`, `{}` or `Record<never, never>`. So a declaration without `params` whose hooks are typed with other parameters, taken by `normalize`, `catalogParams` or `render` or returned by `fromReported`, or given as a type argument, no longer type-checks either: it must declare `params`. `params` is now typed as a Standard Schema (`StandardSchemaV1` from `@standard-schema/spec`), so a schema built by any copy of arktype is accepted without a cast and its refusals are honoured. A type constructor may map an argument only onto a key the data type's `paramKeys` declares.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?:(?<![\w$])(?:sqlDataType|mongoDataType)|(?<![\w$]|[\w$)\]]\.)dataType)\s*(?:<[\s\S]*?>)?\s*\([\s\S]*?\bparams\s*[:,}]'
        - '(?:(?<![\w$])(?:sqlDataType|mongoDataType)|(?<![\w$]|[\w$)\]]\.)dataType)\s*(?:<[\s\S]*?>)?\s*\([\s\S]*?\b(?:normalize|catalogParams|render|fromReported)\b'
  - id: data-type-schema-key-helpers-removed
    summary: |
      `objectSchemaKeys`, `requiredSchemaKeys` and `schemaKeysAllowing` are no longer exported by `@prisma/orm-framework/components` and `@prisma/orm-framework/components/codec`. Read a data type's parameters from its `paramKeys` instead, or call `requiredParamKeys(type)`. `DataType.params` is a Standard Schema: check parameters with `dataTypeParamsProblem(type, params)` or `params['~standard'].validate(value)`, not by calling it.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\w$])(?:objectSchemaKeys|requiredSchemaKeys|schemaKeysAllowing)(?![\w$])'
        - '\.params\s*(?:\?\.)?\s*\('
  - id: data-type-params-not-arktype
    summary: |
      `DataType.params`, `SqlDataType.params`, `DataTypeSpec.params` and `SqlDataTypeSpec.params` are a Standard Schema, not arktype's `Type`, so arktype's members on them no longer type-check: `dataType.params.and(...)`, `typeof dataType.params.infer`, `.allows(...)`, `.json` and the rest. `DataTypeSpec` from `@prisma/orm-framework/components/codec`, `SqlDataTypeSpec` from `@prisma/orm-family-sql/contract/data-type` and `MongoDataTypeSpec` from `@prisma/orm-family-mongo/contract/data-type` now depend on their parameter type, so an interface that extends one with no type argument, or with a type parameter, no longer compiles, and a function generic over the parameters that removes its own fields from a spec by rest destructuring and passes the rest on no longer type-checks.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '\.params\s*(?:\?\.|\.)\s*(?:and|or|merge|pipe|narrow|infer|inferIn|inferOut|json|expression|allows|assert|keyof|omit|pick|partial|describe|configure|onUndeclaredKey|onDeepUndeclaredKey|toJsonSchema|brand|satisfying)(?![\w$])'
        - '\bextends\s+(?:Sql|Mongo)?DataTypeSpec(?![\w$])'
        - '\{[^{}]*\.\.\.\s*([\w$]+)\s*\}\s*[=:][\s\S]*?(?:(?<![\w$])(?:sqlDataType|mongoDataType)|(?<![\w$]|[\w$)\]]\.)dataType)\s*(?:<[\s\S]*?>)?\s*\(\s*[^,()]+,\s*\1\s*,?\s*\)'
  - id: index-type-options-standard-schema
    summary: |
      An index type's options validator, `options` in `defineIndexTypes().add(...)` from `@prisma/orm-family-sql/contract/index-types`, is now typed as a Standard Schema (`StandardSchemaV1` from `@standard-schema/spec`) of the options an author writes, instead of arktype's `Type`. A registration written with arktype's `type(...)` needs no change, including one with a morph, a default or `.pipe`. Code that reads a registered entry's `options` back and calls it, whether from `entries`, from `registry.get(...)`, or through a value typed `IndexTypeEntry`, no longer type-checks: call `options['~standard'].validate(value)` and read its `issues` instead.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '^(?=[\s\S]*(?:\.entries\s*(?:\[|\.\w)|IndexTypeEntry|IndexTypeRegistry|indexTypeRegistryOf|defineIndexTypes|indexTypes))[\s\S]*\.options\s*(?:\?\.)?\('
  - id: extension-index-types-checked-for-prisma-schemas
    summary: |
      A Prisma schema read through `defineConfig` now receives each configured extension's index types, and checks them when it loads, as a TypeScript contract already did. An extension whose `indexTypes` registers a type another extension or the target also registers, or registers a type whose `accessMethod` differs from its literal, now makes every such schema fail to load with `CONTRACT.PACK_CONTRIBUTION_INVALID`, even a schema that does not use the type. Rename the conflicting type, or remove its `accessMethod`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bdefineIndexTypes\s*\('
  - id: control-api-ref-resolution-takes-migration-dir
    summary: |
      `resolveContractRef`, `resolveContractRefToSnapshot`, `resolveFromForPlan` and `resolveToForPlan`, from `@prisma/orm-toolchain/cli/control-api`, take one more required field in their options or context, `migrationDirResolution: { cwd, spaceMigrationsDir }`: the folder a path argument is resolved against, and the migrations folder of the space, such as `<project>/migrations/app`. A call without it no longer compiles.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:resolveContractRef|resolveContractRefToSnapshot|resolveFromForPlan|resolveToForPlan)\s*\('
  - id: read-the-database-config
    summary: |
      A family's control instance has two new required members, `readDatabaseConfig` and `databaseConfigLocation`, and so do the SQL family's control adapter (`SqlControlAdapter`, which also gains the required `recordDatabasePolicies`), the MongoDB family's control adapter (`MongoControlAdapter`) and the MongoDB runner's `ContractSignatureOperations`. The database's policies are read from what `readDatabaseConfig` returns, never from a contract signature's `meta.policies`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(ControlFamilyInstance|SqlControlAdapter|MongoControlAdapter|MarkerOperations|ContractSignatureOperations|SqlControlFamilyInstance|MongoControlFamilyInstance)\b'
  - id: policy-helpers-renamed
    summary: |
      `compareMarkerDatabasePolicies` and `MarkerDatabasePoliciesComparison` are renamed `compareDatabasePolicies` and `DatabasePoliciesComparison`, `databasePoliciesOf` takes the database's config (`DatabaseConfigRecord`) in place of a signature, and `errorMarkerPoliciesCorrupt` is replaced by `errorDatabasePoliciesCorrupt`, whose code is `CONTRACT.DATABASE_POLICIES_CORRUPT`; a role that may not read the policies gets the new `CONTRACT.DATABASE_POLICIES_READ_FAILED`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(compareMarkerDatabasePolicies|MarkerDatabasePoliciesComparison|databasePoliciesOf|errorMarkerPoliciesCorrupt)\b'
        - 'CONTRACT\.(?:MARKER_ROW_CORRUPT|SIGNATURE_ROW_CORRUPT)'
  - id: name-the-prisma-schema
    summary: |
      On PostgreSQL, Prisma's own tables are now in the schema `prisma`, not `prisma_contract`, and the `marker` table is replaced by `prisma.signatures`, one row per contract space, and `prisma.config`, which holds the database's policies. Extension code and tests that name `prisma_contract` in SQL, such as a query of `prisma_contract.marker` or a test helper that drops the schema to reset the database, must name `prisma`; a query of which contract a space is at must read `prisma.signatures`, and a query of the policies must read `prisma.config`.
    detection:
      glob: "**/*"
      contains:
        - "prisma_contract"
  - id: prisma-tables-api-breaks
    summary: |
      `@prisma/orm-target-postgres` no longer exports `buildControlTableBootstrapQueries` or `buildSignMarkerBootstrapQueries`, and `PostgresControlAdapter.signatureLocation` is typed `string`. A contract signature read (`ContractSignatureReadResult`) can return the new kind `earlier-release`, the runner's error codes include `MIGRATION.PRISMA_TABLES_MISSING`, and `ControlClient` has a new required method, `bringPrismaSpaceUpToDate`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      contains:
        - "buildControlTableBootstrapQueries"
        - "buildSignMarkerBootstrapQueries"
        - "markerLocation"
        - "signatureLocation"
        - "PostgresControlAdapter"
        - "MarkerReadResult"
        - "ContractSignatureReadResult"
        - "SqlMigrationRunnerErrorCode"
        - "ControlClient"
  - id: sqlite-prisma-tables-renamed
    summary: |
      On SQLite, Prisma's own tables `_prisma_marker` and `_prisma_ledger` are replaced by `prisma_signatures`, `prisma_config` and `prisma_ledger`. Extension code and tests that name the old tables in SQL must name the new ones: `prisma_signatures` for which contract a space is at (`signed_at` in place of `updated_at`), `prisma_config` for the policies, `prisma_ledger` for the ledger.
    detection:
      glob: "**/*"
      matches:
        - '\b_prisma_(?:marker|ledger)\b'
  - id: sqlite-prisma-tables-api-breaks
    summary: |
      `@prisma/orm-target-sqlite` no longer exports `MARKER_TABLE_NAME`, `LEDGER_TABLE_NAME` or `CONTROL_TABLE_NAMES` (and the `./target/control-tables` entry is gone), nor `buildControlTableBootstrapQueries` or `buildSignBootstrapQueries`. The table names are `PRISMA_TABLE_NAMES` and `RESERVED_TABLE_NAMES` from `./target/contract-free`. The SQLite migration runner, and a direct sign of a SQLite database, refuse with `MIGRATION.PRISMA_TABLES_MISSING` until Prisma's own tables exist; they no longer create them.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      contains:
        - "MARKER_TABLE_NAME"
        - "LEDGER_TABLE_NAME"
        - "CONTROL_TABLE_NAMES"
        - "target/control-tables"
        - "buildControlTableBootstrapQueries"
        - "buildSignBootstrapQueries"
  - id: kept-enum-member-route-removed
    summary: |
      The CLI no longer gives its own way to keep the data of an enum member that keeps its name: the two runs of `db update` through a temporary member, and the dropping of a target's `keepDataAdvice` for members that swap stored values. A target that still reports such a member as data loss gets its question with only the `keepDataAdvice` and `keepDataEdit` it gives. `KeepDataEdit.swapsValues` stays in the type, and nothing reads it.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\w$])swapsValues(?![\w$])'
  - id: mongo-runner-checked-policies-renamed
    summary: |
      The MongoDB runner's execute option `checkedPolicies` is renamed `policiesInForce`, and every contract space's runner now receives it. Code that passes `checkedPolicies` to the runner's `execute` must pass `policiesInForce` instead; the runner ignores the old name. Only that option is renamed: the `checkedPolicies` parameter of `updateSignature` (on `ContractSignatureOperations` and `MongoControlAdapter`) and of `signatureSwapFailure` keeps its name, so leave those as they are.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - '(?<![\w$])checkedPolicies(?![\w$])'
  - id: extension-migration-calls-use-framework-interface
    summary: |
      The MongoDB, MySQL and SQLite targets no longer publish a union of their own migration calls: `OpFactoryCall` from `@prisma/orm-target-mongo/target` and `/target/control`, `MysqlOpFactoryCall` and `SqliteOpFactoryCall` are gone, so a later 8.x release can add a migration factory. The published entry points use the framework's `OpFactoryCall` interface from `@prisma/orm-framework/components/control`, whose `factoryName` is any string: MongoDB's `planCalls()` result and `PlannerProducedMongoMigration` hold such calls, `renderOps()` and `renderCallsToTypeScript()` take them (`renderOps()` returns MongoDB operations), and SQLite's `RenameColumnCall.companions` and `RenameTableCall.companions` hold them. What to do:

      - Import the framework's `OpFactoryCall` in place of the removed names.
      - Where code reads a call's own properties, such as a MongoDB `CreateIndexCall`'s `collection`, narrow with `instanceof` the call class the target exports, and give a call of another class a default branch, as the example below shows.
      - A SQLite rename call's `indexReplacements` still gives each drop and create as its own class.
      - MongoDB's `planCalls()` no longer takes `statementCalls`.
      - MongoDB's `renderOps()` lowers a call that is not one of the MongoDB target's, such as an extension's, through its own `toOp()`, and refuses an operation that is not a MongoDB one with `MIGRATION.INVALID_OPERATION_ENTRY`. Give it calls whose operations are MongoDB operations.

      Migration files do not change: they call the migration factories, which are unchanged.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:MysqlOpFactoryCall|SqliteOpFactoryCall|planCalls|renderCallsToTypeScript|PlannerProducedMongoMigration|companions|statementCalls)\b'
        - 'import\s+(?:type\s+)?\{[^}]*\bOpFactoryCall\b[^}]*\}\s*from\s*[''"]@prisma/orm-target-mongo'
        - 'import\s+(?:type\s+)?\{[^}]*\brenderOps\b[^}]*\}\s*from\s*[''"]@prisma/orm-target-mongo'
        - 'import\s+(?:type\s+)?\*\s+as\s+\w+\s+from\s*[''"]@prisma/orm-target-mongo'
  - id: fragment-on-the-client
    summary: |
      The ORM client that `orm()` returns no longer has a `fragment` member: it holds only the contract's namespaces. `OrmClientRootMembers` is replaced by `FragmentMember`, and `fragmentMember<Contract>()` returns the member. The facade clients offer `fragment` themselves (`db.fragment`, `tx.fragment`, the static entry), and `SqliteOrm` and `MysqlOrm` are now only the namespace's models. A facade or client that offers `orm` adds `...fragmentMember<Contract>()` to its static members and to its transactions' members. The detection matches a file that names `OrmClientRootMembers`, `SqliteOrm` or `MysqlOrm`, calls `orm(`, or calls `fragment` on an ORM client or with field declarations.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<![\w$])(?:OrmClientRootMembers|SqliteOrm|MysqlOrm)(?![\w$])'
        - '(?<![\w$.])orm\('
        - '\.fragment\(\s*[^\s()]'
        - '(?<![\w$])orm\.fragment\('
  - id: aggregate-operation-names-after-8-0
    summary: |
      `orm()` refuses a contributed aggregate operation with `ORM.AGGREGATE_OPERATION_RESERVED` only when its name is one of the members a collection has in Prisma 8.0. An operation named like a member added later to the base collection class is installed, and its reducer takes the name on the collection. It never takes a name from a member that a user's own collection class declares. One new refusal: an operation named like a member every JavaScript object inherits, such as `valueOf` or `toString`, is now refused with the same error, where it used to be skipped without one. Rename such an operation.
  - id: update-all-explicit-type-argument
    summary: |
      `updateAll` and `updateAndCount` on an ORM collection now have two type parameters, because they also take a callback. A call that passes one explicit type argument, such as `drafts.updateAll<typeof drafts>({ ... })`, no longer compiles (TS2558). Remove the type argument: TypeScript infers both. Calls without a type argument do not change.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.(?:updateAll|updateAndCount)\s*<'
  - id: orm-fns-comparison-takes-field-input-type
    summary: |
      In an ORM callback, `fns.eq`, `fns.ne`, `fns.gt`, `fns.gte`, `fns.lt`, `fns.lte`, `fns.in` and `fns.notIn` now type a plain value compared with a model field as that field's input type, such as an enum's member union, as `p.status.eq(...)` and the `where` shorthand object already did. A value that is not of that type, such as `fns.eq(p.status, 'NOT_A_MEMBER')`, no longer compiles. Do not edit such a call: report it to the user with the value or narrowing you would propose, note that the condition would then match different rows than before, and ask.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<![\w$])fns\.(?:eq|ne|gte?|lte?|in|notIn)\('
  - id: prepared-declaration-param-spec-can-be-a-list
    summary: |
      `ParamSpec`, the type of each parameter in a prepared declaration (`@prisma/orm-family-sql/runtime`, and the `family-runtime` entry of each SQL database package, such as `@prisma/orm-postgres/family-runtime`), gains `many?: { elementNullable: boolean }`, for a parameter that holds a list. Code that is generic over a declaration, such as a function that wraps `prepare`, `prepareQuery` or `delegatingRuntime`, implements `PrepareMember` or `DelegatingRuntime`, or maps each parameter of a declaration to a value type, may no longer type-check where it treats every parameter as one value. Treat a spec with `many` as a list of its codec's values, or pass the declaration type on unchanged. The `ParamSpec` of `@prisma/orm-framework/operations`, for operation signatures, is a different type and does not change: leave code that uses only that one as it is.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\b(?:PrepareMember|prepareQuery|DelegatingRuntime|delegatingRuntime|ParamSpec)\b'
  - id: extension-middleware-handles-later-activities
    summary: |
      A middleware's hooks can now receive an activity, an ended result or a value of a kind a later 8.x release adds. `Activity` and `ActivityEndedResult` gain a member whose `kind` is a `FutureCase`, and `ActivityContext.mode` and `.scope`, `TransactionEnded.outcome`, `StatementEnded.outcome` and `.source`, `ClientActivityEnded.outcome` and `.source` and `ActivityFinalizedResult.outcome` accept any string beside their named values. Where a middleware checks every kind or value, with a `switch` or a `never` assignment, give it a branch for the rest, and act there as for a value it does not know: for example, cache nothing or pass the activity on. A middleware that narrows away `'statement'` and `'transaction'` and then reads a client activity's `contentHash` must instead check that the kind is a client kind, whose name always contains a hyphen (such as `orm-call`). `FutureCase` (from `@prisma/orm-framework/utils/types`) only stands for a later kind in the type, and no code can write it; at run time a later kind arrives under its own name, so check for the kinds the middleware knows. Likewise `StatementActivity.returns` accepts any string beside `'rows'` and `'stats'`, and `StatementEnded` gains a member whose `returns` is a `FutureCase`: read `rowCount` after `returns === 'rows'` and `stats` after `returns === 'stats'`, not in an `else` branch.

      Prisma 8.0 publishes `ClientActivityEnded`, `TransactionActivity` and `TransactionEnded` on `@prisma/orm-framework/components/runtime` only; `@prisma/orm-family-sql/runtime` no longer re-exports them.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:activity(?:Started|Ended|Finalized)|onQuery|onExecute|onActivity|onRow|beforeEncode)\s*[(:]'
  - id: extension-switches-over-later-values
    summary: |
      Sets of values that a later 8.x release may grow now say so in their types, so a `switch` that handles every value needs a `default` branch. They include a column default (`ColumnDefault`, kinds `'literal'` and `'function'`), a field's type (`ContractFieldType`, kinds `'scalar'`, `'valueObject'` and `'union'`), the partial filter of a document index (`Expr`), the database policies a ref declares (`ChangeStrategy`, `DataLossLevel`, `AccessWideningLevel`), a migration statement (`ResolvedMigrationStatement`, `ResolvedRenameStatement` and `MigrationStatementJson`, told apart by `kind` and `entity`), a migration subject (`MigrationSubject` and `MigrationSubjectJson`), a written value and its form (`WrittenValue`, `WrittenScalar`, `WrittenForm`), an argument type's kind (`ArgTypeKind`), the parts of the PSL document a target builds from a database (`PslDefaultValue`, `PslDefaultFunctionValue.name`, `PslAttributeArgument`, `PslAttributeTarget`), a string literal's quote (`StringLiteralQuote`), the PSL parser's symbols, scope resolutions, token kinds, syntax kinds and diagnostic codes (`PslSymbol`, `ScopeResolution`, `TokenKind`, `SyntaxKind`, `PslDiagnosticCode`), and what `init` passes a target's init contribution (`ContractSourceFormat`, and `ContractEntryInput` with kinds `'starter'` and `'prisma7-schema'`). Each is written `NonExhaustive<…>`, from `@prisma/orm-framework/utils/types`. A union of strings gains `(string & {})`; a union of objects gains a member whose `kind` is a `FutureCase`, a value no release has and no code can write, which stands for one a later release adds, and a migration statement also gains members whose `entity` is a `FutureCase`. Where code checks every value, with a `switch` or a `const unreachable: never = value` assignment, add a `default` branch. To keep the compiler's check that every kind the code knows is handled, assign the value there to `FutureCase` in place of `never`, as in `const later: FutureCase = value.kind`: a kind the code forgets is still a compile error. If your extension hands applications any of these sets, re-export the two helper types from every entry of the extension, as Prisma's own extensions do, since an entry can reach a set through types it does not name: `export type { FutureCase, NonExhaustive } from '@prisma/orm-framework/utils/types'`. Without it, an application file that imports only your extension and exports a value taken from such a set fails declaration emit with TS2742 under pnpm. An extension does not release with Prisma, so after an application upgrades Prisma the extension can be handed a value it does not know: in the `default` branch, refuse with the extension's own ordinary error, naming the unknown value and saying the extension needs a newer release, and never treat it as one of the values it knows. Where code reads a member's own property in an `else` branch, check for the kind it means instead. For example, ``arg.kind === 'positional' ? arg.value : `${arg.name}: ${arg.value}` `` over a `PslAttributeArgument` becomes a check of both kinds, `'positional'` giving `arg.value` and `'named'` giving `` `${arg.name}: ${arg.value}` ``, with any other kind refused, and a `contractEntry(input)` that handles `'prisma7-schema'` and then reads `input.mode` first checks `input.kind === 'starter'`. A table keyed by one of these sets, such as a `Record` from each value to a message, accepts any key once the set is open, so a lookup with a value a later release adds returns `undefined` although its type says otherwise: check that the key is present, for example with `Object.hasOwn(table, key)`, before using what it returns.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:ColumnDefault|ContractFieldType|ChangeStrategy|DataLossLevel|AccessWideningLevel|ResolvedMigrationStatement|ResolvedRenameStatement|MigrationStatementJson|MigrationSubject|MigrationSubjectJson|WrittenValue|WrittenScalar|WrittenForm|ArgTypeKind|PslDefaultValue|PslDefaultFunctionValue|PslAttributeArgument|PslAttributeTarget|StringLiteralQuote|PslSymbol|ScopeResolution|TokenKind|SyntaxKind|PslDiagnosticCode|ContractSourceFormat|ContractEntryInput|Expr)\b'
        - '\bcontractEntry\s*[(:]'
        - "\\.kind === 'positional' \\?"
  - id: extension-more-open-sets-of-values
    summary: |
      More sets of values that a later 8.x release may grow now say so in their types. Each is written `NonExhaustive<…>`, from `@prisma/orm-framework/utils/types`. A union of strings gains `(string & {})`; a union of objects gains a member whose `kind`, or whichever property tells its members apart (`reason`, `status`, `by`, `setting`, `format`), is a `FutureCase`, a value no release has and no code can write, which stands for one a later release adds. The sets:

      - an attribute spec's argument types (`ArgType` and `InspectableArgType`, by `kind`);
      - the declaration that owns a field in `UnsupportedAttribute.owner` and `UnresolvedTypeReference.owner`;
      - why a tagged literal has no written value (`ParsedWrittenScalar`'s `reason`);
      - the syntax of an `unwritable` `ReadRefusal`, and the result of `temporalToText()`;
      - a PostgreSQL extension node's `location`, and the `objectType` of a PostgreSQL, MySQL or SQLite migration operation's target details;
      - a branch of an ORM `combine()` include, and the `aliasSource` of a prepared statement's `decodeContext`;
      - why a tagged literal's text cannot be canonicalized (`TaggedLiteralCanonicalization`'s `reason`; `describeTaggedLiteralFailure()` now takes any string);
      - why `readWrittenScalar()` read no value (`WrittenScalarResult`'s `reason`, and its `found`), and why a generator function did not resolve (`GeneratorFunctionResolution`'s `reason`);
      - what a family's `signSpaces()` returns (`SpaceSignOutcome`'s `status`, and `SpaceSignConflict`'s `reason`), the `by` of a `FailedTypeChange` a target's runner reports, and the `setting` of a `DatabasePolicyDifference`;
      - the `format` of a contract source (`ContractSourceProvider`, as the config loaders return it).

      Prisma 8.0 no longer publishes `ArgTypeKind`, `InspectableArgType`, `PslDefaultValue`, `PslDefaultFunctionValue`, `WrittenScalarResult` or `readWrittenScalar`. Switch on the value's `kind` or `reason` without importing the union type. Write `ArgType<unknown, Ctx>` where the code wrote `InspectableArgType<Ctx>`. Read a tagged literal with the `writtenScalar` argument type: its `ParsedWrittenScalar` has no `written` value and carries the `reason` when the text cannot be read.

      What to do:

      - Where code checks every value, with a `switch` or a `const unreachable: never = value` assignment, add a `default` branch. To keep the compiler's check that every kind the code knows is handled, assign the value there to `FutureCase` in place of `never`, as in `const later: FutureCase = value.kind`: a kind the code forgets is still a compile error. If your extension hands applications any of these sets, re-export the two helper types from every entry of the extension, as Prisma's own extensions do, since an entry can reach a set through types it does not name: `export type { FutureCase, NonExhaustive } from '@prisma/orm-framework/utils/types'`. Without it, an application file that imports only your extension and exports a value taken from such a set fails declaration emit with TS2742 under pnpm.
      - An extension does not release with Prisma, so after an application upgrades Prisma the extension can be handed a value it does not know. In the `default` branch, refuse with the extension's own ordinary error, naming the unknown value and saying the extension needs a newer release, and never treat it as one of the values it knows.
      - For `ContractSourceProvider`'s `format`, branch on `'psl'` and `'typescript'` by name, and treat any other format as one the integration does not read, never as TypeScript.
      - A `describeUnsupportedAttribute` that reads `owner.node` first checks that `owner.kind` is `'model'`, `'compositeType'` or `'mixin'`, since the new member has no `node`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:ArgType|InspectableArgType|UnsupportedAttribute|UnresolvedTypeReference|describeUnsupportedAttribute|ParsedWrittenScalar|ReadRefusal|temporalToText|PostgresExtensionSchemaNode|IncludeCombineBranch|decodeContext|aliasSource)\b'
        - '\.objectType\b'
        - '\b(?:TaggedLiteralCanonicalization|describeTaggedLiteralFailure|canonicalizeTaggedLiteralBody|WrittenScalarResult|readWrittenScalar|GeneratorFunctionResolution|SpaceSignOutcome|SpaceSignConflict|signSpaces|FailedTypeChange|DatabasePolicyDifference|ContractSourceProvider|loadConfig|loadConfigForFile|loadConfigForSections)\b'
  - id: stored-files-format-version
    summary: |
      Every file Prisma stores now names its format version. An extension's bundled `contract.json`, and each contract snapshot under `migrations/snapshots/<hash>/`, has `"formatVersion": 1` where it had `"schemaVersion": "1"`. Every `migration.json` and `migrations/refs/head.json` starts with `"formatVersion": 1`. Release candidates up to `8.0.0-rc.29` still read a bundled `migration.json` or head ref without it, as the format a release candidate wrote. A bundled contract or snapshot a release candidate wrote stores what it requires as `capabilities`, which this release refuses until the `contract-hash-inputs` step of this release rewrites it. Later releases, `8.0.0` included, refuse such a file, with `CONTRACT.FORMAT_VERSION_MISSING` or `MIGRATION.FORMAT_VERSION_MISSING`, so an extension published without it fails to load there. Run the colocated script on the extension package, rebuild and republish before upgrading past `8.0.0-rc.29`. No hash changes.
    detection:
      glob: "**/*.json"
      matches:
        - '"schemaVersion"\s*:\s*"1"[\s\S]*"targetFamily"\s*:|"targetFamily"\s*:[\s\S]*"schemaVersion"\s*:\s*"1"'
        - '(?<![\s\S])(?![\s\S]*"formatVersion")[\s\S]*"migrationHash"\s*:'
        - '(?<![\s\S])(?![\s\S]*"formatVersion")(?=[\s\S]*"hash"\s*:)[\s\S]*"invariants"\s*:'
    script: ./scripts/stored-files-format-version/stored-files-format-version.ts
  - id: descriptor-self-consistency-takes-contract-json
    summary: |
      `assertDescriptorSelfConsistency`, from `@prisma/orm-postgres/migration-tools/spaces` (and the same path in the other facades and `@prisma/orm-toolchain`), takes the bundled contract as `contractJson` instead of its `target`, `targetFamily` and `storage`. It reads the contract's format version first.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bassertDescriptorSelfConsistency\s*\('
  - id: contract-space-from-json-reads-stored-files
    summary: |
      `contractSpaceFromJson`, from `@prisma/orm-postgres/migration-tools/spaces` (and the same path in the other facades and `@prisma/orm-toolchain`), takes the extension's id as `spaceId`, which its errors name, and reads its `contractJson`, each migration's `metadata` and its `headRef` as the stored files they are: each is read through its `formatVersion` (up to `8.0.0-rc.29`, a file a release candidate wrote without it is still read), and a `migration.json` or head ref in format version 1 with a field it does not know is refused. `headRef` is typed `unknown`; pass the imported `refs/head.json`, not an object built in code.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bcontractSpaceFromJson\s*[<(]'
  - id: canonicalize-contract-takes-version-from-serializer
    summary: |
      `canonicalizeContract` and `canonicalizeContractToObject`, from `@prisma/orm-framework/contract/hashing` (and `contract/hashing` in each facade), no longer take a `schemaVersion` option and write no version of their own. The canonical contract carries the `formatVersion` that the `serializeContract` you pass returns.

      Prisma 8.0 no longer publishes `canonicalizeContract`: write `JSON.stringify(canonicalizeContractToObject(contract, { serializeContract, normalizeStorage }), null, 2)`, with the same options it took.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bcanonicalizeContract(ToObject)?\s*\([\s\S]*?\bschemaVersion\s*:'
  - id: contract-serializer-prints-version-1
    summary: |
      A target's contract serializer that extends `SqlContractSerializerBase` (from `@prisma/orm-family-sql/family/ir`) or `MongoContractSerializerBase` (from `@prisma/orm-family-mongo/family/ir`) overrides the protected `printContractV1` where it overrode `serializeContract`. The base class's `serializeContract` adds `formatVersion: 1` around what `printContractV1` returns, and `deserializeContract` reads the version before it parses the rest.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\boverride\s+serializeContract\s*\('
  - id: contract-hash-inputs
    summary: |
      Every storage, profile and execution hash takes a new value, once: each now covers only its own section of the contract, and no longer the target or the family, and the rules that compute them do not change again within Prisma 8. An extension bundles its contract, migrations, head ref and snapshots with the old hashes, and this release refuses to load it. Run the colocated script on the extension package, rebuild, and publish a new version, with no new migration in it. The script also renames each contract's `capabilities` to `requiredCapabilities`, with keys prefixed by who provides them (`db.` or `conn.`), which this release requires.
    script: ./scripts/contract-hash-inputs/contract-hash-inputs.ts
---

# 8.0.0-rc.25 → 8.0.0-rc.26 — Extension author upgrade instructions

This release changes every hash Prisma stores, so an extension built for an earlier release does not load in it, and this release's version of the extension does not load in an earlier one. Publish a new version of the extension for this release, with no new migration in it.

## Order of the steps

Make the changes below in this order, and skip a step that does not apply to the extension:

1. Fix `package.json` before you run the install: move every `@prisma/orm-*` package the extension's shipped code uses to `peerDependencies`, and list it under `devDependencies` too, at `8.0.0-rc.26` (`prisma-packages-are-peer-dependencies`). Move the `prisma` package the extension builds with to the version whose `@prisma/orm-toolchain` dependency is exactly the ORM version the extension's `devDependencies` install, as [Choosing the `prisma` version](../../../../references/upgrade-app.md#choosing-the-prisma-version) describes. Read its dependencies, not its own number: `prisma` `8.0.0-rc.37` depends on `@prisma/orm-toolchain` `8.0.0-rc.26`. `prisma` `8.0.0-rc.36` runs the toolchain of `8.0.0-rc.25` beside this release's packages. Once the bundled files are upgraded, its commands fail with `CONTRACT.VALIDATION_FAILED` and "The contract file has no format version": that is this release's `CONTRACT.FORMAT_VERSION_MISSING` error, which the old toolchain reports under its own code. Then install.
2. Run the three scripts that rewrite import paths and names, in this order, and make the changes by hand that each one lists: `facade-paths-an-application-uses`, then `platform-paths-an-extension-uses`, then `contract-signature-names` (`contract-signature-flag` and the entries after it). Each later script reads what the earlier one wrote. Then change the imports of the PostgreSQL client's parts to their Early Access names (`postgres-client-parts-early-access-names`, `sql-prepared-query-early-access-names`), and any value imported from a database package's `contract-types` (`contract-types-exports-types-only`). Until step 5 emits the contract, its `contract.d.ts` still has the old shape, so a type check before then also reports errors in code that uses a client of that contract, such as tests. Some name the contract's `capabilities` or `requiredCapabilities`; others do not, such as `TS2349` "This expression is not callable" on a method that a capability enables, such as `.returning()`, `TS2339` on a field of the row such a query returns, and `TS2345` on a `transaction` callback. Do not fix those by hand: type-check again after step 5's `prisma contract emit`, and fix only what is left then.
3. Make the code changes, in any order: capabilities (`extension-code-reads-required-capabilities`, `required-capabilities-as-list`, `extension-descriptor-declares-no-capabilities`, `extension-capability-flags-removed`, `extension-client-goes-by-the-contract`, `extension-capability-exports-moved`), data types and index types (`data-type-param-keys` and the entries after it, `index-type-options-standard-schema`, `extension-index-types-checked-for-prisma-schemas`), the control API's contract resolvers (`control-api-ref-resolution-takes-migration-dir`), the database's config and Prisma's tables (`read-the-database-config`, `policy-helpers-renamed`, `name-the-prisma-schema`, `prisma-tables-api-breaks`, `sqlite-prisma-tables-renamed`, `sqlite-prisma-tables-api-breaks`), MongoDB and migration calls (`kept-enum-member-route-removed`, `mongo-runner-checked-policies-renamed`, `extension-migration-calls-use-framework-interface`), the ORM client (`fragment-on-the-client`, `aggregate-operation-names-after-8-0`, `orm-fns-comparison-takes-field-input-type`, `update-all-explicit-type-argument`, `prepared-declaration-param-spec-can-be-a-list`), sets of values that may grow (`extension-middleware-handles-later-activities`, `extension-switches-over-later-values`, `extension-more-open-sets-of-values`), and the stored-file APIs (`descriptor-self-consistency-takes-contract-json`, `contract-space-from-json-reads-stored-files`, `canonicalize-contract-takes-version-from-serializer`, `contract-serializer-prints-version-1`).
4. On PostgreSQL, write the list of capabilities the extension's contract requires (`extension-contract-lists-required-capabilities`, its step 1). Do not run `prisma contract emit` yet.
5. Bring the bundled files up to date: run the `stored-files-format-version` script, then the `contract-hash-inputs` script, then `prisma contract emit` once. That one emit also covers `extension-stored-contract-needs-the-upgrade-script`. If the emitted contract's storage hash differs from the one the script printed, follow `contract-hash-inputs` under "When the emitted contract gets a different storage hash". Then build, run the tests, sign each test database again (`extension-contract-lists-required-capabilities`, its step 4), and publish a new version with no new migration.

## Every Prisma package an extension uses is a peer dependency

### `prisma-packages-are-peer-dependencies`

An extension used to hold `@prisma/orm-framework`, its family (`@prisma/orm-family-sql` or `@prisma/orm-family-mongo`) and `@prisma/orm-toolchain` as ordinary dependencies, and only the target, such as `@prisma/orm-target-postgres`, as a peer dependency. Now every `@prisma/orm-*` package it uses is a peer dependency. The application lists those packages itself, beside its database package, and a package manager never gives a package its own copy of a peer dependency, so the extension shares the application's one copy of each. A version that does not match the application's is reported at install, instead of becoming a second copy whose values the application's copy does not recognise. When the packages that disagree are ones the application lists itself, npm refuses the install, and pnpm, Yarn and Bun install and print a peer dependency warning. A successful install does not prove the versions match, so read the peer warnings it prints. A monorepo whose applications are on different Prisma versions can still get two copies under npm workspaces and Bun's hoisted linker; keep such applications on one version, or use pnpm, Yarn or Bun's isolated linker.

In the extension's `package.json`, for every `@prisma/orm-*` entry under `dependencies` or `optionalDependencies`, an `@prisma/orm-extension-*` package included:

1. Move it to `peerDependencies`, keeping its exact version.
2. Add the same entry, at the same version, to `devDependencies`, so the extension's own build and tests install it. Add any entry already under `peerDependencies` to `devDependencies` too, if it is not there.

A package of ours that only the extension's tests use, such as a database package the tests run against, stays under `devDependencies` alone, at the same version; it is not a peer.

Before:

```json
"dependencies": {
  "@prisma/orm-family-sql": "8.0.0-rc.26",
  "@prisma/orm-framework": "8.0.0-rc.26",
  "@prisma/orm-toolchain": "8.0.0-rc.26"
},
"peerDependencies": {
  "@prisma/orm-target-postgres": "8.0.0-rc.26"
}
```

After:

```json
"devDependencies": {
  "@prisma/orm-family-sql": "8.0.0-rc.26",
  "@prisma/orm-framework": "8.0.0-rc.26",
  "@prisma/orm-target-postgres": "8.0.0-rc.26",
  "@prisma/orm-toolchain": "8.0.0-rc.26"
},
"peerDependencies": {
  "@prisma/orm-family-sql": "8.0.0-rc.26",
  "@prisma/orm-framework": "8.0.0-rc.26",
  "@prisma/orm-target-postgres": "8.0.0-rc.26",
  "@prisma/orm-toolchain": "8.0.0-rc.26"
}
```

Leave out a `dependencies` field that ends up empty. Then reinstall. The extension's code does not change.

## The database packages publish only what an application uses

### `facade-paths-an-application-uses`

#### What changed

From release 8.0 every path a Generally Available Prisma package publishes is kept until 9.0 (see [the versioning policy](https://github.com/prisma/orm/blob/v8.0.0-rc.26/docs/oss/versioning.md) for each package's level). So each database package (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-mongo`) now publishes only what applications and generated files import, where it used to forward the platform packages whole. An extension builds on the platform packages, the packages a database package is built from, and each removed path is still published by one of them, under its own name:

- `@prisma/orm-framework`: the contract types, the components and the general helpers.
- `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB: the database family's contract, query and migration code.
- `@prisma/orm-target-<database>`, such as `@prisma/orm-target-postgres`: the target, adapter and driver of one database.
- `@prisma/orm-toolchain`: the command-line tooling, such as the migration tools.

This guide's script rewrites each import of a removed path to the platform package. The application guide has a script of the same file name, which sends a few imports to the database package's own modules instead. The folder each sits in, `upgrading/app/` or `upgrading/extension/`, tells them apart.

#### Where the guide and its script are

This guide is part of the `prisma-8` skill. Read it, and run its scripts, from the skill of the newest published release, which [Step 0 of the upgrade reference](../../../../references/upgrade-extension.md#step-0--read-the-newest-releases-skill) unpacks in a folder outside the project. The commands in this guide name the copy that `prisma skills sync` writes into the project, `.agents/skills/prisma-8/` (or `.claude/skills/prisma-8/`, `.cursor/skills/prisma-8/` or `.windsurf/skills/prisma-8/`); put the newest release's folder in its place. The script sits beside this guide in that copy, for example:

```text
.agents/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

Run it from that copy, not from the one under `node_modules/@prisma/orm-<database>/skills/`: Node does not strip types from a file under `node_modules`, so it refuses to run the script there. You need Node.js 24 or later, which Prisma 8 already requires; it runs the TypeScript file directly. It may print an `ExperimentalWarning` about type stripping, which is harmless.

The script works on the folder you give it, or on the working directory, and every folder below it except `node_modules`, `dist`, `build`, folders whose name starts with a dot, and, in a git repository, the files and folders git ignores (through `.gitignore`, `.git/info/exclude` or the user's global ignore file). A file git tracks inside an ignored folder is still read, and so is the folder you give it, even if git ignores it. The two scripts that rewrite stored files, `stored-files-format-version` and `contract-hash-inputs`, also read a migrations folder that git ignores, and every file in it: nothing else writes those files again, and this release refuses a snapshot they have not upgraded. They recognise a migrations folder by what it holds, a contract snapshot store, a migration package or a ref file, directly or in a space folder. A copy of one inside a folder git ignores, such as `wip/`, is still skipped. The ignore rules of a nested repository or a submodule are not applied, so the scripts walk the folders it ignores. In a monorepo, a run at the repository root covers every package in it, and so does a run in each package that imports Prisma. The two scripts that read code with TypeScript, `platform-paths-an-extension-uses` and `contract-signature-names`, load the `typescript` package that code in the folder you give them would import, so where packages use different TypeScript versions, run those two once in each package. The two scripts that rewrite stored files, `stored-files-format-version` and `contract-hash-inputs`, are different: run each of them once per extension package, giving it the package's folder, as their sections say.

#### Run the script

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script from the folder that holds the skills copy, usually the extension root, and give it the folder to work on; `.` is the working directory, which is also the default. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts .
```

With another copy, replace `.agents` with `.claude`, `.cursor` or `.windsurf`. The script prints each file it changed. For example:

```ts
// before
import { extractCodecLookup } from '@prisma/orm-postgres/components/control';
import postgresPack from '@prisma/orm-postgres/target/pack';

// after the script
import { extractCodecLookup } from '@prisma/orm-framework/components/control';
import postgresPack from '@prisma/orm-target-postgres/target/pack';
```

#### Change by hand what the script cannot

##### Move the paths the database package still publishes

The script leaves a path the database package still publishes. In the extension's own code, change each one by hand to the platform path that owns it, from the reference below. Both names reach the same module, but an extension that names the database package depends on it, and the database package is the application's choice. Move a `vi.mock(…)` or `require.resolve(…)` of the path with its import, so they still name one module:

```ts
// before
import type { Char } from '@prisma/orm-postgres/target/codec-types';
import { delegatingRuntime } from '@prisma/orm-postgres/family-runtime';
vi.mock('@prisma/orm-postgres/family-runtime');

// after
import type { Char } from '@prisma/orm-target-postgres/target/codec-types';
import { delegatingRuntime } from '@prisma/orm-family-sql/runtime';
vi.mock('@prisma/orm-family-sql/runtime');
```

This command lists every string in the extension's own code that names the database package, imports and mocks alike:

```sh
grep -rnE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  "['\"\`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)['\"\`/]" *
```

A hit in a file Prisma generated, such as a `contract.d.ts`, stays.

An extension wraps the database package's client when it builds its own client from the database package's Early Access parts, the names that start with `ea_` or `Ea_`, as `@prisma/orm-extension-supabase` does: it takes `ea_buildPostgresQueryMembers`, `ea_connectWithBinding` and others from `@prisma/orm-postgres/runtime`, and `ea_buildPostgresStaticContext` and `ea_validatePostgresContract` from `@prisma/orm-postgres/static`. Such an extension keeps the database package as a peer dependency, and its imports of those parts stay. The script still rewrites the removed paths in it.

##### Mocks

Nothing to do: this script sends a `vi.mock(…)` or `require.resolve(…)` of a removed path to the same platform path as an `import` of it.

#### List the platform packages in `package.json`

An extension that does not yet list the platform packages as peer dependencies applies the `prisma-packages-are-peer-dependencies` change in this guide first. Its search below is still needed afterwards: the script's imports may name a platform package that change did not add.

The script's imports name platform packages, so the extension must list each one it now imports. This command prints the packages the code names; in a monorepo, run it in each package:

```sh
grep -rnoE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  '@prisma/orm-(framework|family-sql|family-mongo|target-[a-z]+|toolchain)' * \
  | sed 's/.*://' | sort -u
```

Add each one that `package.json` does not list yet to both `peerDependencies`, so the extension shares the application's copy, and `devDependencies`, so its own build and tests install it, then reinstall. On the release candidates every package has the database package's version, as the `prisma-packages-are-peer-dependencies` change in this guide says:

```json
"peerDependencies": {
  "@prisma/orm-family-sql": "<version of @prisma/orm-family-sql>",
  "@prisma/orm-framework": "<version of @prisma/orm-framework>"
},
"devDependencies": {
  "@prisma/orm-family-sql": "<version of @prisma/orm-family-sql>",
  "@prisma/orm-framework": "<version of @prisma/orm-framework>"
}
```

Without them, the type check below reports `TS2307 Cannot find module` for paths that are published.

When the extension's own code no longer imports the database package, remove it from `peerDependencies`, and keep it under `devDependencies` if the extension's tests run against it. Files Prisma generated for the tests, such as a test's `contract.d.ts`, import the database package and need no change.

An extension with a generated contract does not need the database package for it. Point the emitted `contract.d.ts` at a module of the extension's own: name it in the config's contract entry, map that name in `package.json` `imports`, and make the module re-export the platform packages' types. Then re-emit the contract. The PostgreSQL extensions pgvector, PostGIS and citext are set up this way in their repository.

```ts
// prisma.config.ts
import { typescriptContract } from '@prisma/orm-family-sql/contract-ts/config-types';

contract: {
  ...typescriptContract(contract, 'src/contract.json'),
  typesModule: '#contract-types',
},
```

```json
"imports": {
  "#contract-types": "./src/contract-types.ts"
}
```

```ts
// src/contract-types.ts
export type {
  Contract,
  ExecutionHashBase,
  FieldTypesFromDomain,
  NamespaceId,
  ProfileHashBase,
  StorageHashBase,
  ValueObjectTypesFromStorage,
} from '@prisma/orm-framework/contract/types';
export type {
  ColumnTypesFromStorage,
  ContractWithTypeMaps,
  RelationKeys,
  TypeMaps,
} from '@prisma/orm-family-sql/contract/types';
```

What the extension publishes decides what else it needs:

- If its bundler inlines the contract's types into its built files, as pgvector, PostGIS and citext do, the published package contains no `contract.d.ts` and needs neither the module nor the `imports` entry. Their published `package.json` lists only `dist` in `files` and has no `imports`.
- If its published files include a `contract.d.ts` that imports `#contract-types`, it must publish the module that name maps to, listed in `files` and built to a `.d.ts` if the source is not shipped, and keep the `imports` entry in its published `package.json`. Otherwise its users' builds fail to resolve the import.

#### Check the result

Run this in the folder you ran the script in. It searches the files the script reads, outside folders whose name starts with a dot, for a path the database packages no longer publish. This command lists every `@prisma/orm-<database>/…` path in them, then drops the paths each database package still publishes:

```sh
grep -rnoE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  '@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/[A-Za-z0-9_./$-]*' * \
  | grep -vE ':@prisma/orm-postgres/(adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|serverless|static|target|target/codec-ids|target/codec-types|target/full-text|target/migration|target/operation-types|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-sqlite/(adapter/codec-types|adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|static|target/codec-ids|target/codec-types|target/migration|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mysql/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|define-contract|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|static|target/codec-ids|target/codec-types|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mariadb/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|static|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mongo/(bson|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm|package.json|query-ast/execution|query-builder|runtime|static|target|target/codec-ids|target/codec-types|target/migration|target/runtime|value|vite-plugin-contract-emit)$'
```

Each line it prints is a file, a line and a path that is no longer published. A template literal with `${…}` in it shows as a path that ends at `$`, and a path built from parts shows as its first part. Change each one by the reference below. Two kinds of line the reference does not cover:

- `@prisma/orm-postgres/adapter/operation-types` in a stored migration snapshot comes from a release before `8.0.0-rc.12`, which removed that path. The script leaves it. Leave it too, or point it at `@prisma/orm-postgres/target/operation-types`.
- An `@prisma/orm-postgres/internal/…` path, or a `family-runtime/internal/prepared-query` path, belongs to the `postgres-client-parts-early-access-names` change in this guide.

Then run the type check, such as `tsc --noEmit`: an import of a path that is no longer published fails with `TS2307 Cannot find module`.


#### Reference

##### The paths that stay

Each database package still publishes these paths, and the script leaves them. The bare `target` and `family` exist only on PostgreSQL and MongoDB: each default-exports a pack, the object that describes the target or the family to the contract builder, `target` the database's and `family` its family's. `package.json` always stays. MariaDB has no `init`, the module `prisma orm init` loads for a database: its package does not publish one, so the missing `yes` is not a mistake.

| Path | PostgreSQL | SQLite | MySQL | MariaDB | MongoDB |
| --- | --- | --- | --- | --- | --- |
| `adapter/codec-types` |  | yes | yes | yes |  |
| `adapter/column-types` | yes | yes |  |  |  |
| `bson` |  |  |  |  | yes |
| `builder/runtime` | yes | yes | yes | yes |  |
| `builder/types` | yes | yes | yes | yes |  |
| `components/runtime` | yes | yes | yes | yes | yes |
| `config` | yes | yes | yes | yes | yes |
| `contract-builder` | yes | yes | yes | yes | yes |
| `contract-types` | yes | yes | yes | yes | yes |
| `contract/types` | yes | yes | yes | yes | yes |
| `control` | yes | yes | yes | yes | yes |
| `define-contract` |  |  | yes |  |  |
| `family` | yes |  |  |  | yes |
| `family-contract` |  |  |  |  | yes |
| `family-contract/types` | yes | yes | yes | yes |  |
| `family-runtime` | yes | yes | yes | yes | yes |
| `family/control` | yes | yes | yes | yes | yes |
| `init` | yes | yes | yes |  | yes |
| `migration` | yes | yes | yes | yes | yes |
| `migration-tools/aggregate` | yes | yes | yes | yes | yes |
| `migration-tools/hash` | yes | yes | yes | yes | yes |
| `migration-tools/io` | yes | yes | yes | yes | yes |
| `migration-tools/spaces` | yes | yes | yes | yes | yes |
| `orm` |  |  |  |  | yes |
| `orm-client` | yes | yes | yes | yes |  |
| `query-ast/execution` |  |  |  |  | yes |
| `query-builder` |  |  |  |  | yes |
| `runtime` | yes | yes | yes | yes | yes |
| `serverless` | yes |  |  |  |  |
| `static` | yes | yes | yes | yes | yes |
| `target` | yes |  |  |  | yes |
| `target/codec-ids` | yes | yes | yes |  | yes |
| `target/codec-types` | yes | yes | yes |  | yes |
| `target/full-text` | yes |  |  |  |  |
| `target/migration` | yes | yes | yes | yes | yes |
| `target/operation-types` | yes |  |  |  |  |
| `target/planner-target-details` | yes | yes |  |  |  |
| `target/runtime` | yes | yes | yes | yes | yes |
| `value` |  |  |  |  | yes |
| `vite-plugin-contract-emit` | yes | yes | yes | yes | yes |

##### What the script writes

The script:

- rewrites only a path that release `8.0.0-rc.25` published and this change removes. It leaves every other path: one an older release removed, and the `internal/…` paths that the `postgres-client-parts-early-access-names` change in this guide removes.
- changes every string that is exactly such a path, in single quotes, double quotes, or backticks with nothing interpolated, wherever it is in the file, and edits nothing else.
- cannot rewrite a path built from parts.

The paths below are under `@prisma/orm-<database>/`, and each row skips the paths that stay.

| Removed path | Its replacement | Example |
| --- | --- | --- |
| under `adapter/`, `driver/` and `target/` | the same path in `@prisma/orm-target-<database>` | `@prisma/orm-postgres/target/types` becomes `@prisma/orm-target-postgres/target/types`; `@prisma/orm-mariadb/adapter/control` becomes `@prisma/orm-target-mariadb/adapter/control` |
| under `components/`, `contract/` and `utils/` | the same path in `@prisma/orm-framework` | `@prisma/orm-postgres/utils/casts` becomes `@prisma/orm-framework/utils/casts` |
| under `family-contract/` | the family package, with `family-contract` renamed to `contract`; `canonicalization-hooks` goes to `contract/normal-form`, its name in this release, where `normalizeSqlStorage` or `normalizeMongoStorage` replaces the old hooks object (see the `contract-hash-inputs` change) | `@prisma/orm-postgres/family-contract/index-types` becomes `@prisma/orm-family-sql/contract/index-types`; `@prisma/orm-mongo/family-contract/data-type` becomes `@prisma/orm-family-mongo/contract/data-type` |
| under `family/` | the same path in `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB | `@prisma/orm-postgres/family/pack` becomes `@prisma/orm-family-sql/family/pack`; `@prisma/orm-mongo/family/ir` becomes `@prisma/orm-family-mongo/family/ir` |
| under `builder/`, `relational-core/` and `schema-ir/` (PostgreSQL, SQLite, MySQL and MariaDB) | the same path in `@prisma/orm-family-sql` | `@prisma/orm-sqlite/relational-core/plan` becomes `@prisma/orm-family-sql/relational-core/plan` |
| under `query-ast/`, `query-builder/` and `value/` (MongoDB) | the same path in `@prisma/orm-family-mongo` | `@prisma/orm-mongo/query-ast/control` becomes `@prisma/orm-family-mongo/query-ast/control` |
| `migration-tools/contract-snapshot-store` | the same path in `@prisma/orm-toolchain` | `@prisma/orm-postgres/migration-tools/contract-snapshot-store` becomes `@prisma/orm-toolchain/migration-tools/contract-snapshot-store`. The `platform-paths-an-extension-uses` change, in the same release, then stops publishing that path; its guide says what to do |

A row also covers its folder's own path, with no subpath, where the database package published one:

- On PostgreSQL, SQLite, MySQL and MariaDB: `adapter`, `builder`, `components`, `contract`, `driver`, `family-contract`, `relational-core` and `utils`.
- On MongoDB: `adapter`, `components`, `contract`, `driver`, `query-ast` and `utils`.

##### The platform path that owns each path that stays

| Path that stays, under `@prisma/orm-<database>/` | The platform path that owns it |
| --- | --- |
| `adapter/codec-types`, `adapter/column-types` | the same path in `@prisma/orm-target-<database>` |
| `target/codec-ids`, `target/codec-types`, `target/full-text`, `target/migration`, `target/operation-types`, `target/planner-target-details`, `target/runtime` | the same path in `@prisma/orm-target-<database>` |
| the bare `target`, imported for its default (PostgreSQL and MongoDB) | `@prisma/orm-target-<database>/target/pack` |
| the bare `family`, imported for its default (PostgreSQL and MongoDB) | `@prisma/orm-family-sql/family/pack`, or `@prisma/orm-family-mongo/family/pack` |
| `builder/runtime`, `builder/types`, `orm-client`, `relational-core/ast` | the same path in `@prisma/orm-family-sql` |
| `family/control` | `@prisma/orm-family-sql/family/control`, or `@prisma/orm-family-mongo/family/control` |
| `family-contract/types` (PostgreSQL, SQLite, MySQL and MariaDB), the bare `family-contract` (MongoDB) | `@prisma/orm-family-sql/contract/types`, or `@prisma/orm-family-mongo/contract` |
| `family-runtime` | `@prisma/orm-family-sql/runtime`, or `@prisma/orm-family-mongo/runtime` |
| `orm`, `query-builder`, `query-ast/execution`, `value` (MongoDB) | the same path in `@prisma/orm-family-mongo` |
| `components/runtime`, `contract/types` | the same path in `@prisma/orm-framework` |
| `migration-tools/aggregate`, `migration-tools/hash`, `migration-tools/io`, `migration-tools/spaces`, `vite-plugin-contract-emit` | the same path in `@prisma/orm-toolchain` |
| `migration` | `@prisma/orm-target-<database>/target/migration`; on MariaDB, `@prisma/orm-target-mysql/target/migration`, with `Migration` from `@prisma/orm-target-mariadb/target/migration` |

The other paths that stay are the database package's own modules: `config`, `contract-builder`, `contract-types`, `control`, `define-contract`, `init`, `runtime`, `serverless`, `static` and `bson`.

`runtime` also re-exports a few names from the platform packages. Import each from its owner:

| Database | Name in `runtime` | Its platform owner |
| --- | --- | --- |
| PostgreSQL | `param` | `@prisma/orm-family-sql/relational-core/expression` |
| PostgreSQL | `InteractiveTransactionsCapability` | `@prisma/orm-family-sql/runtime` |
| PostgreSQL | `PostgresFullTextMethods` | `@prisma/orm-target-postgres/target/full-text` |
| PostgreSQL | `IsolationLevel` | `postgresIsolationLevels` from `@prisma/orm-target-postgres/target/runtime` |
| SQLite | `param` | `@prisma/orm-family-sql/relational-core/expression` |
| SQLite | `IsolationLevel` | `sqliteIsolationLevels` from `@prisma/orm-target-sqlite/target/runtime` |
| MySQL | `param` | `@prisma/orm-family-sql/relational-core/expression` |
| MySQL | `MysqlPoolOptions` | `@prisma/orm-target-mysql/driver/runtime` |
| MySQL | `IsolationLevel` | `mysqlIsolationLevels` from `@prisma/orm-target-mysql/target/runtime` |
| MariaDB | `param`, `IsolationLevel`, `MariadbPoolOptions` | the MySQL owners above, `MariadbPoolOptions` being `MysqlPoolOptions`; MariaDB's `runtime` takes them from `@prisma/orm-mysql/runtime` |
| MongoDB | `MongoBinding` | `@prisma/orm-target-mongo/driver/runtime` |
| every database | `isStructuredError` | `@prisma/orm-framework/utils/structured-error` |

The rest of `runtime` is the database package's own, with no platform owner. An extension does not import a database package's own module, unless it wraps that package's client as described above.

## The platform packages publish only the paths extensions use

### `platform-paths-an-extension-uses`

#### What changed

From release 8.0 every path and name a Generally Available Prisma package publishes is kept until 9.0, except a name that starts with a maturity level (`ea_`, `preview_` or `rc_`, or `Ea_`, `Preview_` or `Rc_` for a type or a class), which may still change in a later release. An Early Access package, such as `@prisma/orm-sqlite`, makes no such promise (see [the versioning policy](https://github.com/prisma/orm/blob/v8.0.0-rc.26/docs/oss/versioning.md)). So the platform packages, the packages an extension builds on, stop publishing the paths that nothing outside their own package imported:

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

Prisma 8.0 no longer publishes `SqlRuntimeParamRefMutator`: only the SQL runtime uses it.

An `InvariantError` from this release has only the new field, and its `name` is `'InvariantError'`, so a check for `isPrismaInternalError` or for `error.name === 'InternalError'` no longer recognises it. To recognise it, call `isInvariantError(error)`.

#### Run the scripts

The `facade-paths-an-application-uses` change, in the same release, sends imports of removed database-package paths to the platform packages, and some of those paths are removed here. So run its script first, then this one. This guide's script sits beside it in the agent skills copy of the `prisma-8` skill, for example:

```text
.agents/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts
```

Commit your work first, so the script's changes can be reviewed and undone with git. Then run it from the folder that holds the skills copy, and give it the folder to work on; `.` is the working directory, which is also the default:

```sh
node .agents/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts .
```

As with the other script, run it from the skills copy, not from `node_modules`, with Node.js 24 or later. It reads each file with the project's own TypeScript compiler, so run it in a project whose `typescript` package is installed; if it finds none, it says so and stops without changing any file. It needs TypeScript 5 or 6: the `typescript` package of TypeScript 7 has no compiler API that a script can call. The script tries the project's `typescript` first, then one installed beside the script, and uses the first that has a compiler API. If neither has one, it changes no file, says that it needs TypeScript 5 or 6, and exits with code 1. Then do one of the two things its message offers:

- Leave the project unchanged: make an empty folder outside the project, write a `package.json` in it that holds `{"type": "module"}`, run `pnpm add typescript@5` in that folder, copy the script's `.ts` file into it, and run the copy with the project folder as its argument: `node <folder>/<script>.ts <project folder>`. Without that `package.json`, Node prints a `MODULE_TYPELESS_PACKAGE_JSON` warning, which is harmless.
- Install TypeScript 5 in the project for the run: `pnpm add -D typescript@5`, with `-w` added at the root of a pnpm workspace. This changes `package.json` and the lockfile, so after the run put back the `typescript` version you had, with `pnpm add -D typescript@<your version>` (with `-w` again where you used it), or `pnpm remove typescript` if the project had none; do not use `git checkout` on those files, which would also undo the other uncommitted changes the upgrade made to them.

If the script fails on an error it did not expect, it says "The script failed on an unexpected error, before it changed any file. This is a fault in the script; report it to Prisma with this output", prints the stack trace, and exits with code 1.

It skips `node_modules`, `dist`, `build`, folders whose name starts with a dot, and, in a git repository, the files and folders git ignores.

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

#### What the script lists

- An import of a name no published path exports any more, such as `planIssues` from `@prisma/orm-target-postgres/target` or `target/issue-planner`, `MigrationToolsError` from `@prisma/orm-toolchain/migration-tools`, `validateSqlContractFully` from `@prisma/orm-family-sql/contract`, `Tokenizer` from `@prisma/orm-framework/psl-parser/tokenizer` or `BuiltinFunctions` from `@prisma/orm-family-sql/relational-core/functions`.
- A namespace import, an `export *`, a dynamic `import()` or a `require` of a path whose names are no longer published together, and one it moved, so you check the names it uses.
- A `vi.mock` or `jest.mock` of a path this change moves. Point the mock at the module the code under test now imports, and rename what its factory returns.
- A file that re-exports a renamed name under its old name. Rename the name where the project imports it, then drop the alias, unless the alias is part of the extension's published API: dropping it there breaks the extension's users, so keep it until a release that may break them. When the project re-exports Prisma's error from a module of its own, every file that imports it from there uses the old name, which can mean a rename across most of the repository. The alias keeps those files compiling, so you can make that rename in a change of its own. Until then, make sure none of them tests the error's `name` against `'InternalError'`, which no error of this release has.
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

Every other name that is no longer published was a part of how Prisma builds itself. For a type, write the type your code needs in your own code; for `BuiltinFunctions`, the published `Functions` type from `@prisma/orm-family-sql/builder/types` covers the built-in functions and the extensions' functions together. For a function, copy what your extension uses into it, or open an issue on the Prisma repository that says what you need it for, so we can decide whether to publish it.

#### Check the result

Type-check and test the extension. The script renames a check of `name` against `'InternalError'` only in a comparison or a `case`. A test that matches the name another way, such as `expect.objectContaining({ name: 'InternalError' })`, keeps it and fails; search the project for `'InternalError'` and change each match that means Prisma's error to `'InvariantError'`. A local binding of the same name as a renamed import, such as a parameter destructured as `{ InternalError }`, keeps its name, and so does a member read through a local binding that has the name of a namespace import, such as `errors.InternalError` on a parameter `errors`. Then run the script again: once you have rewritten everything it listed, it changes nothing and lists only what you chose to keep, such as a re-export alias that is part of the extension's published API.

## `contract-types` exports types only

### `contract-types-exports-types-only`

`contract-types` is the entry a generated `contract.d.ts` imports its types from. At run time it exports nothing. Its type declarations used to say it also exported runtime values, such as `coreHash` or `CODEC_INSTANCE_KIND`, so this compiled and then failed when the module loaded, with `SyntaxError: The requested module '@prisma/orm-postgres/contract-types' does not provide an export named 'coreHash'`:

```ts
import { coreHash } from '@prisma/orm-postgres/contract-types';
```

It now fails to compile: `error TS1362: 'coreHash' cannot be used as a value because it was exported using 'export type'`. Code that worked before still compiles: importing a type, and `typeof coreHash`, are unchanged.

In each file the detection matches, look at each import from `contract-types`:

- If it imports only types, nothing changes. You may write it as `import type`.
- If the compiler reports a name in it as a value, import that name from the path of the same database package that exports it. Look for the name in `contract/types`, then in `family-contract/types` (on MongoDB, `family-contract`). No value comes from the codec types entry. Keep the type names in the `contract-types` import.

```ts
// before
import { coreHash, type Contract } from '@prisma/orm-postgres/contract-types';
// after
import type { Contract } from '@prisma/orm-postgres/contract-types';
import { coreHash } from '@prisma/orm-postgres/contract/types';
```

An extension that builds on the platform packages can import the same value from the platform package instead, as the `facade-paths-an-application-uses` script does for the other paths. Run the type checker after that script.

## The contract marker is now the contract signature

Each database records, per contract space, which contract it was last signed with: the contract's hashes, when it was signed, and the invariants it holds. Prisma called this record the contract marker; it is now the contract signature, after `db sign`, the command that writes it. Every name the platform packages published with the old word now says signature.

If you do nothing:

- An extension or target that imports a renamed name, such as `ContractMarkerRecord` or `MarkerDestination`, no longer type-checks, and an import of `@prisma/orm-target-mysql/target/marker-lock` fails to resolve.
- A target that implements `SqlControlAdapter` or `MongoControlAdapter` no longer implements them: the methods are now `readSignature`, `readAllSignatures`, `initSignature`, `updateSignature` and the others below, and the property `markerLocation` is `signatureLocation`.
- Code that matches an error code such as `CONTRACT.MARKER_MISSING` stops matching, and a runner that returns `MIGRATION.MARKER_ORIGIN_MISMATCH` or `MIGRATION.MARKER_CAS_FAILURE` (now `MIGRATION.SIGNATURE_ORIGIN_MISMATCH` and `MIGRATION.CONCURRENT_CHANGE`) no longer type-checks against `SqlMigrationRunnerErrorCode` or `MongoMigrationRunnerErrorCode`.
- A `log` that filters the client's warnings by their scope, `marker-verification`, stops matching them: the scope is now `contract-signature-verification`.
- In JavaScript, or a project that does not type-check, `verifyMarker: false` on a client is ignored without an error, and the check the client makes on its first use of the database comes back on.
- A CI step or script that runs `prisma db verify --marker-only` fails.

The new word renames no table, column, row, lock name or grant by itself, and a target's own tables keep their names. Other changes of this release do move Prisma's own tables: on PostgreSQL to `prisma.signatures` and `prisma.config` (`name-the-prisma-schema`, `prisma-tables-api-breaks`), and on SQLite to `prisma_signatures`, `prisma_config` and `prisma_ledger` (`sqlite-prisma-tables-renamed`). On MySQL and MariaDB the table is still named `_prisma_marker`.

### `contract-signature-flag`, `contract-signature-error-codes`, `contract-signature-json-fields`, `contract-signature-published-names`

#### What changed

The flag, the codes, the values and the `--json` fields change as for an application: `db verify --marker-only` is `--signature-only`; the codes `CONTRACT.MARKER_*` and `MIGRATION.MARKER_LOCK_TIMEOUT` and `MIGRATION.MARKER_ORIGIN_MISMATCH` say `SIGNATURE`, `MIGRATION.MARKER_MISMATCH` and `MIGRATION.MARKER_NOT_IN_HISTORY` are one code, `MIGRATION.SIGNATURE_NOT_IN_GRAPH`, and `MIGRATION.MARKER_CAS_FAILURE` is `MIGRATION.CONCURRENT_CHANGE`; `CONTRACT.MARKER_REQUIRED` and `CONFIG.FAMILY_READ_MARKER_REQUIRED` and their factories `errorMarkerRequired` and `errorFamilyReadMarkerSqlRequired` are gone; the `--json` fields `marker` and `markerHash` are `signature` and `signatureHash`; the error values `orphanMarker` and `markerChanged` are `orphanSignature` and `signatureChanged`; the scope of the client's warnings, `marker-verification`, is `contract-signature-verification`. The `meta` of `migration status`'s warning for a signature outside the migration graph names the space as `spaceId`, as `db migrate`'s error with the same code does; it said `space`.

The published path `@prisma/orm-target-mysql/target/marker-lock` is `@prisma/orm-target-mysql/target/signature-lock`. A type that stands alone in an import says `ContractSignature`, so it is not read as a function or attribute signature; a member of an interface says `signature`. Each published name below is renamed:

| Before | Now |
| --- | --- |
| `acquireMarkerLock` | `acquireSignatureLock` |
| `bootstrapSignMarkerQueries` | `bootstrapSignQueries` |
| `buildSignMarkerBootstrapQueries` | `buildSignBootstrapQueries` |
| `contractHashAtMarker` | `contractHashAtSignature` |
| `ContractMarkerRecord` | `ContractSignatureRecord` |
| `ContractMarkerRecordLike` | `ContractSignatureRecordLike` |
| `ContractMarkerRow` | `ContractSignatureRow` |
| `currentMarker` | `currentSignature` |
| `currentMarkerHash` | `currentSignatureHash` |
| `currentMarkerInvariants` | `currentSignatureInvariants` |
| `currentMarkerStorageHash` | `currentSignatureStorageHash` |
| `databaseMarkerHashBySpace` | `databaseSignatureHashBySpace` |
| `errorHashMismatch` | `errorSignatureMismatch` |
| `errorMarkerMissing` | `errorSignatureMissing` |
| `errorMarkerReadFailed` | `errorSignatureReadFailed` |
| `errorMarkerRowCorrupt` | `errorSignatureRowCorrupt` |
| `holdMarkerLock` | `holdSignatureLock` |
| `initMarker` | `initSignature` |
| `insertMarker` | `insertSignature` |
| `lockMarker` | `lockSignature` |
| `MARKER_LOCK_TIMEOUT_SECONDS` | `SIGNATURE_LOCK_TIMEOUT_SECONDS` |
| `markerCheck` | `signatureCheck` |
| `MarkerCheckResult` | `ContractSignatureCheckResult` |
| `MarkerCheckSection` | `ContractSignatureCheckSection` |
| `MarkerDestination` | `ContractSignatureDestination` |
| `markerDrift` | `signatureDrift` |
| `markerHash` | `signatureHash` |
| `MarkerHashes` | `ContractSignatureHashes` |
| `MarkerInsert` | `ContractSignatureInsert` |
| `markerInvariants` | `signatureInvariants` |
| `markerLocation` | `signatureLocation` |
| `MarkerOperations` | `ContractSignatureOperations` |
| `markerOps` | `signatureOps` |
| `MarkerReader` | `ContractSignatureReader` |
| `markerReader` | `signatureReader` |
| `MarkerReadResult` | `ContractSignatureReadResult` |
| `markerRowsBySpace` | `signatureRowsBySpace` |
| `markersBySpaceId` | `signaturesBySpaceId` |
| `MarkerSwapFailure` | `ContractSignatureSwapFailure` |
| `markerSwapFailure` | `signatureSwapFailure` |
| `orphanMarkers` | `orphanSignatures` |
| `parseContractMarkerRow` | `parseContractSignatureRow` |
| `parseMarkerRowSafely` | `parseSignatureRowSafely` |
| `readAllMarkers` | `readAllSignatures` |
| `readMarker` | `readSignature` |
| `readMarkerDiscriminated` | `readSignatureDiscriminated` |
| `releaseMarkerLock` | `releaseSignatureLock` |
| `rethrowMarkerReadError` | `rethrowSignatureReadError` |
| `sameMarkerHashes` | `sameContractSignatureHashes` |
| `skipMarker` | `skipSignature` |
| `SpaceMarkerConflict` | `SpaceSignConflict` |
| `SpaceMarkerHashConflict` | `SpaceSignatureHashConflict` |
| `SpaceMarkerRecord` | `SpaceSignatureRecord` |
| `SpaceSignature` | `SpaceSignOutcome` |
| `updateMarker` | `updateSignature` |
| `VERIFY_CODE_HASH_MISMATCH` | `VERIFY_CODE_SIGNATURE_MISMATCH` |
| `VERIFY_CODE_MARKER_MISSING` | `VERIFY_CODE_SIGNATURE_MISSING` |
| `verifyMarker` | `verifyContractSignature` |
| `VerifyMarkerOption` | `VerifyContractSignatureOption` |
| `withMarkerLock` | `withSignatureLock` |
| `withMarkerReadErrorHandling` | `withSignatureReadErrorHandling` |

Prisma 8.0 no longer publishes nine of these new names: `buildSignBootstrapQueries`, `contractHashAtSignature`, `ContractSignatureCheckResult`, `ContractSignatureCheckSection`, `ContractSignatureOperations`, `ContractSignatureReader`, `ContractSignatureRecordLike`, `ContractSignatureRow` and `SpaceSignatureRecord`. The script leaves an import of the old name as it is and lists it under `Not renamed:`. Remove that import and what uses it: these are steps of Prisma's own migration commands and signature checks, which the `prisma` command and the control client's `dbVerify` run. A row you read passes to `parseContractSignatureRow`, which takes `unknown`, so it needs no type.

The client option `verifyMarker` is now `verifyContractSignature`, and its type `VerifyMarkerOption` is `VerifyContractSignatureOption`. The option turns on or off the check the client makes, on its first use of the database, of the database's contract signature against the contract the application carries. It is not named `verifySignature`, because beside options such as `jwtSecret` on `supabase()` that would read as checking a cryptographic signature.

#### Run the script

Commit your work first. Then run the script that sits beside this guide in the `prisma-8` skill, with the folder to work on; `.` is the working directory, which is also the default. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/contract-signature-names/contract-signature-names.ts .
```

It is the same script as the application guide's. In a code file that imports a renamed name from an `@prisma/orm-*` package, it renames that import and the file's uses of it; a name the file re-exports keeps the name the file exports (`export { ContractSignatureRow as ContractMarkerRow }`), so your own users are not broken. An object that holds the import in shorthand keeps its key: `{ errorMarkerMissing }` becomes `{ errorMarkerMissing: errorSignatureMissing }`. In a file that imports from such a package, it renames each renamed member where the file reads it (`.readMarker`), writes it as a key (`markerLocation: …`), or declares it in a class, interface or object (`async readMarker(…) {`, `markerLocation = …`, `readMarker = async (…) => …`), and in a type that names it as a string (`Pick<SqlControlAdapter<'postgres'>, 'readMarker'>`, `SqlControlAdapter<'postgres'>['readMarker']`). A variable, parameter, function or export your code declares keeps its name. In a file that uses a renamed name through an import, it reads the code with the project's own TypeScript compiler, so that a local binding of that name, such as a parameter destructured as `{ errorMarkerMissing }`, keeps its name, and so does a member read through a local binding that has the name of a namespace import, such as a parameter `errors` in a file that imports `@prisma/orm-framework/errors` as the namespace `errors`; if it finds no `typescript` package, it says so and stops without changing any file, and when it needs TypeScript and finds only TypeScript 7, it changes no file and exits with code 1, as `platform-paths-an-extension-uses` does. It also renames the path, the flag, the codes, the values and the `--json` fields, as the application guide says, prints each file it changed, and a second run changes nothing. It skips the files and folders git ignores. In Markdown files it changes nothing: it lists each place in them that names the old flag or an old code, or an old `--json` field on a line that runs `db verify`, `db init`, `db update` or `db migrate` with `--json`, because the sentence around it usually needs rewriting too, and a dated record, such as a changelog, should keep the old names. It prints them last, under `Not changed:`, one line each, as `file:line: old -> new`, and still exits with code 0. Change by hand the places that describe how the extension works now.

```ts
// before
import type { ContractMarkerRecord } from '@prisma/orm-framework/contract';
import { withMarkerLock } from '@prisma/orm-target-mysql/target/marker-lock';
async readMarker(driver, space): Promise<ContractMarkerRecord | null> { … }

// after the script
import type { ContractSignatureRecord } from '@prisma/orm-framework/contract';
import { withSignatureLock } from '@prisma/orm-target-mysql/target/signature-lock';
async readSignature(driver, space): Promise<ContractSignatureRecord | null> { … }
```

#### Read the script's changes before you commit them

The script finds names by searching the text of your code. It uses TypeScript only to tell a local binding of a renamed name from the import. So read its diff, and expect to fix a few lines by hand:

- **Names of your own that match Prisma's.** In a file that imports from an `@prisma/orm-*` package, a name of your own that is in the table of renamed names below is renamed whoever owns it, where it is a member, a key, a property read, or a quoted name after `[` or in `Pick<…>` and `Omit<…>`: your own `{ markerHash: … }`, `pin.currentMarker`, `updateMarker() {}`, `pin['currentMarker']`, `['markerHash', 'lat']` or `Pick<Mine, 'readMarker'>` becomes `signatureHash`, `currentSignature`, `updateSignature`, `pin['currentSignature']`, `['signatureHash', 'lat']` or `Pick<Mine, 'readSignature'>`. In a file that runs `db verify`, `db init`, `db update` or `db migrate` with `--json`, every `.marker`, `marker:` key (in an object, a type literal or an interface, `markerHash?:` included), `'marker'` string and destructured `marker` is renamed, yours included. A variable, parameter, function or export you declare keeps its name, and a destructured field keeps your local name (`const { signature: marker } = …`). Where one of your objects crosses into a file the script did not change, revert the rename, or rename the other file to match.
- **Shapes it misses.** A member destructured under its own name, `const { readMarker, markerLocation } = adapter`, keeps the old names: the script cannot tell your object from Prisma's there, and renaming it would make your own destructuring read `undefined`. TypeScript reports each one; in a JavaScript project nothing does, and the old name reads `undefined` at run time, so read the results of the searches below.
- **Files it can misread.** In `.tsx` and `.jsx`, an apostrophe in JSX text (`<p>Don't …</p>`) and a quote inside a regular expression (`/['"]/`) can make it misjudge where a string ends, and miss or wrongly make a rename after it. Read its changes to such files closely, and search them for what is left.

#### Change by hand what the script cannot

- **Two codes that are now one.** Code that handled `MIGRATION.MARKER_MISMATCH` and `MIGRATION.MARKER_NOT_IN_HISTORY` apart now has two branches for `MIGRATION.SIGNATURE_NOT_IN_GRAPH`, and only the first is reached: merge them, telling `db migrate`'s error from `migration status`'s warning by the command that raised it.
- **The two removed codes and factories.** Remove code that calls `errorMarkerRequired` or `errorFamilyReadMarkerSqlRequired`, or matches their codes.
- **A name in a file with no Prisma import.** A file that implements a Prisma interface without importing from Prisma, for example through a type imported from another of your files, is left as it was; the type check names each such member. In JavaScript, nothing names it, so search. This search lists the old names left; change each one that is Prisma's:

  ```sh
  grep -rnwE --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir=upgrading 'ContractMarkerRecord|ContractMarkerRecordLike|ContractMarkerRow|MARKER_LOCK_TIMEOUT_SECONDS|MarkerCheckResult|MarkerCheckSection|MarkerDestination|MarkerHashes|MarkerInsert|MarkerOperations|MarkerReadResult|MarkerReader|MarkerSwapFailure|SpaceMarkerConflict|SpaceMarkerHashConflict|SpaceMarkerRecord|SpaceSignature|VERIFY_CODE_HASH_MISMATCH|VERIFY_CODE_MARKER_MISSING|VerifyMarkerOption|acquireMarkerLock|bootstrapSignMarkerQueries|buildSignMarkerBootstrapQueries|contractHashAtMarker|currentMarker|currentMarkerHash|currentMarkerInvariants|currentMarkerStorageHash|databaseMarkerHashBySpace|errorHashMismatch|errorMarkerMissing|errorMarkerReadFailed|errorMarkerRowCorrupt|holdMarkerLock|initMarker|insertMarker|lockMarker|markerCheck|markerDrift|markerHash|markerInvariants|markerLocation|markerOps|markerReader|markerRowsBySpace|markerSwapFailure|markersBySpaceId|orphanMarkers|parseContractMarkerRow|parseMarkerRowSafely|readAllMarkers|readMarker|readMarkerDiscriminated|releaseMarkerLock|rethrowMarkerReadError|sameMarkerHashes|skipMarker|updateMarker|verifyMarker|withMarkerLock|withMarkerReadErrorHandling' .
  ```

- **`--json` output read away from the command.** As in the application guide, find the readers with this search:

  ```sh
  grep -rnE --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir=upgrading '\.marker(Hash)?\b|\[.marker(Hash)?.\]|\{[^}]*\bmarker(Hash)?\b[^}]*\}[[:space:]]*[=:)]' .
  ```

- **Messages.** The script renames codes and `--json` fields, not the text of messages. `db verify` now reports "The database's contract signature and schema match the contract" where it reported "Database marker and schema match contract", and, with `--signature-only`, "The database's contract signature matches the contract" where it reported "Database marker matches contract". Change a test or script that matches the old text.
- **Your target's own table and messages.** A target that stores signatures in a table of its own keeps its table name; rename only what the code calls it, if you want the code to match. Messages your target writes that say "marker" are yours to reword.

The searches leave out the `upgrading` folder of the skill copy, whose guides name the old names.

## The parts of the PostgreSQL client have Early Access names

### `postgres-client-parts-early-access-names`, `sql-prepared-query-early-access-names`

An extension that builds a client from the same parts as `postgres()` imported them from entries named `internal`. Those entries are removed. Each name is now exported from an entry any user can import, with the Early Access prefix: `ea_` on a function or constant, `Ea_` on a type or class. An Early Access name may change in any release.

Change each import and each use of the name. The values and types are the same; only their names and import paths change.

| Before | After |
| --- | --- |
| `connectWithBinding`, `resolveOptionalPostgresBinding`, `PostgresBindingRules`, `validateTransactionOptions`, `validateCursorOptions`, `toDriverCursorOptions` from `@prisma/orm-postgres/internal/options` | `ea_connectWithBinding`, `ea_resolveOptionalPostgresBinding`, `Ea_PostgresBindingRules`, `ea_validateTransactionOptions`, `ea_validateCursorOptions`, `ea_toDriverCursorOptions` from `@prisma/orm-postgres/runtime` |
| `buildPostgresQueryMembers` from `@prisma/orm-postgres/internal/transaction-members` | `ea_buildPostgresQueryMembers` from `@prisma/orm-postgres/runtime` |
| `PostgresRuntimeImpl` from `@prisma/orm-postgres/runtime` | `Ea_PostgresRuntimeImpl` from `@prisma/orm-postgres/runtime` |
| `buildPostgresStaticContext` from `@prisma/orm-postgres/internal/static-context` | `ea_buildPostgresStaticContext` from `@prisma/orm-postgres/static` |
| `PostgresStaticContext` from `@prisma/orm-postgres/internal/static-context` | `PostgresStaticContext` from `@prisma/orm-postgres/static` |
| `validatePostgresContract` from `@prisma/orm-postgres/internal/validate-contract` | `ea_validatePostgresContract` from `@prisma/orm-postgres/static` |
| `preparedStatementQuery`, `preparedStatementExecute`, `transactionStart`, `createTransactionStart`, `PreparedStatementQueryTarget`, `PreparedStatementExecuteTarget`, `TransactionStartTarget` from `@prisma/orm-family-sql/runtime/internal/prepared-query` | `ea_preparedStatementQuery`, `ea_preparedStatementExecute`, `ea_transactionStart`, `ea_createTransactionStart`, `Ea_PreparedStatementQueryTarget`, `Ea_PreparedStatementExecuteTarget`, `Ea_TransactionStartTarget` from `@prisma/orm-family-sql/runtime` |

Through a facade, the prepared-query names come from its `family-runtime` entry, for example `@prisma/orm-postgres/family-runtime`, in place of `family-runtime/internal/prepared-query`.

The prepared-query entry's other names (`settlementOf`, `transactionSettlement`, `wasRefusedBeforeBegin`, `SettledTransactionTarget`, `TransactionSettlementState`, `TransactionStart`) are no longer exported, and have no replacement.

The upgrade to 8.0.0-rc.25 described two uses of them: forwarding the settlement member of a transaction an extension wraps, and building a `TransactionSettlementState` object by hand. The runtime finds the settlement member by looking it up on the transaction object, and no exported type requires it. So a wrapper that keeps the wrapped transaction as its prototype (`Object.create(transaction)`), or copies the wrapped transaction's own properties onto itself (`Object.assign(wrapper, transaction)`), still forwards the member without naming it. A wrapper that forwards it by name (`[transactionSettlement]: transaction[transactionSettlement]`), or code that builds or types a `TransactionSettlementState`, has nothing left to import. If your extension needs one of these names, open an issue at https://github.com/prisma/orm/issues and say what it uses the name for.

## A contract stores what it requires as `requiredCapabilities`

These changes apply to an extension for any database. The PostgreSQL entries of this guide, from `extension-contract-lists-required-capabilities` on, cover what else changes for PostgreSQL.

### `extension-code-reads-required-capabilities`

A contract used to store the capabilities it requires as `capabilities`, each key in the namespace of its vocabulary: `sql.` for a key the SQL databases share and `postgres.` for PostgreSQL's own. It now stores them as `requiredCapabilities`, each key in the namespace of who provides it: `conn.` for the connection, whose only key is `conn.interactiveTransactions`, and `db.` for every other key, which the database provides. The field holds the keys as a list, sorted and without duplicates. A MongoDB contract's list stays empty, under its new name.

Change code that reads the list:

| Before | After |
| --- | --- |
| `contract.capabilities` | `contract.requiredCapabilities` |
| `contract.capabilities.sql.returning` | `contract.requiredCapabilities.includes('db.returning')` |
| `contract.capabilities.postgres.distinctOn` | `contract.requiredCapabilities.includes('db.distinctOn')` |
| `contract.capabilities.sql.interactiveTransactions` | `contract.requiredCapabilities.includes('conn.interactiveTransactions')` |
| Code that walks the groups and their flags, such as `Object.entries(contract.capabilities).flatMap(([namespace, flags]) => Object.entries(flags)…)` | Iterate `contract.requiredCapabilities` directly: each entry is a key such as `db.returning`. Renaming the field alone still compiles, because `Object.entries` accepts an array, but walks the characters of each key. |
| `computeProfileHash({ target, targetFamily, capabilities })` | `computeProfileHash({ requiredCapabilities })`, which no longer takes `target` or `targetFamily` (the `contract-hash-inputs` step) |

A contract built by hand, not emitted, such as a JSON object in a test, renames its field and its keys the same way:

```json
"requiredCapabilities": ["conn.interactiveTransactions", "db.jsonAgg", "db.returning"]
```

A key whose prefix is neither `db.` nor `conn.` is read as written, and neither signing nor the client's connection check selects it.

These are now lists of keys, or single keys, too, so code that reads them changes the same way, for example `lockOptionCapabilities.nowait.sql.lockNowait` becomes `lockOptionCapabilities.nowait`, which is the key `'db.lockNowait'`:

- `mysqlAdapterCapabilities` from `@prisma/orm-target-mysql/adapter`, `mariadbAdapterCapabilities` from `@prisma/orm-target-mariadb/adapter` and `sqliteAdapterCapabilities` from `@prisma/orm-target-sqlite/adapter`, which now also list `conn.interactiveTransactions`.
- `lockOptionCapabilities` and `lockStrengthCapabilities` from `@prisma/orm-family-sql/relational-core`.

### `extension-stored-contract-needs-the-upgrade-script`

The extension's emitted `contract.json` and each migration snapshot under `migrations/snapshots/<hash>/` that a release candidate wrote store `capabilities`. This release refuses to read such a `contract.json`, for every database, with `CONTRACT.VALIDATION_FAILED`: "This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED" A migration snapshot a release candidate wrote is refused before that, with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. The same script fixes both. Applications cannot load an extension whose bundled contract still stores `capabilities`.

Follow the `contract-hash-inputs` instructions in this guide on the extension package: their script renames the field, writes the keys as a sorted list in every contract and snapshot, and in the type of the list in the `contract.d.ts` beside each, and they then have you run `prisma contract emit`. Publish the rewritten files.

## A contract's required capabilities are a list of keys

### `required-capabilities-as-list`

Capabilities are lists of keys everywhere: what a contract requires and what a target, adapter or driver declares it provides.

| Before | After |
| --- | --- |
| `contract.requiredCapabilities.db.returning === true` (a development build) | `contract.requiredCapabilities.includes('db.returning')` |
| `Object.entries(contract.requiredCapabilities)` over groups and their flags | iterate `contract.requiredCapabilities` directly: each entry is a key such as `db.returning` |
| `capabilities: { sql: { returning: true }, postgres: { distinctOn: true } }` (`8.0.0-rc.25`) or `capabilities: { db: { returning: true } }` (a development build) on a target, adapter or driver descriptor, or in a constant the descriptor names, such as `export const myAdapterCapabilities = Object.freeze({ sql: { returning: true } })` | `capabilities: ['db.distinctOn', 'db.returning']` |
| `mergeCapabilityMatrices(base, components)` | `unionCapabilityKeys(...lists)` from `@prisma/orm-framework/components` |
| `missingCapability(capabilities, { sql: { forUpdate: true } })` (`8.0.0-rc.25`) or `missingCapability(capabilities, { db: { forUpdate: true } })` | `!capabilities.includes('db.forUpdate')` |
| `capabilitiesFromKeys(keys)`, `capabilityKeysOf(matrix)` | the list of keys itself |
| `isCapabilityKey(key)`, `isCapabilityProvider(prefix)` | nothing: any string is a key; only signing (`db.`) and the client's connection check (`conn.`) select keys by prefix |
| `GatedMethod<Capabilities, { postgres: { distinctOn: true } }, Method>` (`8.0.0-rc.25`) or `GatedMethod<Capabilities, { db: { distinctOn: true } }, Method>` | `GatedMethod<Capabilities, 'db.distinctOn', Method>` |
| `DatabaseCapabilities`, `ConnectionCapabilities` as grouped interfaces | lists of keys: `readonly DatabaseCapabilityKey[]`, `readonly ConnectionCapabilityKey[]` |
| `postgresRequiredCapabilities([...])`, `PostgresRequiredCapabilities` | the list itself, typed `RequiredCapabilities` |

A key from `8.0.0-rc.25` is renamed as `extension-code-reads-required-capabilities` says: `sql.` and `postgres.` become `db.`, and `sql.interactiveTransactions` becomes `conn.interactiveTransactions`.

In each file the detection matches, make the change its row describes. A target, adapter or driver that still declares the grouped form is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID` when a contract is emitted or built and when a client is created, naming the component.

Extensions still declare no capabilities of their own.

The extension's own stored contracts and migration snapshots are rewritten by the `contract-hash-inputs` script of this release, as its instructions say; this change has no step of its own for them.

## A PostgreSQL contract lists the capabilities it requires

These changes apply to an extension for PostgreSQL. Do them in the order below.

### `extension-contract-lists-required-capabilities`

A capability is a fact that a database version or a connection provides, and that a contract requires. Each capability's key names who provides it: `db.` for the database, such as `db.returning`, and `conn.` for the connection, such as `conn.interactiveTransactions`. A contract's capabilities used to come from the adapter. Now the contract lists every capability it requires, and nothing is added to it. `@prisma/orm-postgres/contract-builder` and `@prisma/orm-postgres/config` export what each supported PostgreSQL version provides, `postgres15` to `postgres18`, and what the driver's connection provides, `postgresDriver`. Each is a list of capability keys such as `db.returning`.

An extension's shipped contract (its contract space) runs on every database its users have. So require what the oldest version the extension supports provides, usually `postgres15`. `prisma db migrate`, `prisma db update` and `prisma db init` check every contract space's contract against the database before they change it, and refuse a database that lacks what a contract requires. Today all four versions provide the same capabilities, so no supported database is refused. A contract that requires a newer version's capabilities than it needs would refuse users on older databases once a release adds a version with new features.

#### 1. Write the list

A contract written in TypeScript lists them in `defineContract`, from `@prisma/orm-postgres/contract-builder`. Before:

```ts
export const contract = defineContract({ codecLookup, dataTypeLookup }, () => ({
  // ...
}));
```

After:

```ts
import { defineContract, postgres15, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres15, ...postgresDriver], codecLookup, dataTypeLookup },
  () => ({
    // ...
  }),
);
```

Without the list, the contract requires the newest PostgreSQL version's list and the driver's. Under the PostgreSQL `defineConfig`, the commands that load the contract source, such as `prisma contract emit`, warn with `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. Under the core `defineConfig` with `typescriptContract`, as extension configs usually are, nothing warns, so nothing tells you the default was used. That default is a stopgap for contracts written before the list existed, and Prisma 9.0 requires the list. It is the wrong list for an extension, which should require the oldest version it supports, so write the list.

An empty list throws:

> State the capabilities your contract requires in requiredCapabilities in defineContract. The list is empty.

A capability set, such as `{ db: { returning: true } }`, is refused as not a list:

> requiredCapabilities in defineContract is not a list. State the capabilities your contract requires as a list of capability keys.

Any string is accepted as a key, but only a `db.` key is checked against the database and only a `conn.` key against the connection, so a key in the form a release candidate's `contract.json` used, such as `sql.returning`, is required by nothing that checks it. Write it with its provider's prefix, `db.returning`. An entry that is not a string is refused, for example:

> requiredCapabilities in defineContract lists 42, which is not a capability key. A capability key is a string, such as `db.returning`.

The config and `prisma7Schema` refuse the same cases, naming where they take the list. These refusals have the code `CONTRACT.ARGUMENT_INVALID`.

A `db.` key that no PostgreSQL version provides, such as a mistyped one, is written to the contract as it is. `prisma db sign`, `prisma db verify` and the migration commands then refuse every database for it, with `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` (`MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED` from the migration commands):

> Your contract requires unrecognized database capabilities (db.notAThing). They are not provided by any known PostgreSQL version. Remove them from your contract's required capabilities.

A contract written in the Prisma schema language, whose config builds the source with `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider`, passes the source its required capabilities. The target, adapter and driver in the config no longer add any, and a config built with the core `defineConfig` gets no default. So after the next `prisma contract emit`, a source given no `requiredCapabilities` writes a contract that lists no capabilities, with no warning. The client then refuses the features that need a capability: `transaction()` is a type error and throws `ORM.CAPABILITY_MISSING`, and row locks, `distinctOn`, skip-on-conflict writes, prepared reads with includes, and writes that read back their rows through `db.returning`, such as a `create()` whose key the database generates, are refused with the same code. Includes still work, with one query per relation. A schema with a scalar list (`String[]`) or `@@check` does not emit at all. Pass it the same list of keys, from `@prisma/orm-postgres/config`. Before:

```ts
contract: {
  ...prismaContract('src/contract.prisma', {
    target: postgres,
    createNamespace: postgresCreateNamespace,
  }),
},
```

After:

```ts
import {
  postgres15,
  postgresDriver,
} from '@prisma/orm-postgres/config';

contract: {
  ...prismaContract('src/contract.prisma', {
    requiredCapabilities: [...postgres15, ...postgresDriver],
    target: postgres,
    createNamespace: postgresCreateNamespace,
  }),
},
```

The config is not shipped code, so add `@prisma/orm-postgres` to `devDependencies` if the extension does not list it yet, at the same exact version as its other `@prisma/orm-*` packages. `prisma7Contract` from `@prisma/orm-family-sql/contract-prisma7/provider` takes the same `requiredCapabilities` option.

A config built with the PostgreSQL `defineConfig` from `@prisma/orm-postgres/config`, such as a test application's, lists them in its contract entry. Before:

```ts
contract: './prisma/contract.prisma',
```

After:

```ts
contract: {
  path: './prisma/contract.prisma',
  requiredCapabilities: [...postgres15, ...postgresDriver],
},
```

Without it, the same default and the same warning apply.

A `.ts` contract path in that entry does not change, and the config refuses `requiredCapabilities` beside it. A Prisma 7 schema read with `prisma7Schema` takes the list in a second argument: `prisma7Schema('prisma/schema.prisma')` becomes `prisma7Schema('prisma/schema.prisma', { requiredCapabilities: [...postgres15, ...postgresDriver] })`.

#### 2. Leave out what the extension does not use, if you need to

The list is exactly what the contract requires. To leave a capability out, filter it out or write the keys yourself: `[...postgres15.filter((capability) => capability !== 'db.insertOnConflictTarget'), ...postgresDriver]`. A list without `postgresDriver` does not require `conn.interactiveTransactions`, so `transaction()` is unavailable to it.

#### 3. Emit the contract

The extension's stored `contract.json` and its migration snapshots store what the contract requires as `capabilities`, with `sql.` and `postgres.` keys, and each `contract.d.ts` beside them types that list. This release refuses to read such a `contract.json`, with `CONTRACT.VALIDATION_FAILED`:

> This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED

A migration snapshot a release candidate wrote is refused before that, with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. The `contract-hash-inputs` script of this release rewrites both: it renames the field, gives each key its new prefix, and drops the flags in `extension-capability-flags-removed`. Its own instructions describe how to run it on the extension package. Then run `prisma contract emit` and commit the regenerated `contract.json` and `contract.d.ts`. They store exactly the keys the list names, under `requiredCapabilities`, and gain `conn.interactiveTransactions` when the list spreads `postgresDriver`. Applications cannot load an extension whose bundled contract still has `capabilities`, so publish the rewritten files.

#### 4. Sign each test database again

Run `prisma db sign --db <connection string>` against each database the extension's tests or examples keep signed. Signing now checks that the database provides every capability the contract requires of it, and refuses to sign when it does not. A database signed by an earlier release was signed without that check; signing again makes it.

Signing and the migration commands now refuse a server older than PostgreSQL 15, for example:

> This release of Prisma requires PostgreSQL 15 or later. This database runs PostgreSQL 14.10. Upgrade the database to PostgreSQL 15 or later.

Verification reports the code `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`, and the migration commands `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`. Run the extension's tests against PostgreSQL 15 or later.

### `extension-descriptor-declares-no-capabilities`

Each capability is now declared by the component that knows the fact: the target declares what each database version provides, and the driver what the connection provides. PostgreSQL's adapter declares none, and neither does an extension.

The extension descriptor and pack ref types no longer accept a `capabilities` field, so an extension that still declares one fails to type-check where it builds its pack metadata or descriptors. `prisma contract emit`, the TypeScript `defineContract` and the control stack take capabilities only from the target, the adapter and the contract's own list, and emit no longer copies an extension's flags into the application's contract or into the extension's entry under `extensions`.

Remove the `capabilities` field from the extension's pack metadata, and so from its control and runtime descriptors. Before:

```ts
const pgvectorPackMetaBase = {
  kind: 'extension',
  id: 'pgvector',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  capabilities: {
    postgres: {
      'pgvector.cosine': true,
    },
  },
  authoring: {
    type: pgvectorAuthoringTypes,
  },
  // ...
} as const;
```

After:

```ts
const pgvectorPackMetaBase = {
  kind: 'extension',
  id: 'pgvector',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  authoring: {
    type: pgvectorAuthoringTypes,
  },
  // ...
} as const;
```

An operation or data type is not a capability: it goes through the operation registry and the codecs, as before.

### `extension-capability-flags-removed`

These flags are removed from PostgreSQL contracts. Nothing read them, and no `db.` key replaces them:

- `postgres.orderBy`, `postgres.limit`, `postgres.lateral`, `postgres.jsonAgg` and `postgres.returning`. The `db.lateral`, `db.jsonAgg` and `db.returning` flags, which were `sql.lateral`, `sql.jsonAgg` and `sql.returning`, remain.
- `sql.enums`. MySQL and MariaDB contracts keep it, as `db.enums`.
- `postgres.pgvector.cosine`, `postgres.postgis.geometry` and `postgres.paradedb/bm25`, which the pgvector, PostGIS and ParadeDB extensions declared.

The `contract-hash-inputs` script removes them from the extension's stored contract and snapshots. Remove any code, type or test fixture of the extension that reads or writes them.

### `extension-client-goes-by-the-contract`

The SQL runtime used to add the capabilities of the target, adapter, driver and extensions to the contract's. It no longer does: the contract's list is the list, and the query builder and the ORM client offer exactly what it holds.

`createExecutionContext` from `@prisma/orm-family-sql/runtime` ignores its `driver` option, and Prisma 9.0 removes it. Remove it now. Before:

```ts
const context = createExecutionContext({ contract, stack, driver });
```

After:

```ts
const context = createExecutionContext({ contract, stack });
```

A contract stores what it requires as `requiredCapabilities`, a sorted list of keys prefixed `db.` for the database and `conn.` for the connection, for example `"requiredCapabilities": ["conn.interactiveTransactions", "db.returning"]`. A contract the extension builds by hand, for example in a test, must list every capability the code under test uses there. Take the keys from a contract emitted with the same list.

`transaction()` on the PostgreSQL client, a serverless connection or a Supabase role-bound client needs the contract to require `conn.interactiveTransactions`. Without it, the callback is a type error that names the flag, and the call throws `ORM.CAPABILITY_MISSING`:

> `transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. To enable it, add `conn.interactiveTransactions` to your contract's required capabilities.

Extension code that runs transactions through an application's client should check that `contract.requiredCapabilities.includes('conn.interactiveTransactions')` before it calls `transaction()`, or call `interactiveTransactionsAvailable(contract)` from `@prisma/orm-family-sql/runtime`, as `@prisma/orm-better-auth` does for its `transaction` option.

A package that adds a SQL target answers what a database lacks of the contract's `db.` keys through `databaseCapabilitiesNotProvided` on its control target descriptor (`SqlControlTargetDescriptor`), which returns a `DatabaseCapabilitiesNotProvided` value from `@prisma/orm-framework/components/control`: the database's name and at least one finding. The SQL family renders it with the framework's text function, and the CLI prints that text. It is optional, and the PostgreSQL target is the model.

### `extension-capability-exports-moved`

Change these, if the extension has them. The old import paths and the ignored last argument of `renderLoweredSql` keep compiling until Prisma 9.0 removes them. `pgVersion` is gone now, and `postgresAdapterCapabilities` is empty, so code that reads one of its flags no longer compiles:

| Before | After |
| --- | --- |
| `postgresAdapterCapabilities` from `@prisma/orm-target-postgres/adapter/adapter` | Nothing: it is empty. Remove the import and the code that reads it |
| The capabilities that `postgresAdapterCapabilities` listed | `postgres15` to `postgres18` from `@prisma/orm-postgres/contract-builder` or `@prisma/orm-postgres/config`, or the table they are built from, `postgresCapabilitiesByVersion` (one row per version, each a list of keys such as `db.returning`) from `@prisma/orm-target-postgres/target/server-version` |
| `renderLoweredSql(ast, contract, codecs, dataTypeLookup, capabilities)` from `@prisma/orm-target-postgres/adapter/sql-renderer` | `renderLoweredSql(ast, contract, codecs, dataTypeLookup)`: drop the last argument, which is ignored. The `platform-paths-an-extension-uses` change then stops publishing it, so an extension that rendered SQL itself copies what it needs |
| `POSTGRES_MIN_SERVER_VERSION` from `@prisma/orm-target-postgres/target/server-version` | `POSTGRES_MIN_SERVER_VERSION` from `@prisma/orm-target-postgres/target/server-version-range` |
| `pgVersion` (text) on `PostgresDatabaseSchemaNode` and `PostgresDatabaseSchemaNodeInput` from `@prisma/orm-target-postgres/target/types` | `serverVersionNumber`: the server's `server_version_num` as a number, such as `150004` for 15.4, or `undefined` when it could not be read |

`postgresAdapterCapabilities` is now an empty list. The driver's list, `postgresDriverCapabilities`, `['conn.interactiveTransactions']`, is in `@prisma/orm-target-postgres/driver/capabilities`. `POSTGRES_MIN_SERVER_VERSION` is still `'15'`. It is the oldest entry in the list of supported PostgreSQL versions, which `@prisma/orm-target-postgres/target/server-version-range` exports with `POSTGRES_NEWEST_VERSION` and `PostgresVersion`; that entry point imports nothing. The version table in `@prisma/orm-target-postgres/target/server-version` has one row for each of those versions, and a test checks that its first row is `POSTGRES_MIN_SERVER_VERSION`.

Prisma 8.0 no longer publishes `PostgresVersion`: only the target's own code keys its version table by it. `POSTGRES_MIN_SERVER_VERSION` and `POSTGRES_NEWEST_VERSION` stay on `@prisma/orm-target-postgres/target/server-version-range`.

## Data types declare their parameter keys

### `data-type-param-keys`

Add `paramKeys` beside every `params` in a data type declaration. List each key of the parameter schema, in the schema's order, as `'required'` when the schema requires it and `'optional'` when the schema lets it be absent. In an arktype schema an optional key is written with a trailing `?`, such as `'srid?'`; another library marks it its own way. Leave out arktype's `'+'` key, which is not a parameter. For a schema of a union, list every key any member lists, as `'required'` only when every member requires it. A declaration without `params` needs no change, unless its parameters name keys or narrow their values (see below).

When `params` names a schema declared as a constant, such as `geometryParams`, declare its keys once, right after that constant's statement, as a constant named after it with `Params` replaced by `ParamKeys`, written `as const satisfies DataTypeParamKeysOf<typeof geometryParams.infer>`, and write `paramKeys` on the line after `params`. Import `DataTypeParamKeysOf` as a type from `@prisma/orm-framework/components/codec`, in the file's existing import from that module when it has one. For a schema that is not built with arktype, write `DataTypeParamKeysOf<StandardSchemaV1.InferInput<typeof geometryParams>>`.

```ts
// before
export const geometryParams = arktype({ '+': 'reject', 'srid?': 'number.integer >= 1' });

export const geometry = sqlDataType('acme/geometry', {
  params: geometryParams,
  texts: [{ text: 'geometry({srid})', written: true, catalog: true }],
  read: readGeometry,
});

// after
export const geometryParams = arktype({ '+': 'reject', 'srid?': 'number.integer >= 1' });

const geometryParamKeys = { srid: 'optional' } as const satisfies DataTypeParamKeysOf<typeof geometryParams.infer>;

export const geometry = sqlDataType('acme/geometry', {
  params: geometryParams,
  paramKeys: geometryParamKeys,
  texts: [{ text: 'geometry({srid})', written: true, catalog: true }],
  read: readGeometry,
});
```

When `params` is written inline, write the keys inline on the next line: `paramKeys: { srid: 'optional' },`. The compiler checks `paramKeys` against the schema, inline or through `satisfies`: a missing key, an extra key, or `'optional'` for a required key is a type error. A constant without `satisfies` is not checked for an extra key.

A declaration without `params` must have parameters that name no keys and narrow no values: the broad `DataTypeParams` (or `SqlTypeParams`), `{}` or `Record<never, never>`. The compiler checks this on the parameter type, so a declaration without `params` no longer type-checks when `normalize`, `catalogParams` or `render` is typed to take other parameters, such as `normalize: (params: { readonly length?: number }) => …` or `(params: Readonly<Record<string, number>>) => …`, when `fromReported` returns parameters with named keys, or when the call gives such parameters as a type argument. Nothing checks those parameters before the hooks read them. Add a schema of those parameters as `params`, with its `paramKeys`. A hook whose parameters are not annotated, or are typed as the broad parameters, needs no change. The compiler does not catch a hook that is generic over its parameters, such as `<P extends { readonly length?: number }>(params: P) => …`, or one typed `DataTypeParams & { readonly length?: number }`: such a declaration still compiles without `params`, but its hook reads parameters nothing has checked, so give it a schema too. A file this change's detection matches can also declare a hook that needs no change, or call a function named `render` or `normalize` that is not a hook; leave those alone.

Remove any cast that made a schema from another copy of arktype fit `params`, such as `as unknown as Type<…>`. The cast is no longer needed, and parameters that schema refuses are now refused with `CONTRACT.TYPE_PARAMS_INVALID`.

A type-constructor argument gives a parameter of the data type. A key a codec keeps for itself is set by the codec's TypeScript column helper, never by a type constructor, so a type constructor that maps an argument onto a key only the codec's own `paramsSchema` declares is now refused when the stack is assembled. Remove that argument from the type constructor and set the key through the codec's column helper. Here the codec `acme/text@1` keeps `collation` for itself, beside its data type's `length`:

```ts
// before
export const acmeAuthoringTypes = {
  acme: {
    Text: {
      kind: 'typeConstructor',
      args: [
        { kind: 'value', dataType: 'pg/int4', name: 'length' },
        { kind: 'value', dataType: 'pg/text', name: 'collation', optional: true },
      ],
      output: {
        codecId: 'acme/text@1',
        typeParams: { length: { kind: 'arg', index: 0 }, collation: { kind: 'arg', index: 1 } },
      },
    },
  },
} as const satisfies AuthoringTypeNamespace;

// after
export const acmeAuthoringTypes = {
  acme: {
    Text: {
      kind: 'typeConstructor',
      args: [{ kind: 'value', dataType: 'pg/int4', name: 'length' }],
      output: {
        codecId: 'acme/text@1',
        typeParams: { length: { kind: 'arg', index: 0 } },
      },
    },
  },
} as const satisfies AuthoringTypeNamespace;

export function acmeTextColumn(
  length: number,
  collation?: string,
): ColumnTypeDescriptor<'acme/text@1'> & {
  readonly typeParams: { readonly length: number; readonly collation?: string };
} {
  return {
    codecId: 'acme/text@1',
    typeParams: collation === undefined ? { length } : { length, collation },
  };
}
```

`AuthoringTypeNamespace` is imported from `@prisma/orm-framework/components/authoring`, and `ColumnTypeDescriptor` from `@prisma/orm-framework/components/codec`. A TypeScript contract that wrote `field.column(type.acme.Text(10, 'C'))` writes `field.column(acmeTextColumn(10, 'C'))` instead; a call without the argument, such as `type.acme.Text(10)`, needs no change. PSL has no column helpers, so a PSL schema can no longer set the key. Do not add the key to the data type's `params` and `paramKeys`: the data type's parameters are the ones in its database type name, so the key would have to appear in a written text, and the migration planner would treat a change to it as a change of column type.

A file this change's detection matches can also contain an unrelated `params` property; change only data type declarations.

### `data-type-schema-key-helpers-removed`

Replace the removed helpers with the data type's own declaration:

```ts
// before
const keys = objectSchemaKeys(type.params) ?? [];
const required = requiredSchemaKeys(type.params) ?? [];

// after
const keys = Object.keys(type.paramKeys ?? {});
const required = requiredParamKeys(type);
```

`schemaKeysAllowing(schema, value)` has no replacement: the framework no longer reads a schema's structure, so it cannot say which of a schema's keys accept a value. Remove the code that depended on that answer, or keep that logic in the extension, written against its own schema.

Replace a direct call of a data type's parameter schema:

```ts
// before
const refused = type.params?.(params) instanceof arktypeType.errors;

// after
const refused = dataTypeParamsProblem(type, params) !== undefined;
```

`dataTypeParamsProblem` is exported by `@prisma/orm-framework/components/codec`. A file this change's detection matches can also call an unrelated `params(...)` function; leave those calls alone.

### `data-type-params-not-arktype`

A codec with keys of its own built its `paramsSchema` from its data type's schema with `dataType.params.and(ownKeys)`. `dataType.params` is a Standard Schema and has no `and`. Join the data type's exported arktype schema constant with the codec's own keys instead:

```ts
// before
override readonly paramsSchema = acmeText.params.and(type({ 'collation?': 'string' }));

// after
override readonly paramsSchema = acmeTextParams.and(type({ 'collation?': 'string' }));
```

If the data type is in the same package as the codec, export its schema constant and join that. Only when the data type belongs to another package that does not export its schema, or builds it with another library or another copy of arktype than the codec's, write one arktype object schema that holds both the data type's parameters, with the same bounds, and the codec's own keys. That is the one place a bound is written twice; the contract check still runs the column's data type's own `params` when a column gives type parameters, so a copy that drifts can only refuse more. The codec's own keys stay in its `paramsSchema` only; they never go into the data type's `params` or `paramKeys`.

Replace other arktype members read from a data type's `params` with the same members of the exported schema constant, or with the Standard Schema interface:

```ts
// before
type Params = typeof acmeText.params.infer;
const ok = acmeText.params.allows(params);

// after
type Params = typeof acmeTextParams.infer;
const ok = dataTypeParamsProblem(acmeText, params) === undefined;
```

`DataTypeSpec`, `SqlDataTypeSpec` and `MongoDataTypeSpec` now depend on their parameter type: parameters that name keys or narrow their values need `params` and `paramKeys`, and parameters that do neither take both or neither. An interface that extends one of them with no type argument, or with a type parameter, no longer compiles. Make it a type alias of an intersection:

```ts
// before
interface AcmeDataTypeSpec<P extends SqlTypeParams> extends SqlDataTypeSpec<P> {
  readonly flavour: string;
}

// after
type AcmeDataTypeSpec<P extends SqlTypeParams> = SqlDataTypeSpec<P> & {
  readonly flavour: string;
};
```

An interface that extends one over concrete parameters, such as `interface AcmeDataTypeSpec extends SqlDataTypeSpec<AcmeParams>`, still compiles; leave it as it is.

A function generic over the parameters that takes such a spec, removes its own fields by rest destructuring and passes the rest to `dataType`, `sqlDataType` or `mongoDataType` no longer type-checks. The compiler's message mentions `exactOptionalPropertyTypes`, and may name a field of the spec such as `casts`, not the cause. Do not add a cast. Pass the whole spec: the three functions read only their own fields, so the extra fields are ignored.

```ts
// before
export function acmeDataType<P extends SqlTypeParams>(id: string, spec: AcmeDataTypeSpec<P>) {
  const { flavour, ...rest } = spec;
  return { ...sqlDataType(id, rest), flavour };
}

// after
export function acmeDataType<P extends SqlTypeParams>(id: string, spec: AcmeDataTypeSpec<P>) {
  return { ...sqlDataType(id, spec), flavour: spec.flavour };
}
```

If one of the function's own fields has the same name as a field of the spec, build the spec to pass with spread instead, as `sqlDataType(id, { ...spec, read })`. This change's detection matches a rest-destructured copy passed to one of the three functions; change it only when the destructured value is a data type spec. `SqlTypeParams` is exported by `@prisma/orm-family-sql/contract/data-type`.

A file this change's detection matches can also read `.params` of something that is not a data type, such as a route; change only reads of a data type's `params`.

## An index type's options validator is a Standard Schema

### `index-type-options-standard-schema`

An extension that registers index types with arktype's `type(...)` has nothing to change, whichever arktype 2 version it uses. Prisma now checks the options through the validator's Standard Schema interface, so a validator built by another copy of arktype than Prisma's is checked correctly, and a validator that answers asynchronously is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID`. The index type's options are typed as the validator's input, which is what an author writes, so a validator with a morph such as `string.numeric.parse` now types its options as the string it parses.

If the extension's code or tests call a registered entry's validator directly, replace the call. This applies wherever the entry comes from: `indexTypes.entries`, `registry.get(...)`, a variable, or a function parameter typed `IndexTypeEntry`. A file this change's detection matches can also call an unrelated `options(...)` function; leave those calls alone.

```ts
// before
const result = indexTypes.entries[0].options({ key_column: 'id' });

// after
const result = indexTypes.entries[0].options['~standard'].validate({ key_column: 'id' });
if (result instanceof Promise) throw new Error('the validator must be synchronous');
const problems = result.issues; // undefined when the options are valid
```

## A Prisma schema checks each extension's index types

### `extension-index-types-checked-for-prisma-schemas`

A Prisma schema read through `defineConfig` now receives each configured extension's index types, and checks them when it loads, as a TypeScript contract already did. An extension whose `indexTypes` registers a type another extension or the target also registers, or registers a type whose `accessMethod` differs from its literal, now makes every such schema fail to load with `CONTRACT.PACK_CONTRIBUTION_INVALID`, even a schema that does not use the type. Rename the conflicting type, or remove its `accessMethod`.

## Resolving a contract argument through the control API

The CLI now reads every contract argument with one parser, which also accepts a path to a migration directory. Extension code that only runs the CLI sees the error-code changes the app guide describes under `contract-argument-one-parser`. Code that calls the control API's resolvers changes as below.

### `control-api-ref-resolution-takes-migration-dir`

A program that resolves contract arguments through the control API passes the folder a path argument is resolved against, and the space's migrations folder:

```ts
import { join } from 'node:path';
import { resolveContractRef } from '@prisma/orm-toolchain/cli/control-api';

// before
resolveContractRef(input, { ...context });
// after
resolveContractRef(input, {
  ...context,
  migrationDirResolution: { cwd: process.cwd(), spaceMigrationsDir: join(projectDir, 'migrations/app') },
});
```

Prisma 8.0 no longer publishes `resolveContractRef`, `resolveContractRefToSnapshot`, `resolveFromForPlan` or `resolveToForPlan`: only the toolchain's own commands use them, and the `prisma` command resolves contract references itself. If your code resolves them directly, tell us what you use it for in an issue at https://github.com/prisma/prisma.

The same field goes in the options of `resolveContractRefToSnapshot`, `resolveFromForPlan` and `resolveToForPlan`.

## Commands read the database's policies as its config

A database records two policies, its change policy and its data protection policy, for the whole database. On PostgreSQL they are the one row of `prisma.config`, and on SQLite the one row of `prisma_config`; on MySQL, MariaDB and MongoDB they are still under `meta.policies` in the application space's contract signature. Until this release, the framework read them from the application space's signature, and the PostgreSQL adapter presented `prisma.config` as that signature's `meta.policies`. Now a family reads them as the database's config, one record for the whole database, and a signature read carries no policies on PostgreSQL.

### `read-the-database-config`

These changes reach code that implements a family, a target's control adapter or a migration runner outside Prisma, from `@prisma/orm-framework/components/control`, `@prisma/orm-family-sql/family/control-adapter`, `@prisma/orm-family-mongo/family/control-adapter` and the paths that re-export them. Code that only calls a family or a control client is not affected, apart from `ControlClient`, which gains `readDatabaseConfig()`.

- **`ControlFamilyInstance`** gains `readDatabaseConfig({ driver })`, which returns a `DatabaseConfigRecord`, `{ policies }`, where `policies` is the value the database records, unparsed, or `undefined` when it records none; and `databaseConfigLocation`, a string that names where the database records it, for messages, as `signatureLocation` names where it keeps the contract signatures. A family whose control adapter reads the config, as the built-in SQL and MongoDB families' do, forwards both to the adapter it created from the stack:

  ```ts
  get databaseConfigLocation(): string {
    return controlAdapter.databaseConfigLocation;
  },
  async readDatabaseConfig({ driver }) {
    return controlAdapter.readDatabaseConfig(driver);
  },
  ```

- **`SqlControlFamilyInstance`** and **`MongoControlFamilyInstance`** extend `ControlFamilyInstance`, so they gain the same two members. `SqlControlFamilyInstance` also gains `recordDatabasePolicies({ driver, policies })`. Code that implements either type itself, such as a test double, adds them; code that uses the family instances `@prisma/orm-family-sql` and `@prisma/orm-family-mongo` create needs no change.

- **`SqlControlAdapter`** gains `databaseConfigLocation`, `readDatabaseConfig(driver)` and `recordDatabasePolicies(driver, policies)`. A target that keeps the policies in the application space's signature, as the built-in MySQL adapter does, builds the record from that signature, names it in `databaseConfigLocation`, and sets them there, keeping the rest of its `meta` and leaving its signature as it is:

  ```ts
  import {
    APP_SPACE_ID,
    DATABASE_POLICIES_META_KEY,
    type DatabaseConfigRecord,
  } from '@prisma/orm-framework/components/control';

  // In the adapter class, where `SIGNATURE_TABLE` is the name of the target's own signature table:
  readonly databaseConfigLocation = `the application space's contract signature in ${SIGNATURE_TABLE}`;

  async readDatabaseConfig(driver): Promise<DatabaseConfigRecord> {
    const signature = await this.readSignature(driver, APP_SPACE_ID);
    return { policies: signature?.meta[DATABASE_POLICIES_META_KEY] };
  }
  ```

  `recordDatabasePolicies` refuses when the database has no application signature. A runner whose run changes only the policies calls it through the family (`SqlControlFamilyInstance.recordDatabasePolicies({ driver, policies })`) and signs nothing, as the built-in runners do.

- **`MongoControlAdapter`** gains `databaseConfigLocation` and `readDatabaseConfig(driver)`, and the runner's **`ContractSignatureOperations`** gains `databaseConfigLocation` and `readDatabaseConfig()`. Build them the same way, from the application space's signature.

- A runner's check of the policies under its lock reads `readDatabaseConfig` and compares with `compareDatabasePolicies`. The SQL family's `checkDatabasePoliciesHeld` does this for you.

### `policy-helpers-renamed`

- Rename `compareMarkerDatabasePolicies` to `compareDatabasePolicies`, and the type `MarkerDatabasePoliciesComparison`, which it returns, to `DatabasePoliciesComparison`. `compareDatabasePolicies` now takes the database's config in place of a contract signature: pass what `readDatabaseConfig` returns. Code that holds a signature of a target that keeps the policies there passes `{ policies: signature.meta[DATABASE_POLICIES_META_KEY] }`.
- `databasePoliciesOf(config)` takes the same record. Its reason for policies that are not valid no longer names `meta.policies`.
- Replace `errorMarkerPoliciesCorrupt({ why, space, markerLocation })` with `errorDatabasePoliciesCorrupt({ why, databaseConfigLocation })`, from `@prisma/orm-framework/errors/execution`. Its code is `CONTRACT.DATABASE_POLICIES_CORRUPT`, not `CONTRACT.SIGNATURE_ROW_CORRUPT`, and its payload is `{ databaseConfigLocation }`. A target that reads the policies from a store of its own reports a read it cannot make with `errorDatabasePoliciesReadFailed({ why, databaseConfigLocation, cause })`, code `CONTRACT.DATABASE_POLICIES_READ_FAILED`. Tests that expected `CONTRACT.SIGNATURE_ROW_CORRUPT` for policies that are not valid expect `CONTRACT.DATABASE_POLICIES_CORRUPT`; `CONTRACT.SIGNATURE_ROW_CORRUPT` still means a signature row that cannot be decoded.

## Prisma's own tables are in the `prisma` schema

### `name-the-prisma-schema`

Prisma 8 keeps a few tables of its own in a PostgreSQL database. The release candidates kept them in a schema named `prisma_contract`: `marker` recorded which contract each contract space was last brought to, and from `8.0.0-rc.25` on the application's row could also hold the database's policies, under its `meta` column; a contract space is a set of tables with its own contract and migrations, such as the application's or the one an extension carries. `ledger` records each migration applied, and `contract` holds the contract of each migration. They are now in a schema named `prisma`, and `marker` is replaced by two tables. `prisma.signatures` has one row for each contract space, with the columns `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at` (the release candidates' `updated_at`); `contract_json`, `canonical_version`, `app_tag` and `meta` are gone. `prisma.config` has at most one row, whose `policies` column holds the change policy and the data protection policy; no row means the default policies. `ledger` and `contract` keep their names and columns. Prisma creates them with migrations of its own, which `prisma db init`, `db update`, `db migrate` and `db sign` apply before anything else, and which rename `prisma_contract` to `prisma` on a database a release candidate set up.

Search the extension's code, scripts and tests for `prisma_contract`, outside `node_modules` and build output, and replace it with `prisma`. `prisma` needs no quotes in SQL. The usual cases:

- A test helper that resets the database between tests by dropping the schema. If it dropped only `prisma_contract`, `prisma` now survives the reset, and the next test finds the signature rows of the previous one.

  ```ts
  // Before
  await driver.query('drop schema if exists prisma_contract cascade');

  // After
  await driver.query('drop schema if exists prisma cascade');
  ```

- A test that reads the contract signature to check which contract a space was brought to reads `prisma.signatures`. It now also has a row for the contract space `_prisma`, the space of Prisma's own tables, so leave it out of a query whose test expects only the application's and the extension's rows:

  ```sql
  -- Before
  select space, core_hash from prisma_contract.marker order by space;

  -- After
  select space, core_hash from prisma.signatures where space <> '_prisma' order by space;
  ```

- A test that reads another column of the signature: the policies it read from `meta -> 'policies'` on the application's row are in the `policies` column of `prisma.config`, `updated_at` is now `signed_at`, and nothing replaces `contract_json`, `canonical_version` or `app_tag`.

- A test that creates Prisma's tables by hand must create them in `prisma`. A test that runs the migration runner directly, without the commands above, now fails with `MIGRATION.PRISMA_TABLES_MISSING` until Prisma's tables exist. Create only Prisma's tables first, with the control client's `bringPrismaSpaceUpToDate()`, or with `applyInstalledContractSpace` from `@prisma/orm-toolchain/migration-tools/spaces` when the test has no control client. Do not use `prisma db init` or `dbInit` for this: they also bring the application's or the extension's own space to its contract, so a test of that space's first migration no longer starts from an empty database.

### `prisma-tables-api-breaks`

These changes reach code that uses the platform packages, or a facade's paths that re-export them, such as `@prisma/orm-postgres/target/contract-free`. Code that only builds and queries with a facade's client is not affected.

- **`buildControlTableBootstrapQueries` and `buildSignMarkerBootstrapQueries` are removed.** Prisma's own tables are now created by the Prisma contract space's migration. Code that ran these statements to prepare a database calls `bringPrismaSpaceUpToDate()` on the control client instead, or `applyInstalledContractSpace` from `@prisma/orm-toolchain/migration-tools/spaces` without a client.
- **`PostgresControlAdapter.signatureLocation` is typed `string`.** It was the literal type `"prisma_contract.marker"`. Code that compared it with that literal compares with `"prisma.signatures"`, or uses the value it holds.
  Prisma 8.0 no longer publishes `PostgresControlAdapter`. The default export of `@prisma/orm-target-postgres/adapter/control` is the adapter's descriptor, a `SqlControlAdapterDescriptor<'postgres'>`; call its `create(stack)` to get the control adapter, a `SqlControlAdapter<'postgres'>`, whose `signatureLocation` is the same `string`.
- **`ContractSignatureReadResult` has a new kind, `earlier-release`.** A contract signature read returns it when Prisma's own tables are still in a release candidate's schema. Code that switches over the kinds exhaustively handles it, for example by reporting that the database needs `prisma db migrate`.
- **`SqlMigrationRunnerErrorCode` includes `MIGRATION.PRISMA_TABLES_MISSING`.** The runner returns it when asked to apply a space before Prisma's own tables exist. Code that switches over the codes exhaustively handles it.
- **`ControlClient` has a new required method, `bringPrismaSpaceUpToDate`.** Code that only calls a control client is not affected. Code that implements `ControlClient` itself, such as a test double or a `createClient` factory passed to `executeMigrateShowPlan`, adds the method; it may return `undefined` when the target carries no Prisma contract space.
  Prisma 8.0 no longer publishes `executeMigrateShowPlan`; `prisma db migrate --show` previews a migration route.

## Prisma's own tables on SQLite have new names

### `sqlite-prisma-tables-renamed`

Search extension code and tests for `_prisma_marker` and `_prisma_ledger`. In each match, name `prisma_signatures` where the code reads or writes a space's signature (its columns are `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at`), `prisma_config` where it reads or writes the policies (one row, column `policies`), and `prisma_ledger` where it reads the ledger (without `contract_json_before` and `contract_json_after`). Both tables also hold rows for the space `_prisma`; a query that lists every space should leave them out with `WHERE space <> '_prisma'`.

### `sqlite-prisma-tables-api-breaks`

- Replace `MARKER_TABLE_NAME` with `PRISMA_TABLE_NAMES.signatures`, `LEDGER_TABLE_NAME` with `PRISMA_TABLE_NAMES.ledger`, and `CONTROL_TABLE_NAMES` with `RESERVED_TABLE_NAMES`, which also lists the release candidates' table names. Import them from `@prisma/orm-target-sqlite/target/contract-free`, not `@prisma/orm-target-sqlite/target/control-tables`.
- Remove calls to `buildControlTableBootstrapQueries` and `buildSignBootstrapQueries`. Code that ran their statements to create Prisma's tables before running the migration runner or signing a database directly applies the target's `_prisma` contract space instead: call `bringPrismaSpaceUpToDate` on the control client, or, without the control client, `applyInstalledContractSpace` from `@prisma/orm-toolchain/migration-tools/spaces` with the SQLite target descriptor's `contractSpace`. The commands `db init`, `db update`, `db migrate` and `db sign` already do this.

## The CLI's route for enum members that keep their names is gone

No target in this repository reports an enum member that keeps its name as data loss any more: PostgreSQL, SQLite and MongoDB replace its stored value with no question. The CLI code that gave such a member its own route is removed.

### `kept-enum-member-route-removed`

Before, when a target's `dataLoss` named an enum value whose member the destination still has, the question under `db update` offered two runs: rename the member to a temporary member with an unused stored value, then rename it back. For members whose edits set `swapsValues: true`, or that shared a stored value with another kept member, the CLI also left out the target's `keepDataAdvice`.

Now the question carries the target's `keepDataAdvice`, and the ways to keep the data that the CLI builds from the target's `keepDataEdit`, and nothing else. A target that sets `swapsValues` can stop setting it. A target that still asks about a member that keeps its name should plan the value replacement instead, as the targets here do: the member is the same object on both sides, so there is nothing to ask.

### `mongo-runner-checked-policies-renamed`

8.0.0-rc.25 gave `MongoMigrationRunnerExecuteOptions` an optional `checkedPolicies`, the database's change policies, which guarded the application space's contract signature write. It is now `policiesInForce`, passed to every contract space's runner: the runner guards the application space's signature with it, and every space's advice offers only routes the policy permits. Rename the option where you pass it to `execute`. Only that option is renamed: the `checkedPolicies` parameter of `updateSignature` (on `ContractSignatureOperations` and `MongoControlAdapter`) and of `signatureSwapFailure` keeps its name, so a target that implements those keeps it. Passing `checkedPolicies` through a variable still compiles, but the runner no longer reads it, so the signature write is not guarded.

## Migration calls use the framework's interface

### `extension-migration-calls-use-framework-interface`

The MongoDB, MySQL and SQLite targets no longer publish a union of their own migration calls: `OpFactoryCall` from `@prisma/orm-target-mongo/target` and `/target/control`, `MysqlOpFactoryCall` and `SqliteOpFactoryCall` are gone, so a later 8.x release can add a migration factory. The published entry points use the framework's `OpFactoryCall` interface from `@prisma/orm-framework/components/control`, whose `factoryName` is any string: MongoDB's `planCalls()` result and `PlannerProducedMongoMigration` hold such calls, `renderOps()` and `renderCallsToTypeScript()` take them (`renderOps()` returns MongoDB operations), and SQLite's `RenameColumnCall.companions` and `RenameTableCall.companions` hold them. What to do:

- Import the framework's `OpFactoryCall` in place of the removed names.
- Where code reads a call's own properties, such as a MongoDB `CreateIndexCall`'s `collection`, narrow with `instanceof` the call class the target exports, and give a call of another class a default branch, as the example below shows.
- A SQLite rename call's `indexReplacements` still gives each drop and create as its own class.
- MongoDB's `planCalls()` no longer takes `statementCalls`.
- MongoDB's `renderOps()` lowers a call that is not one of the MongoDB target's, such as an extension's, through its own `toOp()`, and refuses an operation that is not a MongoDB one with `MIGRATION.INVALID_OPERATION_ENTRY`. Give it calls whose operations are MongoDB operations.

Migration files do not change: they call the migration factories, which are unchanged.

A call from MongoDB's `planCalls()` is the framework's `OpFactoryCall`. To read the properties of one kind of call, narrow it with the class the target exports:

```ts
import type { OpFactoryCall } from '@prisma/orm-framework/components/control';
import { CreateIndexCall } from '@prisma/orm-target-mongo/target/control';

function collectionOf(call: OpFactoryCall): string | undefined {
  if (call instanceof CreateIndexCall) return call.collection;
  return undefined;
}
```

## The ORM client holds only the contract's namespaces

### `fragment-on-the-client`

`fragment(fields, body)` moved from the ORM client to the facade client. It needs no database connection, so the facades put it with the static members: `postgres()`, the serverless client and each of its connections, `sqlite()`, the MySQL and MariaDB clients, each Supabase role-bound client and the Supabase root of the service role client, every transaction and nested transaction, and the static entries.

| Before | After |
| --- | --- |
| `OrmClientRootMembers<Contract>` (ORM client) | `FragmentMember<Contract>`, the `fragment` member a client and its transactions offer |
| `orm({ runtime, context }).fragment(fields, body)` | `fragmentMember<Contract>().fragment(fields, body)` |
| `SqliteOrm`, `MysqlOrm`: the namespace's models and `fragment` unless a model is named `fragment` | the namespace's models only |
| `db.orm.fragment(...)`, `tx.orm.fragment(...)` | `db.fragment(...)`, `tx.fragment(...)` |

Import `FragmentMember` and `fragmentMember` from the `orm-client` entry, such as `@prisma/orm-family-sql/orm-client` or `@prisma/orm-postgres/orm-client`.

A facade or client that offers `orm` offers `fragment` beside it:

- Add `FragmentMember<TContract>` to the interface of its static members and of the members its transactions share, and `...fragmentMember<TContract>()` to the objects it builds for them.
- Where a type picked `fragment` off the ORM client, such as a type for one namespace of the ORM client with `fragment` added, drop `fragment` from it.
- In a test or test double that calls `fragment` on the ORM client, call it on the facade client or on `fragmentMember<Contract>()`.

### `aggregate-operation-names-after-8-0`

An extension that contributes an aggregate operation keeps working when a later 8.x release adds a member to collections with the same name. `orm()` refuses an operation only when its name is one a collection has in Prisma 8.0, such as `where`, `with`, `fragment` or `using`. For a name that a member added later to the base collection class has, the reducer is installed and takes the name on the collection, and the new member is not reachable on that client's collections. A member that a user's own collection class declares, at any depth, always keeps its name, and the operation gets no reducer on that class's collections.

These names are newly refused. An operation named like a member every JavaScript object inherits (`valueOf`, `toString`, `toLocaleString`, `hasOwnProperty`, `isPrototypeOf`, `propertyIsEnumerable`, `__proto__` and the `__define…__`/`__lookup…__` names) used to be skipped without an error, so it never appeared on a collection. An operation named `_row` used to be installed, although a collection's row type is read through `_row`. `orm()` now refuses all of them with `ORM.AGGREGATE_OPERATION_RESERVED`. Rename the operation.

## `updateAll` and `updateAndCount` take no explicit type argument

### `update-all-explicit-type-argument`

`updateAll` and `updateAndCount` now take either the object they took before or a callback that returns it, so they have two type parameters: the collection the call is made on, which TypeScript infers from `this`, and the values the callback returns. A call that passed one explicit type argument fails to compile with `TS2558: Expected 2 type arguments, but got 1`.

In each file the detection matches, first check that the call is made on a Prisma ORM collection, such as `db.orm.public.Post.where(...)` or a variable that holds one, and that it passes one type argument. Leave a method of the same name on another object alone. On such a call, remove the type argument. TypeScript infers both, and the call does what it did before:

```ts
// before: the type argument named the collection the call is made on
const drafts = db.orm.public.Post.where({ draft: true });
await drafts.updateAll<typeof drafts>({ draft: false });
// after
await drafts.updateAll({ draft: false });
```

Nothing changes at run time.

## `fns` comparisons on a model field take the field's input type

### `orm-fns-comparison-takes-field-input-type`

Each field of the model accessor that an ORM callback receives, such as `p` in `collection.where((p, { fns }) => ...)` from `@prisma/orm-postgres/orm-client`, now has the type-only `input` member when the contract has a `FieldInputTypes` entry for the field. The comparisons of `fns` read it, so in extension code that queries a contract with such entries, for example in its tests, a plain value compared with the field must be of the field's input type:

```ts
collection.where((p, { fns }) => fns.eq(p.status, 'NOT_A_MEMBER'));
```

This compiled before and no longer compiles. Code that queries a contract without `FieldInputTypes` is not affected.

A new type error marks a condition that compiled before. On a column that stores the members as text, a value that is not a member matched no row in `fns.eq` and `fns.in`, excluded no row in `fns.ne` and `fns.notIn`, and was compared in text order in `fns.gt`, `fns.gte`, `fns.lt` and `fns.lte`, where it can match rows. Do not edit such a call and do not remove the condition. Report each call that no longer compiles to the user, say which value or narrowing you would propose, say that the condition would then match different rows than before, which before `updateAll` or `deleteAll` changes which rows are written, and ask. This holds for a literal and for a variable of a wider type, such as `string`.

Nothing changes at run time.

## A prepared declaration's parameter can be a list

### `prepared-declaration-param-spec-can-be-a-list`

A prepared statement on PostgreSQL can now take a whole list as one parameter, declared as `{ codecId: 'pg/int8@1', many: { elementNullable: false } }`. So `ParamSpec`, the type of each parameter in a declaration, gains `many?: { readonly elementNullable: boolean }`. It is exported from `@prisma/orm-family-sql/runtime` and from the `family-runtime` entry of each SQL database package, such as `@prisma/orm-postgres/family-runtime`; `PrepareMember` and `prepareQuery` come from the `orm-client` entries. The `ParamSpec` of `@prisma/orm-framework/operations`, which types the arguments and result of an operation, is a different type and does not change. The guide's search finds both, so check which one a file imports before you change it.

Code that only calls `db.prepare` with its own declaration does not change. Code that is generic over a declaration may no longer type-check: a function that wraps `prepare`, `prepareQuery` or `delegatingRuntime`, a class that implements `PrepareMember` or `DelegatingRuntime`, or a type that maps each parameter of a declaration to the value it takes. Where such code treats every parameter as one value of its codec, give a spec with `many` a list of its codec's values (with `null` elements when `elementNullable` is `true`), or pass the declaration type on to `prepare` unchanged. The type check finds each place.

## Sets of values a later 8.x release may grow

### `extension-middleware-handles-later-activities`, `extension-switches-over-later-values`

A middleware's hooks can now receive an activity, an ended result or a value of a kind a later 8.x release adds. `Activity` and `ActivityEndedResult` gain a member whose `kind` is a `FutureCase`, and `ActivityContext.mode` and `.scope`, `TransactionEnded.outcome`, `StatementEnded.outcome` and `.source`, `ClientActivityEnded.outcome` and `.source` and `ActivityFinalizedResult.outcome` accept any string beside their named values. Where a middleware checks every kind or value, with a `switch` or a `never` assignment, give it a branch for the rest, and act there as for a value it does not know: for example, cache nothing or pass the activity on. A middleware that narrows away `'statement'` and `'transaction'` and then reads a client activity's `contentHash` must instead check that the kind is a client kind, whose name always contains a hyphen (such as `orm-call`). `FutureCase` (from `@prisma/orm-framework/utils/types`) only stands for a later kind in the type, and no code can write it; at run time a later kind arrives under its own name, so check for the kinds the middleware knows. Likewise `StatementActivity.returns` accepts any string beside `'rows'` and `'stats'`, and `StatementEnded` gains a member whose `returns` is a `FutureCase`: read `rowCount` after `returns === 'rows'` and `stats` after `returns === 'stats'`, not in an `else` branch.

Sets of values that a later 8.x release may grow now say so in their types, so a `switch` that handles every value needs a `default` branch. They include a column default (`ColumnDefault`, kinds `'literal'` and `'function'`), a field's type (`ContractFieldType`, kinds `'scalar'`, `'valueObject'` and `'union'`), the partial filter of a document index (`Expr`), the database policies a ref declares (`ChangeStrategy`, `DataLossLevel`, `AccessWideningLevel`), a migration statement (`ResolvedMigrationStatement`, `ResolvedRenameStatement` and `MigrationStatementJson`, told apart by `kind` and `entity`), a migration subject (`MigrationSubject` and `MigrationSubjectJson`), a written value and its form (`WrittenValue`, `WrittenScalar`, `WrittenForm`), an argument type's kind (`ArgTypeKind`), the parts of the PSL document a target builds from a database (`PslDefaultValue`, `PslDefaultFunctionValue.name`, `PslAttributeArgument`, `PslAttributeTarget`), a string literal's quote (`StringLiteralQuote`), the PSL parser's symbols, scope resolutions, token kinds, syntax kinds and diagnostic codes (`PslSymbol`, `ScopeResolution`, `TokenKind`, `SyntaxKind`, `PslDiagnosticCode`), and what `init` passes a target's init contribution (`ContractSourceFormat`, and `ContractEntryInput` with kinds `'starter'` and `'prisma7-schema'`). Each is written `NonExhaustive<…>`, from `@prisma/orm-framework/utils/types`. A union of strings gains `(string & {})`; a union of objects gains a member whose `kind` is a `FutureCase`, a value no release has and no code can write, which stands for one a later release adds, and a migration statement also gains members whose `entity` is a `FutureCase`. Where code checks every value, with a `switch` or a `const unreachable: never = value` assignment, add a `default` branch. To keep the compiler's check that every kind the code knows is handled, assign the value there to `FutureCase` in place of `never`, as in `const later: FutureCase = value.kind`: a kind the code forgets is still a compile error. If your extension hands applications any of these sets, re-export the two helper types from every entry of the extension, as Prisma's own extensions do, since an entry can reach a set through types it does not name: `export type { FutureCase, NonExhaustive } from '@prisma/orm-framework/utils/types'`. Without it, an application file that imports only your extension and exports a value taken from such a set fails declaration emit with TS2742 under pnpm. An extension does not release with Prisma, so after an application upgrades Prisma the extension can be handed a value it does not know: in the `default` branch, refuse with the extension's own ordinary error, naming the unknown value and saying the extension needs a newer release, and never treat it as one of the values it knows. Where code reads a member's own property in an `else` branch, check for the kind it means instead. For example, ``arg.kind === 'positional' ? arg.value : `${arg.name}: ${arg.value}` `` over a `PslAttributeArgument` becomes a check of both kinds, `'positional'` giving `arg.value` and `'named'` giving `` `${arg.name}: ${arg.value}` ``, with any other kind refused, and a `contractEntry(input)` that handles `'prisma7-schema'` and then reads `input.mode` first checks `input.kind === 'starter'`. A table keyed by one of these sets, such as a `Record` from each value to a message, accepts any key once the set is open, so a lookup with a value a later release adds returns `undefined` although its type says otherwise: check that the key is present, for example with `Object.hasOwn(table, key)`, before using what it returns.

## More sets of values a later 8.x release may grow

### `extension-more-open-sets-of-values`

More sets of values that a later 8.x release may grow now say so in their types. Each is written `NonExhaustive<…>`, from `@prisma/orm-framework/utils/types`. A union of strings gains `(string & {})`; a union of objects gains a member whose `kind`, or whichever property tells its members apart (`reason`, `status`, `by`, `setting`, `format`), is a `FutureCase`, a value no release has and no code can write, which stands for one a later release adds. The sets:

- an attribute spec's argument types (`ArgType` and `InspectableArgType`, by `kind`);
- the declaration that owns a field in `UnsupportedAttribute.owner` and `UnresolvedTypeReference.owner`;
- why a tagged literal has no written value (`ParsedWrittenScalar`'s `reason`);
- the syntax of an `unwritable` `ReadRefusal`, and the result of `temporalToText()`;
- a PostgreSQL extension node's `location`, and the `objectType` of a PostgreSQL, MySQL or SQLite migration operation's target details;
- a branch of an ORM `combine()` include, and the `aliasSource` of a prepared statement's `decodeContext`;
- why a tagged literal's text cannot be canonicalized (`TaggedLiteralCanonicalization`'s `reason`; `describeTaggedLiteralFailure()` now takes any string);
- why `readWrittenScalar()` read no value (`WrittenScalarResult`'s `reason`, and its `found`), and why a generator function did not resolve (`GeneratorFunctionResolution`'s `reason`);
- what a family's `signSpaces()` returns (`SpaceSignOutcome`'s `status`, and `SpaceSignConflict`'s `reason`), the `by` of a `FailedTypeChange` a target's runner reports, and the `setting` of a `DatabasePolicyDifference`;
- the `format` of a contract source (`ContractSourceProvider`, as the config loaders return it).

Prisma 8.0 no longer publishes `ArgTypeKind`, `InspectableArgType`, `PslDefaultValue`, `PslDefaultFunctionValue`, `WrittenScalarResult` or `readWrittenScalar`. Switch on the value's `kind` or `reason` without importing the union type. Write `ArgType<unknown, Ctx>` where the code wrote `InspectableArgType<Ctx>`. Read a tagged literal with the `writtenScalar` argument type: its `ParsedWrittenScalar` has no `written` value and carries the `reason` when the text cannot be read.

What to do:

- Where code checks every value, with a `switch` or a `const unreachable: never = value` assignment, add a `default` branch. To keep the compiler's check that every kind the code knows is handled, assign the value there to `FutureCase` in place of `never`, as in `const later: FutureCase = value.kind`: a kind the code forgets is still a compile error. If your extension hands applications any of these sets, re-export the two helper types from every entry of the extension, as Prisma's own extensions do, since an entry can reach a set through types it does not name: `export type { FutureCase, NonExhaustive } from '@prisma/orm-framework/utils/types'`. Without it, an application file that imports only your extension and exports a value taken from such a set fails declaration emit with TS2742 under pnpm.
- An extension does not release with Prisma, so after an application upgrades Prisma the extension can be handed a value it does not know. In the `default` branch, refuse with the extension's own ordinary error, naming the unknown value and saying the extension needs a newer release, and never treat it as one of the values it knows.
- For `ContractSourceProvider`'s `format`, branch on `'psl'` and `'typescript'` by name, and treat any other format as one the integration does not read, never as TypeScript.
- A `describeUnsupportedAttribute` that reads `owner.node` first checks that `owner.kind` is `'model'`, `'compositeType'` or `'mixin'`, since the new member has no `node`.

## Stored files carry a format version

### `stored-files-format-version`

Each file Prisma stores now says which version of its format it is in, so a later release can refuse a file written by a newer release instead of misreading it. An extension bundles stored files: its emitted `src/contract.json`, the `migration.json` of each of its migrations, `migrations/refs/head.json` and its contract snapshots. A descriptor imports them, and this release reads each one's version first. Up to `8.0.0-rc.29`, a `migration.json` or head ref a release candidate wrote without it is still read, converted in memory. A contract or snapshot a release candidate wrote is not. The contract stores what it requires as `capabilities`, which this release refuses, whatever its format version, with `CONTRACT.VALIDATION_FAILED` and the message "This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED" Before that check, an application that loads an extension a release candidate built refuses it with `MIGRATION.DESCRIPTOR_HEAD_HASH_MISMATCH`, and a snapshot is refused with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because their hashes were computed by the old hash rules. The `contract-hash-inputs` step of this release's upgrade instructions, run on the extension package, fixes all of these: it rewrites every hash, the contract and every snapshot. A `migration.json` or head ref from the newest release candidate is otherwise read as that release candidate wrote it, and holds this release's hashes once the `contract-hash-inputs` step has run. A file from an earlier release candidate also needs the other upgrade steps of each release since the one that wrote it; the command that reads the file names the step for content it no longer accepts. After `8.0.0-rc.29`, an extension built without it fails to load with `CONTRACT.FORMAT_VERSION_MISSING` (for the contract) or `MIGRATION.FORMAT_VERSION_MISSING` (for a `migration.json` or the head ref). The error names the extension and the file, and tells the application's developer to upgrade the extension, or to ask its author to republish it: the application cannot fix a file inside the extension's package.

```jsonc
// contract.json, before
{ "schemaVersion": "1", "targetFamily": "sql", ... }
// after
{ "formatVersion": 1, "targetFamily": "sql", ... }

// refs/head.json, before
{ "hash": "...", "invariants": [] }
// after
{ "formatVersion": 1, "hash": "...", "invariants": [] }

// migration.json, before
{ "from": null, "to": "...", ... }
// after
{ "formatVersion": 1, "from": null, "to": "...", ... }
```

Commit your work first. Then run the script once for each extension package, from the folder that holds the skills copy, and give it the package's folder as its one argument, relative to where you run it; without one, it works on the working directory. For a package at the repository root, the argument is `.`; for one in `packages/extension-foo`:

```sh
node .agents/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/stored-files-format-version/stored-files-format-version.ts packages/extension-foo
```

Do not give it a folder that holds more than the package, such as the root of a monorepo: it would also reach files that look like Prisma's but are not, such as test fixtures. If one of them cannot be read as Prisma's, the script changes no file at all and exits with code 1. The script takes one argument at most, the folder, and no option.

The path names the copy of the `prisma-8` skill in `.agents/skills/`. Put the folder of the newest release's skill in its place, as [Step 0 of the upgrade reference](../../../../references/upgrade-extension.md#step-0--read-the-newest-releases-skill) says.

Node 24 or later runs the TypeScript script directly. It reads and writes files only. It walks the folder you gave it, skipping `node_modules`, `dist`, `build`, directories whose name starts with a dot, and, in a git repository, the files and folders git ignores other than a migrations folder and what is in it. In every contract (any `*.json` file with `targetFamily`, `storage` and `schemaVersion` at the top level) it replaces `"schemaVersion": "1"` with `"formatVersion": 1`. In every `migration.json` that has an `ops.json` next to it, and every ref file under the package's `migrations/refs/` (or the migrations folder the package configures under another name; the script recognises a migrations folder by the contract snapshot store or the migrations in it, not by its name, and a ref in any other `refs` folder by its `hash` and `invariants`), it adds `"formatVersion": 1` as the first field. It keeps the rest of each file's bytes, prints each file it changed, and says so when nothing needed changing. A field a ref file does not have, which earlier releases ignored and dropped when they wrote the ref again, it drops and lists. It checks every file before it writes any. It changes no file, prints `Changed no file, because:` with what is wrong with each file and what to do, and exits 1 when it cannot tell the file is one a release of Prisma wrote: a `contract.json`, `migration.json` or ref file it cannot read or parse; a ref file in a migrations folder it recognises without a `hash` or an `invariants` list; a `migration.json` next to an `ops.json` with a field the format does not have or without one it has; a contract with both `formatVersion` and `schemaVersion`, or a `contract.json` holding a contract with neither; a contract whose `schemaVersion` is not `"1"`. Outside a migrations folder it recognises, it leaves alone, without a report, any file in a `refs` folder without a ref's content (a `hash` that is `empty` or a 64-character storage hash, and an `invariants` list of strings). If a command still refuses a ref file after the script ran, that ref was already invalid, and earlier releases refused it too: restore it from version control, or correct it by hand, since no Prisma command writes the head ref in an extension's own package: its `hash` is the `storage.storageHash` of the contract the extension emits. It also reports a stored file whose `formatVersion` is not `1` and a snapshot's `contract.json` that is not a JSON object. It does not follow symbolic links. It ignores a link to the package folder or a folder above it, and a link to a folder inside the package that the walk enters or to a `.json` file in one, unless the walk would read the target as another kind of file than at the link, such as a ref in `migrations/refs/` that links to a file elsewhere; it reports such a link and exits 1. It reports a link to any other file or folder, outside the package or skipped by the walk, that holds a stored file it would change or report.

No hash covers the format version: the storage hash, the head ref's hash, snapshot directory names and each `migrationHash` stay as they are. Then run the `contract-hash-inputs` script below, and only then `prisma contract emit`, which writes the new form of `contract.json`. Rebuild the package and publish it as those instructions say.

Code that catches these errors can test for them with `isFormatVersionError`, from `@prisma/orm-framework/contract/format-version`.

### `descriptor-self-consistency-takes-contract-json`

```ts
// before
assertDescriptorSelfConsistency({
  extensionId: 'my-extension',
  target: contractJson.target,
  targetFamily: contractJson.targetFamily,
  storage: contractJson.storage,
  headRefHash: headRef.hash,
});

// after
assertDescriptorSelfConsistency({
  extensionId: 'my-extension',
  contractJson,
  headRefHash: headRef.hash,
});
```

### `contract-space-from-json-reads-stored-files`

Every call passes the extension's id as `spaceId`, the same id as the descriptor's `id`, so an error about a bundled file names the extension. A call that builds the head ref in code passes the file instead:

```ts
// before
contractSpaceFromJson({
  contractJson,
  migrations,
  headRef: { hash: contractJson.storage.storageHash, invariants: [] },
});

// after
import headRef from '../../migrations/refs/head.json' with { type: 'json' };

contractSpaceFromJson({ spaceId: 'my-extension', contractJson, migrations, headRef });
```

A head ref may not declare `policies`; `contractSpaceFromJson` refuses one that does.

### `canonicalize-contract-takes-version-from-serializer`

Remove the `schemaVersion` option. The version comes from `serializeContract`: pass the target's contract serializer, whose `serializeContract` returns `formatVersion: 1`.

```ts
// before
const canonical = canonicalizeContract(contract, {
  schemaVersion: '1',
  serializeContract: (c) => serializer.serializeContract(c),
});

// after
const canonical = JSON.stringify(
  canonicalizeContractToObject(contract, {
    serializeContract: (c) => serializer.serializeContract(c),
    normalizeStorage: serializer.normalizeStorage,
  }),
  null,
  2,
);
```

The "after" code calls `canonicalizeContractToObject` from `@prisma/orm-framework/contract/hashing`, because Prisma 8.0 no longer publishes `canonicalizeContract`. In this release `canonicalizeContract` takes the same options and returns exactly this string, so the code works in this release and in 8.0. Replace each call of `canonicalizeContract` with it.

A `serializeContract` of your own that returns no `formatVersion` now produces a canonical contract without one, which this release refuses to read.

### `contract-serializer-prints-version-1`

A target that writes its contract in its own shape overrides `printContractV1`, which returns the contract without `formatVersion`; the base class adds it:

```ts
// before
class MyTargetContractSerializer extends SqlContractSerializerBase<MyContract> {
  override serializeContract(contract: MyContract): JsonObject {
    return printMyContract(contract);
  }
}

// after
class MyTargetContractSerializer extends SqlContractSerializerBase<MyContract> {
  protected override printContractV1(contract: MyContract): JsonObject {
    return printMyContract(contract);
  }
}
```

A serializer that still overrides `serializeContract` writes a contract without `formatVersion`, which its own `deserializeContract` then refuses.

## A contract's hashes cover only what the contract means

### `contract-hash-inputs`

A contract has three hashes: the storage hash (`storage.storageHash`), the profile hash (`profileHash`) and the execution hash (`execution.executionHash`). Until this release each covered its own section inside a stand-in contract with a fixed `schemaVersion` and blank fields. Now each covers only its own section, and no longer the target or the family. So a project that moves to another target with the same storage, such as from MySQL to MariaDB, keeps its storage hashes, and with them its migrations, snapshots and refs; its profile hash changes where the capabilities differ, as they do from MySQL to MariaDB, and each database is signed again with `prisma db sign`. So every hash changes once, and from `8.0.0` the rules that compute them do not change within the major version.

An extension's package carries these hashes: its emitted `src/contract.json` and `contract.d.ts`, `migrations/refs/head.json`, the `from`, `to` and `migrationHash` of each `migration.json` and any storage hash in its `ops.json`, the snapshots under `migrations/snapshots/<hash>/` and the `migration.ts` that import them. When an application loads the extension, this release recomputes the hash of the bundled contract and compares it with the head ref. An extension published for an earlier release therefore fails to load with `MIGRATION.DESCRIPTOR_HEAD_HASH_MISMATCH`, which names the extension.

The script works on files with or without `formatVersion`, and leaves their format as it is, so it does not matter whether you have run the upgrade step for the stored-file format version (`stored-files-format-version`). Commit your work, then run the script from the folder that holds the skills copy:

```sh
node .agents/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/contract-hash-inputs/contract-hash-inputs.ts packages/extension-foo
```

As with the format version script, run it once for each extension package and give it the package's folder, here `packages/extension-foo`, or `.` for a package at the repository root. The script checks every stored file below that folder before it changes anything. A hand-written `migration.json` whose `migrationHash` does not match its migration, or a snapshot with hashes no release wrote, makes it change no file and exit with code 1; a lone contract file, such as a test fixture, is left alone, as the next paragraph says. It skips the files and folders git ignores, other than a migrations folder and what is in it.

The path names the copy of the `prisma-8` skill in `.agents/skills/`. Put the folder of the newest release's skill in its place, as [Step 0 of the upgrade reference](../../../../references/upgrade-extension.md#step-0--read-the-newest-releases-skill) says.

Node 24 or later runs the TypeScript script directly. It reads and writes files only. It first checks that each stored storage hash, and each snapshot directory's name, is the hash the old rules or the new rules give the contract's content, and that each `migrationHash` matches its migration. If one does not, the file was edited by hand or comes from another release: the script changes no file, names each such file, and exits 1. The one exception is a contract that is not a snapshot and whose storage hash no migration, ref or snapshot names, such as a hand-made test fixture: the script leaves that file alone, prints the hashes its content gives, still upgrades the rest of the package, and exits 1. An intermediate contract, which a migration's `migration.ts` imports to type the queries of a data migration and which sits beside that `migration.ts`, `migration.json` and `ops.json`, is left alone the same way when its storage hash is one nothing names, but listed last under "Intermediate contracts, left as they are", and does not make the script exit 1; when it is all that is left, every run exits 0. Leave it as it is and do not set its hashes: only that `migration.ts` reads it, and it is not run again after this upgrade. A contract whose `execution.mutations.defaults` refs still have the keys `table` and `column`, which 8.0.0-rc.13 renamed to `entry` and `field`, is left alone like one with wrong hashes when it is not a snapshot and nothing names its storage hash: an intermediate contract is listed as one, and any other is listed under "Left unchanged:" and makes the script exit 1. A snapshot with such refs, or a contract something names, makes the script change no file and exit 1, listing the contract under "Changed no file, because:"; for one under `migrations/`, run the command the message gives from the package folder, which runs the script of the 8.0.0-rc.12 to 8.0.0-rc.13 step `execution-ref-entry-field` from the same skill copy, `node <skill>/upgrading/extension/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/scripts/execution-ref-entry-field/rename-execution-ref-keys.ts`, or emit any other contract again, as that step says, and run this script again. Otherwise it rewrites every hash listed above, renames each snapshot directory to its new hash, and recomputes each `migrationHash`, keeping every other byte of each file. It also renames each contract's and snapshot's `capabilities` to `requiredCapabilities`, and the type of that list in each `contract.d.ts`: `sql.interactiveTransactions` becomes `conn.interactiveTransactions`, every other `sql.` and `postgres.` key becomes `db.`, and a PostgreSQL contract loses the nine keys the release candidates wrote that nothing reads, such as `postgres.jsonAgg`. A contract a development build wrote, with `requiredCapabilities` grouped by provider (`{ "db": { "returning": true } }`), gets the sorted list too, of the keys it sets to `true`; a contract already in the list form keeps it. This release refuses a contract that still has `capabilities`, and a snapshot cannot be emitted again, so the script is the only way to bring one to this release. It changes no file, names the contract and exits 1 when a contract's capabilities cannot be renamed: two old keys become one key with different values (such as `sql.distinctOn: false` beside `postgres.distinctOn: true`, which both become `db.distinctOn`), the file has both `capabilities` and `requiredCapabilities`, `requiredCapabilities` is neither a list of strings nor an object, or a `sql` or `postgres` namespace of `capabilities`, or a provider of a grouped `requiredCapabilities`, is not an object. Emit the contract again with `prisma contract emit` if Prisma writes it, or fix the file by hand, and run the script again. It does not follow symbolic links. It also changes no file at all, names the cause and exits 1 when a link leads to a file or folder that holds stored files and that the walk does not reach, inside the package where the walk skips or outside the package, or that the walk reaches but reads as another kind of file, such as a ref in `migrations/refs/` that links to a file elsewhere, or when a snapshot directory, or the `contract.json` in one, is itself a link, wherever it points, or a folder above it is a link to a place where the snapshot is not under a `snapshots` folder by the same hash, such as a `snapshots` folder linked to a folder with another name, since the script renames each snapshot directory to its new storage hash and through the link it would keep the old name, or when a link outside a snapshot directory points into one, such as a `contract.json` linked to a snapshot's, since after the rename the link would point at nothing, or when a snapshot whose storage hash changes cannot be rewritten without changing other content: migrations and refs would then name a snapshot directory that keeps its old name. Fix the file as the report says and run the script again. It prints what it changed; a second run changes nothing. If you ran `prisma contract emit` with this release before the script, and the contract source holds a value the earlier release left out, the emitted contract's storage hash differs from the new hash of the contract the earlier release wrote, which is the one your databases are at. The script gives every snapshot, migration and ref that named the old hash that new hash, whether or not a snapshot of the contract is left. It leaves the emitted contract as it is and lists it with both hashes, on every run; "When the emitted contract gets a different storage hash" below says what to do. Two kinds of snapshot are accepted although a stored hash does not match. An earlier release may have written a snapshot's profile or execution hash by other rules, and no version of the file has the right one; `prisma db sign <contract reference>` copies a snapshot's profile hash into the database's contract signature, so the script gives such a snapshot the hashes its content gives, before any database is signed, and lists it. And the upgrade steps that renamed MongoDB indexes and field storage names rewrote snapshots in place and kept their storage hashes, because contract signatures, the ledger and migrations name a snapshot by its hash; such a MongoDB snapshot, whose directory name and stored hash agree, takes the new hash of its content, every file that names it follows, and the script lists it.

Then run `prisma contract emit`, build the package and run its tests, and publish a new version. An application must upgrade the extension together with Prisma: an older version of the extension does not load in this release, and this version does not load in an earlier one.

Do not run again the `migration.ts` of a migration the extension already shipped. This release can write other checks into `ops.json` than the release that planned the migration, such as new prechecks and postchecks, so running one changes its `ops.json` and its `migrationHash`, and the migration is no longer the one applications have applied. The script changes those `migration.ts` files without running them, and the migration hash does not cover `migration.ts`. A CI check that runs each changed `migration.ts` and compares what it writes with the committed files fails on the upgrade's pull request for that reason; make an exception for that one pull request.

Add no migration in this version: publish any new migration in a version for the release before, and leave this one with the migrations it already had. An application deploys every pending migration, its own and its extensions', before it upgrades, then upgrades Prisma and the extension in a release of its own, whose deploy runs `prisma db sign --no-advance-ref` (with `--force` where the database's change policy permits only migrations) and then `prisma db migrate` against each database that existed before it. The release assumes every database is at the newest contract of the application and of every extension: `db sign` signs the extension's space at the extension's head, whatever contract the application names, so a database must already be there. A migration first shipped in this version would not be in the database yet: signing would then fail, because the schema does not match, or, for a migration that only drops something or moves data, mark the space as up to date so the migration never runs. The application's guide gives these steps.

##### When the emitted contract gets a different storage hash

The earlier release left out almost every `false`, `[]` and `{}` in the storage section when it wrote `contract.json`. This release keeps every such value except the defaults each family names as the same as leaving the value out, such as an index's `unique: false`. The values the earlier release left out and this release keeps include a PostgreSQL index's options, a type's parameters, a value set member that is an object (such as `{ "round": false }`), the entries an extension pack adds to storage, a MongoDB index's partial filter expression, a MongoDB collation's `backwards: false` and `normalization: false`, a MongoDB collection's storage engine and clustered index options, and a MongoDB validator's `additionalItems: false`. For example, an index with the options `{ fastupdate: false }` was written with the options `{}`, and its migration created the index without `fastupdate = false`. This release keeps those values. If the extension's contract source holds one, the script gives the stored contract, without the value, its new hash, and `prisma contract emit` then writes the value back and a different storage hash. To tell, compare the emitted contract's `storageHash` with the new hash the script printed for it under "Storage hashes (old -> new)", or, if you ran `prisma contract emit` before the script, read the list of such contracts that the script prints; `git diff` on `src/contract.json` also shows the value restored. The same happens to a default generator's parameters, but they are in the execution section, not in storage: `prisma contract emit` writes such a value back and gives the contract a new execution hash, which no database or migration checks, so it needs no migration. After `prisma contract emit`, the file may also list a table's foreign keys and a collection's MongoDB indexes in a new order, which changes no hash; only the `storageHash` comparison tells whether the hash changed.

The databases were built without the value, so the extension now needs a migration, and this version cannot carry one, for the reason above. In this version, change the source so that `prisma contract emit` writes the storage hash the script printed again, and publish that. Restore the value in a later version, with a migration that applies it to the database for the first time. `prisma migration plan` cannot plan every such change: for a change to an index's options, such as `fastupdate`, it stops with `MIGRATION.PLANNING_FAILED` and advises `migration new`. Then write the migration by hand. Run `prisma migration new --name <name>`, which writes a migration from the contract the `db` ref names to the emitted contract (where there is no `db` ref, add `--from <hash>` with the hash in `migrations/refs/head.json`, which the script rewrote). In its `migration.ts`, import `rawSql` from `@prisma/orm-postgres/migration`, beside `Migration` and `MigrationCLI`, and return one operation that runs the statement, naming the index as the emitted `contract.json` does:

```ts
import { Migration, MigrationCLI, rawSql } from '@prisma/orm-postgres/migration';

// in the class that `prisma migration new` wrote:
  override get operations() {
    return [
      rawSql({
        id: 'index.post_meta_gin_3aa57499.fastupdate',
        label: 'Set fastupdate = off on index "post_meta_gin_3aa57499"',
        operationClass: 'widening',
        target: {
          id: 'postgres',
          details: { schema: 'public', objectType: 'index', name: 'post_meta_gin_3aa57499' },
        },
        precheck: [],
        execute: [
          {
            description: 'Set fastupdate = off',
            sql: 'ALTER INDEX "public"."post_meta_gin_3aa57499" SET (fastupdate = off)',
          },
        ],
        postcheck: [],
      }),
    ];
  }
```

Then run `node <migration directory>/migration.ts`, which writes the migration's `ops.json` and its hash into `migration.json`.

A family or target built outside Prisma that computes hashes itself changes its calls. `computeStorageHash`, `computeProfileHash`, `computeExecutionHash` and `buildExecutionSection`, from `@prisma/orm-framework/contract/hashing`, no longer take `target` or `targetFamily`; remove both from each call. Prisma 8.0 no longer publishes `computeExecutionHash`: `buildExecutionSection` hashes the section it builds, so build the section with it and read its `executionHash` (it returns `undefined` when there are no defaults). `computeProfileHash` takes `requiredCapabilities` in place of `capabilities`. `computeStorageHash`, `canonicalizeContract` and `canonicalizeContractToObject` take a required `normalizeStorage`, the family's normal form of `storage`: a SQL target passes `normalizeSqlStorage` from `@prisma/orm-family-sql/contract/normal-form`.

```ts
// Before
computeStorageHash({ target: 'my-db', targetFamily: 'sql', storage });
// After
computeStorageHash({ storage, normalizeStorage: normalizeSqlStorage });
```

Such a family or target can then check that its own contracts keep their hashes within the major with `assertContractHashes`, from the same module; its README shows how.
