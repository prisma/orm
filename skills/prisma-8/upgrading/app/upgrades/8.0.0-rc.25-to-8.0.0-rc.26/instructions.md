---
from: "8.0.0-rc.25"
to: "8.0.0-rc.26"
changes:
  - id: list-the-platform-packages
    summary: |
      The database package (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` or `@prisma/orm-mongo`) and every extension now name the Prisma packages they are built on, the platform packages, as peer dependencies instead of bringing them along. List each of them in the application's `package.json`, at the same version as the database package. Nothing in application code changes.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)"\s*:'
  - id: config-imports-prisma-config
    summary: |
      `prisma.config.ts` imports `definePrismaConfig` from `prisma/config`, and the application no longer lists `@prisma/cli-engine`, so the config is made by the engine the `prisma` command runs and no line of the application's own can name another version.
    detection:
      glob: "**/{prisma.config.ts,prisma.config.mts,prisma.config.cts,prisma.config.js,prisma.config.mjs,prisma.config.cjs,package.json}"
      matches:
        - "(['\"])@prisma/cli-engine\\1"
  - id: facade-paths-an-application-uses
    summary: |
      The database packages (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo`) now publish only the paths an application, a generated file or the documentation imports. The paths they forwarded from the platform packages and no application needs are removed: every `utils` and `driver` path, every `relational-core` path but `relational-core/ast`, the `control` path of the adapter, driver and target, and most of the `adapter`, `target`, `components`, `contract`, `family-contract` and `family` paths. Each removed module is still published by a platform package, under that package's own name. Run this guide's colocated script: it changes each such import to the platform package's path; on PostgreSQL and MongoDB, an import of the default alone from `target/pack` or `family/pack` to the database package's own `target` or `family`; and an import of `param` alone or `isStructuredError` alone to the database package's `runtime`.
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
      The names Prisma's packages published with Marker in them say Signature, such as `readMarker`, now `readSignature`, and the client option `verifyMarker`, now `verifyContractSignature`; a type that stands alone in an import says `ContractSignature`, such as `MarkerReadResult`, now `ContractSignatureReadResult`; the outcome of signing a space, `SpaceSignature`, is `SpaceSignOutcome`. The path `@prisma/orm-target-mysql/target/marker-lock` is `@prisma/orm-target-mysql/target/signature-lock`. The script renames a name where a file imports it from an `@prisma/orm-*` package, and a renamed option or method where such a file passes, calls or declares it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\w$])(?:buildSignMarkerBootstrapQueries|MARKER_LOCK_TIMEOUT_SECONDS|withMarkerReadErrorHandling|VERIFY_CODE_MARKER_MISSING|VERIFY_CODE_HASH_MISMATCH|ContractMarkerRecordLike|SpaceMarkerHashConflict|parseContractMarkerRow|rethrowMarkerReadError|errorMarkerReadFailed|errorMarkerRowCorrupt|ContractMarkerRecord|contractHashAtMarker|parseMarkerRowSafely|SpaceMarkerConflict|MarkerCheckSection|VerifyMarkerOption|errorMarkerMissing|ContractMarkerRow|MarkerCheckResult|MarkerDestination|MarkerSwapFailure|SpaceMarkerRecord|acquireMarkerLock|errorHashMismatch|markerSwapFailure|releaseMarkerLock|MarkerOperations|MarkerReadResult|sameMarkerHashes|SpaceSignature|withMarkerLock|MarkerHashes|MarkerInsert|MarkerReader)(?![\w$])[^;]*?\bfrom\s*[''"]@prisma/orm-'
        - '@prisma/orm-[\s\S]*(?:\.\s*(?:bootstrapSignMarkerQueries|databaseMarkerHashBySpace|currentMarkerStorageHash|currentMarkerInvariants|readMarkerDiscriminated|currentMarkerHash|markerRowsBySpace|markerInvariants|markersBySpaceId|holdMarkerLock|markerLocation|readAllMarkers|currentMarker|orphanMarkers|insertMarker|markerReader|updateMarker|verifyMarker|markerCheck|markerDrift|initMarker|lockMarker|markerHash|readMarker|skipMarker|markerOps)(?![\w$])|(?:(?<!\$)\{|[,;])\s*(?:(?:readonly|async|public|private|protected|static|override)\s+)*(?:bootstrapSignMarkerQueries|databaseMarkerHashBySpace|currentMarkerStorageHash|currentMarkerInvariants|readMarkerDiscriminated|currentMarkerHash|markerRowsBySpace|markerInvariants|markersBySpaceId|holdMarkerLock|markerLocation|readAllMarkers|currentMarker|orphanMarkers|insertMarker|markerReader|updateMarker|verifyMarker|markerCheck|markerDrift|initMarker|lockMarker|markerHash|readMarker|skipMarker|markerOps)\s*\??\s*[:(]|\breadonly\s+(?:bootstrapSignMarkerQueries|databaseMarkerHashBySpace|currentMarkerStorageHash|currentMarkerInvariants|readMarkerDiscriminated|currentMarkerHash|markerRowsBySpace|markerInvariants|markersBySpaceId|holdMarkerLock|markerLocation|readAllMarkers|currentMarker|orphanMarkers|insertMarker|markerReader|updateMarker|verifyMarker|markerCheck|markerDrift|initMarker|lockMarker|markerHash|readMarker|skipMarker|markerOps)\s*=)'
        - '@prisma/orm-target-mysql/target/marker-lock'
    script: ./scripts/contract-signature-names/contract-signature-names.ts
  - id: code-reads-required-capabilities
    summary: |
      A contract of every database, MongoDB included, stores what it requires as `requiredCapabilities` in place of `capabilities`, with each key prefixed by who provides it: `conn.interactiveTransactions` for the connection, and `db.` for every other key. Code that reads `contract.capabilities` reads `contract.requiredCapabilities`: the list is sorted capability keys, so `contract.capabilities.sql.returning` becomes `contract.requiredCapabilities.includes('db.returning')`, and `contract.capabilities.postgres.distinctOn` becomes `contract.requiredCapabilities.includes('db.distinctOn')`. A contract built by hand, such as one in a test, renames its field and keys the same way. `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are lists of keys too, such as `['conn.interactiveTransactions', 'db.enums', …]`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\bcontract\s*(?:\?\.|\.)\s*capabilities\b'
        - '\.capabilities\s*(?:\?\.|\.)\s*(?:sql|postgres)\b|\.capabilities\s*(?:\?\.)?\[\s*[''"](?:sql|postgres)\b'
        - '\bcapabilities[''"]?\s*:\s*\{\s*[''"]?(?:sql|postgres)[''"]?\s*:'
        - '\b(?:mysql|mariadb|sqlite)AdapterCapabilities\s*(?:\?\.|\.)\s*sql\b'
        - 'Object\.(?:entries|keys|values)\(\s*[\w.?]*\.(?:required)?[cC]apabilities\b'
  - id: stored-contract-needs-the-upgrade-script
    summary: |
      This release refuses to read a `contract.json` that a release candidate wrote, for every database, with `CONTRACT.VALIDATION_FAILED`, because it stores `capabilities`. A migration snapshot a release candidate wrote is refused before that, with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. Run the `contract-hash-inputs` script of this release, which rewrites both, and then `prisma contract emit`, as the `contract-hash-inputs` instructions say. For PostgreSQL, see also `postgres-emitted-contract-is-emitted-again`.
    detection:
      glob: "**/contract.json"
      matches:
        - '(?<![\s\S])(?![\s\S]*"requiredCapabilities")(?![\s\S]*"target"\s*:\s*"postgres")(?=[\s\S]*"targetFamily")[\s\S]*"capabilities"\s*:'
  - id: required-capabilities-as-list
    summary: |
      A contract stores its required capabilities as a sorted list of keys, such as `["conn.interactiveTransactions", "db.returning"]`, not as maps grouped by prefix. Code that read `requiredCapabilities.db.returning` checks `requiredCapabilities.includes('db.returning')`. `postgresRequiredCapabilities` and its type `PostgresRequiredCapabilities` are removed: the source options take the list the author writes.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - 'requiredCapabilities\??\.(db|conn)\b'
        - 'requiredCapabilities(\?\.)?\[\s*[''"](db|conn)[''"]'
        - '\b[Pp]ostgresRequiredCapabilities\b'
        - 'Object\.(?:entries|keys|values)\(\s*[\w.?]*\.(?:required)?[cC]apabilities\b'
  - id: stored-required-capabilities-as-list
    summary: |
      This release refuses a `contract.json` or migration snapshot whose `requiredCapabilities` is grouped by prefix, as a development build wrote it, with `CONTRACT.VALIDATION_FAILED`. The `contract-hash-inputs` script of this release, which every project runs, rewrites it to the sorted list of keys and computes its profile hash again; then each database is signed as the `contract-hash-inputs` instructions say. A contract already in the list form keeps its profile hash.
  - id: postgres-contract-lists-required-capabilities
    summary: |
      A PostgreSQL contract now lists every capability it requires, where the contract is written: `defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver], ... })`, the config's contract entry `{ path: './prisma/contract.prisma', requiredCapabilities: [...postgres18, ...postgresDriver] }`, or `prisma7Schema(path, { requiredCapabilities: [...postgres18, ...postgresDriver] })`. Each key names who provides it: `db.` for the database, such as `db.returning`, and `conn.` for the connection, such as `conn.interactiveTransactions`. `postgres15` to `postgres18` list what each PostgreSQL version provides, and `postgresDriver` what the driver's connection provides; import them beside `defineContract` or `defineConfig`. A contract without the list still works: it requires the newest version's list and the driver's, and `prisma contract emit` warns with `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED` until the list is added. Prisma 8.0 requires the list. Add the list, run `prisma contract emit` after the `contract-hash-inputs` script, then sign each database as the `contract-hash-inputs` instructions say.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '@prisma/orm-postgres/(?:config|contract-builder)[''"]'
  - id: postgres-config-without-define-config-passes-capabilities
    summary: |
      A config that builds a PostgreSQL contract source itself, with `prismaContract` or `prisma7Contract`, passes the source `requiredCapabilities: [...postgres18, ...postgresDriver]` from `@prisma/orm-postgres/config`. Without it, a source passed to the PostgreSQL `defineConfig` requires the newest version's list and the driver's and `prisma contract emit` warns, until Prisma 8.0. A config built with the core `defineConfig`, which names the target, adapter and driver itself, gets no default: its next `prisma contract emit` writes a contract that lists no capabilities, so the features that need a capability, such as `transaction()`, are refused, includes still work with one query per relation, and a schema with a scalar list or `@@check` does not emit. Add the `requiredCapabilities` line before emitting.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprisma(?:7)?Contract\s*\('
  - id: postgres-emitted-contract-is-emitted-again
    summary: |
      A PostgreSQL `contract.json` and the migration snapshots a release candidate wrote store what the contract requires as `capabilities`, with `sql.` and `postgres.` keys. This release refuses to read such a `contract.json`, with `CONTRACT.VALIDATION_FAILED`. A migration snapshot a release candidate wrote is refused before that, with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. The `contract-hash-inputs` script of this release rewrites both, and `prisma contract emit` then writes the contract's own list.
    detection:
      glob: "**/contract.json"
      matches:
        - '(?<![\s\S])(?=[\s\S]*"target"\s*:\s*"postgres")(?![\s\S]*"requiredCapabilities")'
  - id: postgres-transaction-needs-interactive-transactions
    summary: |
      `transaction()` on a PostgreSQL client, a serverless connection or a Supabase role-bound client needs the contract to require `conn.interactiveTransactions`. `postgresDriver` lists it; a list that leaves it out makes the callback passed to `transaction()` a type error, and makes `transaction()` throw `ORM.CAPABILITY_MISSING` at run time.
  - id: postgres-hand-built-contract-lists-capabilities
    summary: |
      A contract stores what it requires as `requiredCapabilities`, a sorted list of keys prefixed `db.` or `conn.`, such as `db.returning`. The client no longer adds its target's, adapter's and driver's capabilities to the contract's. A contract built by hand, not emitted, must list every capability it uses there, and code that reads a contract's capabilities reads `requiredCapabilities`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.capabilities\s*(?:\?\.|\.)\s*(?:sql|postgres)\b|\.capabilities\s*(?:\?\.)?\[\s*[''"](?:sql|postgres)\b'
        - '\bcapabilities[''"]?\s*:\s*\{\s*[''"]?(?:sql|postgres)[''"]?\s*:'
  - id: postgres-signing-refuses-servers-older-than-15
    summary: |
      `prisma db verify`, `prisma db sign`, `prisma db migrate`, `prisma db update` and `prisma db init` now refuse a PostgreSQL database that does not provide what the contract requires of it, and every server older than PostgreSQL 15.
  - id: postgres-capability-flags-removed
    summary: |
      PostgreSQL contracts no longer list `postgres.orderBy`, `postgres.limit`, `postgres.lateral`, `postgres.jsonAgg`, `postgres.returning`, `sql.enums`, `postgres.pgvector.cosine`, `postgres.postgis.geometry` or `postgres.paradedb/bm25`. Nothing read them, and no `db.` key replaces them. Remove any reference to them.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bpostgres\.(?:orderBy|limit|lateral|jsonAgg|returning)\b'
        - 'pgvector\.cosine|postgis\.geometry|paradedb/bm25'
  - id: postgres-capability-exports-moved
    summary: |
      `postgresAdapterCapabilities`, from `@prisma/orm-target-postgres/adapter/adapter`, is now empty, and Prisma 8.0 removes it. Nothing needs to read it. The database's capabilities are in `postgresCapabilitiesByVersion` from `@prisma/orm-target-postgres/target/server-version`. `PostgresDatabaseSchemaNode.pgVersion` is replaced by `serverVersionNumber`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bpostgresAdapterCapabilities\b'
        - '\bpgVersion\b'
  - id: stored-files-format-version
    summary: |
      Every file Prisma stores in a project now names its format version. A `contract.json`, and each contract snapshot under `migrations/snapshots/<hash>/`, has `"formatVersion": 1` where it had `"schemaVersion": "1"`. Every `migration.json` and every ref file under `migrations/<space>/refs/` starts with `"formatVersion": 1`. Release candidates up to `8.0.0-rc.29` still read a `migration.json` or a ref file without it, as the format a release candidate wrote, and change nothing on disk. A contract or a snapshot a release candidate wrote stores what it requires as `capabilities`, which this release refuses until the `contract-hash-inputs` step of this release rewrites it. Later releases, `8.0.0` included, refuse such a file, with `CONTRACT.FORMAT_VERSION_MISSING` or `MIGRATION.FORMAT_VERSION_MISSING`. Run the colocated script on the project before you upgrade past `8.0.0-rc.29`: it adds the version to each file, and removes from a ref file any field a ref does not have. No hash changes.
    detection:
      glob: "**/*.json"
      matches:
        - '"schemaVersion"\s*:\s*"1"[\s\S]*"targetFamily"\s*:|"targetFamily"\s*:[\s\S]*"schemaVersion"\s*:\s*"1"'
        - '(?<![\s\S])(?![\s\S]*"formatVersion")[\s\S]*"migrationHash"\s*:'
        - '(?<![\s\S])(?![\s\S]*"formatVersion")(?=[\s\S]*"hash"\s*:)[\s\S]*"invariants"\s*:'
    script: ./scripts/stored-files-format-version/stored-files-format-version.ts
  - id: contract-hash-inputs
    summary: |
      Every storage, profile and execution hash takes a new value, once: each now covers only its own section of the contract, and no longer the target or the family, and the rules that compute them do not change again within Prisma 8. Before upgrading, deploy every pending migration, the application's and every extension's, to every database with the release you are on: the upgrade assumes every database is at the newest contract. Then upgrade Prisma in a release of its own: run the colocated script on the project, which rewrites every hash in the emitted contract, `contract.d.ts`, the snapshot directories, each `migration.json` and `ops.json`, each ref file and each `migration.ts`, and renames each contract's `capabilities` to `requiredCapabilities` with keys prefixed by who provides them (`db.` or `conn.`), then `prisma contract emit`, and commit. This release refuses a contract or snapshot that still has `capabilities`. If the emitted contract's storage hash then differs from the one the script wrote, because the contract source holds a `false`, `[]` or `{}` that the earlier release left out of `contract.json`, plan a migration for it in the same release. That release's deploy runs `prisma db sign --no-advance-ref` (signed at the directory name of the migration before that new one, if there is one, such as `prisma db sign --no-advance-ref 20261128T0807_add_post_meta`; with `--force` where the change policy permits only migrations) and then `prisma db migrate` against every database that existed before it, the run at each database guarded so that it signs only a database the earlier release signed; a database created later needs only `prisma db migrate`, once a `prisma contract emit` of `8.0.0-rc.27` or later has brought the snapshot of the emitted contract up to date. A database with at least one of the application's migrations, and none of an extension's, still pending is signed at the directory name of the migration it is at; a database with nothing pending is signed with plain `prisma db sign --no-advance-ref`, never at a directory. Do not run a planned `migration.ts` again after the upgrade: this release can write other checks into its `ops.json`, so its `migrationHash` changes.
    script: ./scripts/contract-hash-inputs/contract-hash-inputs.ts
  - id: migration-ts-proto-key-computed
    summary: |
      A generated `migration.ts` now writes an object key `__proto__` as a computed key, `['__proto__']:`, which JavaScript keeps as a key. A `migration.ts` generated by the previous release wrote `__proto__:`, and running that file loses the key or fails. Rewrite the key in such a file before you run it again.
    detection:
      glob: "**/migration.ts"
      matches:
        - '["'']?__proto__["'']?\s*:'
  - id: prisma-tables-move-to-prisma-schema
    summary: |
      On PostgreSQL, Prisma's own tables move from the schema `prisma_contract` to the schema `prisma`, and the `marker` table is replaced by two tables: `prisma.signatures`, which records which contract each contract space was signed with, and `prisma.config`, which holds the database's change policy and data protection policy. The first command that changes the database (`prisma db init`, `db update`, `db migrate` or `db sign`) renames the schema, moves the rows of `marker` into the two new tables, drops `marker`, and keeps everything Prisma recorded. Run one of them against each database once, with the new release, before the application on the new release reads it. After that, only the new release may change the database: a release candidate's command applies every migration again. The command stops without changing anything when the role that runs it does not own the schema and its tables or may not create in the database, when a schema named `prisma` already exists and holds anything but Prisma's own tables, such as a schema of the project's own named `prisma`, when `prisma_contract` holds anything but the release candidates' tables, when the role may not create tables in an empty `prisma`, when `prisma` holds Prisma's tables while `prisma_contract` exists too, when one of Prisma's tables is in a form this release does not bring up to date, or when another object, such as a view, depends on `marker`.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-postgres"\s*:'
  - id: name-the-prisma-schema
    summary: |
      Anything in the project that names the schema `prisma_contract` in its own SQL or scripts must name `prisma` instead: grants in infrastructure code, scripts that drop or reset the database, monitoring queries, row-level-security setup, and tests that reset the database. Anything that names the `marker` table must name `prisma.signatures`, or `prisma.config` for the policies. A grant on `marker` is dropped with the table. Once the database is brought up to date, a role that runs a command that reads the database's policies (`prisma db migrate`, `db migrate --show`, `db update` and `db sign`) needs `SELECT` on both `prisma.signatures` and `prisma.config`; `prisma db verify` and the application's client need `SELECT` on `prisma.signatures` alone, and `prisma migration status` without access to `prisma.config` reports that it cannot read the policies and still gives its report. Migrations that have been planned are not edited.
    detection:
      glob: "**/*"
      contains:
        - "prisma_contract"
  - id: rename-a-namespace-named-prisma
    summary: |
      On PostgreSQL, the schemas `prisma` and `prisma_contract` are reserved for Prisma's own tables, so a project's contract may no longer declare a namespace with either name. `prisma migration plan`, `prisma db init` and `prisma db update` refuse such a contract with `MIGRATION.PLANNING_FAILED`, and `prisma db migrate` with `MIGRATION.CONTRACT_SPACE_VIOLATION`. A namespace `prisma`, and its schema in every database, need another name before the upgrade. For a namespace `prisma_contract`, the user decides where its tables move, and its schema is never renamed.
    detection:
      glob: "**/{*.prisma,contract.json}"
      matches:
        - 'namespace\s+prisma(_contract)?\s*\{'
        - '"id"\s*:\s*"prisma(_contract)?"'
  - id: marker-table-is-signatures
    summary: |
      On PostgreSQL, Prisma's `marker` table is replaced by `prisma.signatures`, one row per contract space with the columns `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at`, and `prisma.config`, which holds the database's policies. Queries, scripts and project docs that name the marker table, as `prisma.marker` or `prisma_contract.marker`, name `prisma.signatures` instead, or `prisma.config` for the policies.
    detection:
      glob: "**/*"
      matches:
        - 'prisma(?:_contract)?"?\."?marker\b'
        - '[Mm]arker table'
  - id: sqlite-prisma-tables-renamed
    summary: |
      On SQLite, Prisma's own tables `_prisma_marker` and `_prisma_ledger` are replaced by `prisma_signatures` (one row per contract space: `space`, `core_hash`, `profile_hash`, `invariants`, `signed_at`), `prisma_config` (at most one row, the database's policies in `policies`) and `prisma_ledger`. The first `db migrate`, `db update`, `db init` or `db sign` of this release moves the rows and drops the old tables, unless a project added a column to one of them, which stops it first. Queries, scripts and project docs that name `_prisma_marker` or `_prisma_ledger` name the new tables instead. A project's own table with one of the new names needs another name before the upgrade.
    detection:
      glob: "**/*"
      matches:
        - '\b_prisma_(?:marker|ledger)\b'
        - '\b[Pp][Rr][Ii][Ss][Mm][Aa]_(?:[Ss][Ii][Gg][Nn][Aa][Tt][Uu][Rr][Ee][Ss]|[Cc][Oo][Nn][Ff][Ii][Gg]|[Ll][Ee][Dd][Gg][Ee][Rr])\b'
  - id: db-init-db-update-ref-rule
    summary: |
      `prisma db init` and `prisma db update` now advance refs by the rule `prisma db migrate` follows. Without `--advance-ref`, they no longer advance the `db` ref when the CLI detects CI, and say so with `MIGRATION.REF_NOT_ADVANCED_IN_CI`; they still advance nothing with `--db`. Both take the new `--no-advance-ref`, which a pipeline passes to write no ref and silence the notice. A ref they cannot write is now a warning and the command exits 0, which matters to a script that checks their exit code. A pipeline or script that runs `db init` or `db update` from the config in CI and needs `migrations/app/refs/db.json` written passes `--advance-ref db`. Without a ref they also store no snapshot of the contract they applied, so a pipeline that later runs `db update` with statements such as `--rename` passes `--advance-ref <name>` on the earlier run. The detection finds `db init` and `db update` commands that pass `--advance-ref`, and those that pass neither `--db` nor `--no-advance-ref`, including a Dockerfile's exec form, a YAML list and a command split with a backslash between `db` and the command; it reads the flags only up to the end of that command on its line (a `;`, `&`, `|` or an unescaped quote, so a command in a JSON string is read alone, and an exec form such as `["prisma","db","update","--db","$URL"]` matches even with `--db`); check each against the cases below, and look for others in files it does not search.
    detection:
      glob: "**/{*.json,*.sh,*.bash,*.zsh,*.yml,*.yaml,*.toml,*.md,*.mdx,*.ts,*.mts,*.js,*.mjs,*.cjs,Dockerfile*,*.dockerfile,Procfile*,Makefile,justfile}"
      matches:
        - '(?<![\w-])db(?:[ \t]+|[ \t]*\\\n\s*|["'']\s*,\s*["'']|\s*\n\s*-\s+["'']?)(?:init|update)\b(?:(?=(?:[^\n;&|"\\]|\\.)*--advance-ref\b)|(?!(?:[^\n;&|"\\]|\\.)*--(?:db|no-advance-ref)\b))'
  - id: contract-argument-one-parser
    summary: |
      Every command that takes a contract argument now reads it with one parser. A path to a migration directory works wherever its name does, and `migration new --from` takes what `migration plan --from` takes. Some error codes change for scripts that match on them. On `migration new --from`, a hash prefix needs six characters or more, an empty string is `MIGRATION.REF_INVALID_FORMAT`, an unknown name, prefix or path is `MIGRATION.REF_NOT_FOUND` where it was `MIGRATION.HASH_NOT_IN_GRAPH`, a prefix that matches several contracts is `MIGRATION.REF_AMBIGUOUS`, and `@empty` is accepted. `@db` and `@contract` given to `migration ref set`, `migration plan --from` or `--to`, or `migration new --from` are refused first with `MIGRATION.REF_WRONG_GRAMMAR`. `migration plan --from empty` or `--from <first migration>^` now plans from an empty database. A `--from <ref>` whose contract no migration records and whose snapshot is missing is `MIGRATION.HASH_NOT_IN_GRAPH` where it was `MIGRATION.SNAPSHOT_MISSING`.
    detection:
      glob: "**/{*.json,*.sh,*.bash,*.zsh,*.yml,*.yaml,*.toml,*.md,*.mdx,*.ts,*.mts,*.cts,*.js,*.mjs,*.cjs,Dockerfile*,Makefile,justfile}"
      matches:
        - '\bmigration[ \t]+new\b[^\n]*--from\b'
        - '\bmigration[ \t]+(?:ref[ \t]+set|plan)\b[^\n]*@(?:db|contract)\b'
        - 'MIGRATION\.(?:HASH_NOT_IN_GRAPH|SNAPSHOT_MISSING|REF_SET_EMPTY_SENTINEL)\b'
  - id: control-api-ref-resolution-takes-migration-dir
    summary: |
      `resolveContractRef`, `resolveContractRefToSnapshot`, `resolveFromForPlan` and `resolveToForPlan`, from `@prisma/orm-toolchain/cli/control-api`, take one more required field in their options or context, `migrationDirResolution: { cwd, spaceMigrationsDir }`: the folder a path argument is resolved against, and the migrations folder of the space, such as `<project>/migrations/app`. A call without it no longer compiles.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:resolveContractRef|resolveContractRefToSnapshot|resolveFromForPlan|resolveToForPlan)\s*\('
  - id: mongo-proto-field-and-relation-names-refused
    summary: |
      A MongoDB contract now refuses a field, a relation, or a member of a composite type or value object named `__proto__`, an embed relation stored under that name, and, in a Mongo PSL contract, an enum named `__proto__` and a wildcard index path `__proto__`. Choose another name, and move the values that documents hold under the old key.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,tsx}"
      matches:
        - '__proto__'
  - id: mongo-stored-name-change-is-a-rename
    summary: |
      On MongoDB, a model, field or enum member that keeps its name while its `@@map`, `@map` or stored value changes is now renamed, or has its stored value replaced, by `migration plan` and `db update`, with no question. A field of an embedded model has its key renamed in every place the model is stored. The by-hand rename these changes needed before is no longer needed.
  - id: mongo-stored-name-delete-is-unused
    summary: |
      A `--delete` statement that a script passed to allow the drop of a collection, or the removal of a field, key or enum value, whose stored name changed now answers no question, and the run fails with `CLI.CONSENT_UNUSED`.
  - id: mongo-stored-name-empty-collection
    summary: |
      To get an empty collection, or a field with no values, under a new stored name instead of renaming the old one, remove the model or field in one change and add it back in a second.
  - id: mongo-stored-name-swaps-refused
    summary: |
      Swaps, chains and takeovers of collection names and of field stored names are refused with `MIGRATION.PLANNING_FAILED`. Enum members that swap stored values, shift them along a chain, or take the stored value of another member, which were asked about before with advice to use two migrations, are now refused with a route through two plans.
  - id: mongo-shared-collection-rename-refused
    summary: |
      On MongoDB, `--rename` of a model whose collection another root model shares is now refused, where it used to rename the whole collection and take the other models' documents with it.
  - id: mongo-create-collection-postcheck
    summary: |
      On MongoDB, `createCollection` now checks after it runs that the collection exists with the options it sets, so a migration that created a collection and then stopped can be run again. Migrations emitted before keep the old create, with no such check; do not run their `migration.ts` again to change that.
  - id: runtime-signature-check-only-warns
    summary: |
      On its first use of the database, the runtime compares the contract with the database's contract signature. When the signature cannot be read, or its row cannot be decoded, that first call no longer rejects with `CONTRACT.SIGNATURE_READ_FAILED` or `CONTRACT.SIGNATURE_ROW_CORRUPT`. The runtime passes one warning with that code to the `log` option and runs the query. Such a check is not tried again on later calls. When the signature read fails with a connection error, for example because the server does not answer, the call rejects with that error, no warning is logged, and the next call makes the check. Code that caught either code from a query, for example a startup check, no longer sees it there: run `prisma db verify` in the deploy, or read the warnings that `log` receives.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - 'CONTRACT\.(?:MARKER_READ_FAILED|SIGNATURE_READ_FAILED)'
        - 'CONTRACT\.(?:MARKER_ROW_CORRUPT|SIGNATURE_ROW_CORRUPT)'
  - id: default-logger-console
    summary: |
      A client created without `log` (`postgres()`, `postgresServerless()`, `sqlite()`, `supabase()`, the MySQL and MariaDB clients, and `mongo()`) now writes the runtime's warnings to `console.warn` and its errors to `console.error`, which in Node go to standard error, and its info events to `console.info`. Debug events are still dropped. Before, the client dropped every event. An application that needs a silent console passes `log: { info() {}, warn() {}, error() {} }`. `mongo()` now takes `log`, with the same type and default as the SQL clients.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo|extension-supabase)/(?:runtime|serverless)[''"]'
  - id: fragment-on-the-client
    summary: |
      A fragment for any model is made with `db.fragment(fields, body)` instead of `db.orm.fragment(fields, body)`, and inside a transaction with `tx.fragment(...)` instead of `tx.orm.fragment(...)`. `db.orm` now holds only the contract's namespaces (PostgreSQL) or models (SQLite, MySQL, MariaDB), so a namespace or model may be named `fragment`. Code that builds its own ORM client with `orm()` from `@prisma/orm-postgres/orm-client` gets the member from `fragmentMember<Contract>()`. The per-model form `db.orm.public.Post.fragment(body)` is unchanged.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - '\.fragment\(\s*[^\s()]'
        - '(?<![\w$])orm\.fragment\('
  - id: orm-fns-comparison-takes-field-input-type
    summary: |
      In an ORM callback, `fns.eq`, `fns.ne`, `fns.gt`, `fns.gte`, `fns.lt`, `fns.lte`, `fns.in` and `fns.notIn` now type a plain value compared with a model field as that field's input type, such as an enum's member union, as `p.status.eq(...)` and the `where` shorthand object already did. A value that is not of that type, such as `fns.eq(p.status, 'NOT_A_MEMBER')`, no longer compiles. Do not edit such a call: report it to the user with the value or narrowing you would propose, note that the condition would then match different rows than before, and ask.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<![\w$])fns\.(?:eq|ne|gte?|lte?|in|notIn)\('
  - id: update-all-explicit-type-argument
    summary: |
      `updateAll` and `updateAndCount` on an ORM collection now have two type parameters, because they also take a callback. A call that passes one explicit type argument, such as `drafts.updateAll<typeof drafts>({ ... })`, no longer compiles (TS2558). Remove the type argument: TypeScript infers both. Calls without a type argument do not change.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.(?:updateAll|updateAndCount)\s*<'
  - id: sql-builder-shared-join-column-name-needs-table
    summary: |
      In the SQL builder, a column name that two or more joined tables have is now reached only through its table, such as `f.users.id`, however many tables the query joins. Before, with three or more joined tables, a name that the first two shared but a later one also had, such as `id`, became a top-level field again. In 8.0.0-rc.25, reading that field in a callback, such as `f.id`, type-checked, ran without an error and silently returned the column of the last joined table that has the name; in earlier releases the database refused it as ambiguous. Passing the name as a string, as in `select('id')`, `orderBy('id')`, `groupBy('id')` or `distinctOn('id')`, was refused by the database as ambiguous in every release. Both forms are now a type error, and the string forms throw `ORM.COLUMN_AMBIGUOUS` when `select` (or `orderBy`, `groupBy` or `distinctOn`) is called. Decide which table's column the code means, which may not be the last joined table that has the name, and name that table. Results that the callback form produced in 8.0.0-rc.25 may hold the wrong table's values; so may either form inside a lateral subquery.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\.(?:innerJoin|outerLeftJoin|outerRightJoin|outerFullJoin|lateralJoin|outerLateralJoin)\('
  - id: sql-builder-list-column-in-a-one-value-position
    summary: In the PostgreSQL SQL builder a list column is typed as a list, so an ordered comparison of it, it on the left of `in` / `notIn`, or a raw expression declared as one value in its place no longer compiles.
  - id: postgres-char-bit-list-values-check
    summary: |
      On PostgreSQL, 8.0.0-rc.25 cut each element of a `char(n)[]` value it wrote to its first character, because its parameter cast named the type without its length. For the same reason, a write of a `bit(n)[]` value failed with an error and stored nothing. This release casts to `bpchar` and `varbit`, which keep the length. `char(n)[]` values written with 8.0.0-rc.25 stay cut. Find each `char(n)[]` column, report it to the user, and give them a query to find the rows written with values cut to one character.
  - id: prepared-declaration-param-spec-can-be-a-list
    summary: |
      `ParamSpec`, the type of each parameter in a prepared declaration (`@prisma/orm-family-sql/runtime`, and the `family-runtime` entry of each SQL database package, such as `@prisma/orm-postgres/family-runtime`), gains `many?: { elementNullable: boolean }`, for a parameter that holds a list. Code that is generic over a declaration, such as a function that wraps `prepare`, `prepareQuery` or `delegatingRuntime`, implements `PrepareMember` or `DelegatingRuntime`, or maps each parameter of a declaration to a value type, may no longer type-check where it treats every parameter as one value. Treat a spec with `many` as a list of its codec's values, or pass the declaration type on unchanged. The `ParamSpec` of `@prisma/orm-framework/operations`, for operation signatures, is a different type and does not change: leave code that uses only that one as it is.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\b(?:PrepareMember|prepareQuery|DelegatingRuntime|delegatingRuntime|ParamSpec)\b'
  - id: app-middleware-handles-later-activities
    summary: |
      A middleware's hooks can now receive an activity, an ended result or a value of a kind a later 8.x release adds. `Activity` and `ActivityEndedResult` gain a member whose `kind` is a `FutureCase`, and `ActivityContext.mode` and `.scope`, `TransactionEnded.outcome`, `StatementEnded.outcome` and `.source`, `ClientActivityEnded.outcome` and `.source` and `ActivityFinalizedResult.outcome` accept any string beside their named values. Where a middleware checks every kind or value, with a `switch` or a `never` assignment, give it a branch for the rest, and act there as for a value it does not know: for example, cache nothing or pass the activity on. A middleware that narrows away `'statement'` and `'transaction'` and then reads a client activity's `contentHash` must instead check that the kind is a client kind, whose name always contains a hyphen (such as `orm-call`). `FutureCase` (a type every entry of your database package and of the extensions exports, such as `@prisma/orm-postgres/runtime`) only stands for a later kind in the type, and no code can write it; at run time a later kind arrives under its own name, so check for the kinds the middleware knows. Likewise `StatementActivity.returns` accepts any string beside `'rows'` and `'stats'`, and `StatementEnded` gains a member whose `returns` is a `FutureCase`: read `rowCount` after `returns === 'rows'` and `stats` after `returns === 'stats'`, not in an `else` branch.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:activity(?:Started|Ended|Finalized)|onQuery|onExecute|onActivity|onRow|beforeEncode)\s*[(:]'
  - id: app-switches-over-later-values
    summary: |
      Sets of values that a later 8.x release may grow now say so in their types. Each is written `NonExhaustive<…>`. `NonExhaustive` and `FutureCase` are types every entry of your database package and of the extensions exports, so import them as types from the entry you import the union from, such as `import type { ColumnDefault, FutureCase } from '@prisma/orm-postgres/contract-builder'`. A union of strings gains `(string & {})`; a union of objects gains a member whose `kind` (or, for a migration statement, `entity`; for the other unions below, the property named) is a `FutureCase`, a value no release has and no code can write, which stands for one a later release adds. The sets:

      - a column default (`ColumnDefault`, kinds `'literal'` and `'function'`) and a field's type (`ContractFieldType`, kinds `'scalar'`, `'valueObject'` and `'union'`);
      - the database policies a ref declares (`ChangeStrategy`, `DataLossLevel`, `AccessWideningLevel`);
      - a migration statement (`ResolvedMigrationStatement` and `MigrationStatementJson`, told apart by `kind` and `entity`) and a migration subject (`MigrationSubject` and `MigrationSubjectJson`);
      - the PSL parser's symbols, scope resolutions, token kinds, syntax kinds and diagnostic codes (`PslSymbol`, `ScopeResolution`, `TokenKind`, `SyntaxKind`, `PslDiagnosticCode`);
      - the `mode` of the result of the control API's `dbInit()` and `dbUpdate()`;
      - more of what the control API hands back: the `outcome` of a `spanEnd` progress event an `onProgress` callback receives, the `kind` of each entry of a result's `perSpace`, the `kind` of a migration plan's `migrationsToTarget`, what a plan question's `namespaceAnswer()` returns, the `reason` of the `unreachable` position `classifyInstalledSpaceRow()` returns, and the `verb` an `answerQuestions` callback receives for each subject answered without asking;
      - the `appliedStatements` of a `dbUpdate()` or migration plan result: a consent statement's `statement.kind` accepts any string beside `'delete'` and `'allow'`, and `AppliedStatementReport` gains a member whose `verb` is a `FutureCase` and which has no `statement`;
      - what the control API's `dbSign()` returns for each space (`DbSignSpaceOutcome`): its `status` gains a member whose `status` is a `FutureCase`, and a signature conflict gains a member whose `reason` is a `FutureCase` and which has no `expected` or `found`;
      - the `setting` of each policy difference a result's `databasePoliciesUpdated` lists (`DatabasePolicyDifference`), whose new member's `declared` and `inForce` are a string or a list of strings;
      - the `by` of a migration runner failure's `failedTypeChange` (`FailedTypeChange`), and the `provenance` of what `contractAt()` returns (`ContractAtResult`);
      - the `format` of a contract source (`ContractSourceProvider`, as `loadConfig()`, `loadConfigForFile()` and `loadConfigForSections()` return it in `contract.source`), which gains a member whose `format` is a `FutureCase`;
      - the `setting` and `subject` of the MongoDB contract builder's refusals (`BuildRefusal`, in a `BuildFailure`);
      - what the SQL contract DSL hands back: the state `RelationBuilder.build()` returns (its `kind`, and the `kind` and `source` of its `toModel` and `through`) and the `source` of a `TargetFieldRef` from `constraints.ref()`.

      What to do:

      - Where code checks every value, with a `switch` or a `const unreachable: never = value` assignment, add a `default` branch that acts as for a value the code does not know: report it, skip it, or throw.
      - To keep the compiler's check that every kind you know is handled, assign the value in the `default` branch to `FutureCase` in place of `never`: `const later: FutureCase = columnDefault.kind`. A kind the code forgets is still a compile error, and only a kind a later release adds reaches the branch.
      - Where code reads a member's own property in an `else` branch, such as `columnDefault.expression` after ruling out `'literal'`, check for the kind it means instead: `columnDefault.kind === 'function'`.
      - For `AppliedStatementReport`, read `statement` only after narrowing on a `verb` you handle.
      - For `DbSignSpaceOutcome`, `status === 'conflict'` no longer narrows to the conflict over the signature's hashes: read `expected` and `found` after `reason === 'storageHash'`.
      - For `ContractSourceProvider`'s `format`, branch on `'psl'` and `'typescript'` by name, and treat any other format as one the code does not read, never as TypeScript.
      - For the `mode` of a `dbInit()` or `dbUpdate()` result, use the `mode` the call was given.
      - A table keyed by one of these sets, such as a `Record` from each value to a message, accepts any key once the set is open, so a lookup with a value a later release adds returns `undefined` although its type says otherwise: check that the key is present, for example with `Object.hasOwn(table, key)`, before using what it returns.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:ColumnDefault|ContractFieldType|ChangeStrategy|DataLossLevel|AccessWideningLevel|ResolvedMigrationStatement|ResolvedRenameStatement|MigrationStatementJson|MigrationSubject|MigrationSubjectJson|PslSymbol|ScopeResolution|TokenKind|SyntaxKind|PslDiagnosticCode)\b'
        - '\b(?:dbInit|dbUpdate)\s*\('
        - '\.build\(\)\.(?:kind|toModel|through)\b'
        - '\b(?:onProgress|perSpace|migrationsToTarget|namespaceAnswer|classifyInstalledSpaceRow|appliedStatements|AppliedStatementReport|answerQuestions|AnsweredWithoutAsking|BuildRefusal|BuildFailure|TargetFieldRef)\b'
        - '\b(?:dbSign|DbSignSpaceOutcome|databasePoliciesUpdated|DatabasePolicyDifference|failedTypeChange|FailedTypeChange|contractAt|ContractAtResult|ContractSourceProvider|loadConfig|loadConfigForFile|loadConfigForSections)\b'
  - id: app-geometry-may-gain-types
    summary: |
      A PostGIS geometry (`Geometry`, also published as `GeometryValue`) may be of a type a later 8.x release adds, such as a geometry collection, which has no `coordinates`. The union gains a member whose `type` is a `FutureCase` and which carries only `type` and `srid`, so code that reads `coordinates` before checking `type` no longer compiles: check `type` first, for example `if (geometry.type === 'Point') use(geometry.coordinates)`. A `switch` over `type` that handles every type needs a `default` branch; to keep the compiler's check that every type you know is handled, assign the value there to `FutureCase` in place of `never`, as in `const later: FutureCase = geometry.type`. `FutureCase` is a type every entry of `@prisma/orm-extension-postgis` exports, so import it from the entry you import `Geometry` from, such as `import type { FutureCase, Geometry } from '@prisma/orm-extension-postgis/geojson'`. It only stands for a later type in the type, and no code can write it; at run time a later type arrives under its own name.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\b(?:Geometry|GeometryValue)\b'
        - '\.coordinates\b'
---

# 8.0.0-rc.25 → 8.0.0-rc.26 — User upgrade instructions

This release changes every hash Prisma stores, moves Prisma's own tables, and renames the contract marker to the contract signature. Read the whole order below before you start: some of it must happen with the release you are on now, and some of it in the deploy.

## Order of the steps

Do the steps in this order, and skip a step that does not apply to the project:

1. Before you upgrade, write down every database the project uses, as `contract-hash-inputs` says in its step 1 under "Which databases this means". Then, with the release you are on now, deploy every pending migration, the application's and every extension's, to each of them (`contract-hash-inputs`, its step 1). On PostgreSQL, check that every database runs PostgreSQL 15 or later (`postgres-signing-refuses-servers-older-than-15`). Tell the user that every service, deploy script and pipeline that runs a `prisma` command against a database must move to this release at the same time (`prisma-tables-move-to-prisma-schema` on PostgreSQL, `sqlite-prisma-tables-renamed` on SQLite). If the contract declares a namespace `prisma`, settle its new name with the user before anything else, and rename the schema in every database with the release you are on now (`rename-a-namespace-named-prisma`, its steps 2 to 4). If it declares a namespace `prisma_contract`, stop and tell the user, as that section says; never rename that schema. On SQLite, rename the table in every database, also with the release you are on now, when a model maps to one named `prisma_signatures`, `prisma_config` or `prisma_ledger` (`sqlite-prisma-tables-renamed`, its steps 2 to 4 under "Renaming a project's own table of one of Prisma's names"). Check every database for what would stop the move of Prisma's own tables in the deploy, with the read-only queries `prisma-tables-move-to-prisma-schema` gives under "Check each database before the deploy", and fix what they find. If an extension the project uses has no release for `8.0.0-rc.26`, such as `@prisma/orm-extension-paradedb`, stop and tell the user: the project cannot upgrade until the extension publishes one. On MongoDB, if a relation or a member of a composite type or value object is named `__proto__`, rename it and move its values with the release you are on (`mongo-proto-field-and-relation-names-refused`), so the upgrade carries no change of its own to what is stored.
2. Upgrade Prisma in a release of the application that carries no new migration of its own. Move `prisma`, the package that provides the `prisma` command, to the version whose `@prisma/orm-toolchain` dependency is exactly the ORM version this step installs, and write that version exactly, as [Choosing the `prisma` version](../../../../references/upgrade-app.md#choosing-the-prisma-version) describes. Read its dependencies, not its own number: `prisma` `8.0.0-rc.37` depends on `@prisma/orm-toolchain` `8.0.0-rc.26`, so it runs with `8.0.0-rc.26` and not with `8.0.0-rc.27`. `prisma` `8.0.0-rc.36` runs the toolchain of `8.0.0-rc.25`, but loads this release's database package through the project's config. The old toolchain passes this release's contract reader a contract with no format version it recognises, and reports the reader's `CONTRACT.FORMAT_VERSION_MISSING` error under its own code. So once the guide's scripts have upgraded the project, its commands fail with `CONTRACT.VALIDATION_FAILED` and "The contract file has no format version". If a `prisma` command fails that way, the `prisma` the project runs is still an earlier one: choose its version again as above and install. Before you run the install, fix `package.json`: list the platform packages beside the database package (`list-the-platform-packages`), and change the config to import `prisma/config` and remove the `@prisma/cli-engine` line where its section says so (`config-imports-prisma-config`). Put each other required peer dependency, such as `temporal-polyfill`, `pg` and `@types/pg`, where `list-the-platform-packages` says. Then move every `@prisma/orm-*` package, and each extension released with the ORM, to `8.0.0-rc.26` and install. This is the only step that upgrades the extensions. If `8.0.0-rc.27` or later is published, take this step together with the steps up to it, as [Steps taken together](../../../../references/upgrade-app.md#steps-taken-together) describes, and install that release here instead, with the `prisma` version that fits it: its `prisma contract emit` brings the application's snapshot of the emitted contract up to date, which `8.0.0-rc.26`'s does not (`contract-hash-inputs`, under "A database created during or after the deploy").
3. Run the three scripts that rewrite import paths and names, in this order, and make the changes by hand that each one lists: `facade-paths-an-application-uses`, then `platform-paths-an-extension-uses`, then `contract-signature-names` (`contract-signature-flag` and the entries after it). Each later script reads what the earlier one wrote. Then change any value imported from a database package's `contract-types` (`contract-types-exports-types-only`). A type check at this step finds the imports to fix (`TS2307`, `TS2305`, `TS1361`, `TS1362`). Until step 5 emits the contract, `contract.d.ts` still has the old shape, so code that uses the client can report errors that do not name the contract. Besides errors that name the contract's `capabilities` or `requiredCapabilities`, expect, for example, `TS2349` "This expression is not callable" on a method that a capability enables, such as `.returning()`, `TS2339` "Property 'title' does not exist on type '{}'" on the row such a query returns, `TS2769` "No overload matches this call" on `.distinctOn()`, and `TS2345` on a `transaction` callback, whose message says the contract declares no dependency on `conn.interactiveTransactions`. Do not fix these by hand. Type-check again after step 5's `prisma contract emit`, and fix only what is left then. Some of that is for step 6, such as `TS2339` for `fragment` on the ORM client (`fragment-on-the-client`).
4. Change the code that reads a contract's capabilities (`code-reads-required-capabilities`, `required-capabilities-as-list`, `postgres-hand-built-contract-lists-capabilities`, `postgres-capability-flags-removed`, `postgres-capability-exports-moved`). On PostgreSQL, write the list of capabilities the contract requires where the contract is written (`postgres-contract-lists-required-capabilities`, `postgres-config-without-define-config-passes-capabilities`, `postgres-transaction-needs-interactive-transactions`). Do not run `prisma contract emit` yet.
5. Bring the stored files up to date: run the `stored-files-format-version` script, then the `contract-hash-inputs` script, then run `prisma contract emit` once, as `contract-hash-inputs` says in its steps 2 and 4 (step 2 of this order already upgraded the extensions, which is its step 3). That one emit also covers `stored-contract-needs-the-upgrade-script`, `stored-required-capabilities-as-list` and `postgres-emitted-contract-is-emitted-again`. Run each of the two scripts once per Prisma project folder, giving it the folder, as `contract-hash-inputs` says in its step 2. Commit the result. If the emitted contract's storage hash differs from the one the script printed, plan the one migration `contract-hash-inputs` describes in its step 4. From here on, do not run a planned `migration.ts` again (`contract-hash-inputs`, under "Do not run a planned `migration.ts` again").
6. Change the rest of the application code: `fragment()` on the client (`fragment-on-the-client`), `fns` comparisons (`orm-fns-comparison-takes-field-input-type`), `updateAll` and `updateAndCount` with a type argument (`update-all-explicit-type-argument`), SQL builder joins (`sql-builder-shared-join-column-name-needs-table`), list columns in the PostgreSQL SQL builder (`sql-builder-list-column-in-a-one-value-position`), code generic over a prepared declaration (`prepared-declaration-param-spec-can-be-a-list`), tests that count the SQL statements a call sends (see the paragraph below), a check of `char(n)[]` values written with 8.0.0-rc.25 (`postgres-char-bit-list-values-check`), sets of values that may grow (`app-middleware-handles-later-activities`, `app-switches-over-later-values`, `app-geometry-may-gain-types`), the console logger (`default-logger-console`), and code that caught the signature read errors (`runtime-signature-check-only-warns`). On MongoDB, read what the planner now does with a changed stored name before you plan any migration (`mongo-stored-name-change-is-a-rename` and the entries after it). Then type-check and test the application.

   On PostgreSQL and SQLite, `deleteAll()` and `updateAll()` with more than one `.where()` call send one statement again, a `DELETE … RETURNING` or an `UPDATE … RETURNING`, as `8.0.0-rc.23` did. `8.0.0-rc.24` and `8.0.0-rc.25` sent a `SELECT` of the matching rows first and then the write, so a call could return a row that another connection had changed or deleted in between. A test that counts the statements such a call sends now sees one fewer for each such call: lower its expected count by one. On MySQL the statements do not change.

   On PostgreSQL, when the driver takes a connection from its pool that was last used a second or more ago, it first checks that the connection still answers, and replaces it if it does not, for example because the server closed it ([prisma/orm#31229](https://github.com/prisma/orm/pull/31229)). Nothing needs to change. An application that checks for dead pooled connections itself, such as with a `SELECT 1` before each use, may remove that check for the queries Prisma runs; tell the user rather than removing it unasked. Keep it where the application calls `pool.query()` or `pool.connect()` directly on the pool it gave Prisma: the driver does not check those connections. A Prisma client built on a single `pg.Client`, or on the serverless entry, sends no such check: it has one connection and nothing to swap to.
7. Change the project's own text that names Prisma's tables or the old commands: SQL, scripts, grants, tests and docs that name `prisma_contract`, the `marker` table, `_prisma_marker` or `_prisma_ledger` (`name-the-prisma-schema`, `marker-table-is-signatures`, `sqlite-prisma-tables-renamed`), CI commands that run `db init` or `db update` (`db-init-db-update-ref-rule`), and scripts that pass a contract argument or match on its error codes, or resolve one through the control API (`contract-argument-one-parser`, `control-api-ref-resolution-takes-migration-dir`). Do not edit planned migrations by hand. The scripts of steps 3 and 5 change `migration.ts` files, which is expected (`facade-paths-an-application-uses`, `contract-hash-inputs`).
8. Where the project has a staging database set up like production, with the same roles, deploy the upgrade there first, as below. That run moves the staging database's tables for good: from then on, every tool that changes the staging database must be on this release or a later one, as `prisma-tables-move-to-prisma-schema` says for every database. Then deploy. Against every database that existed before the deploy, run `prisma db sign --no-advance-ref` and then `prisma db migrate`, as `contract-hash-inputs` says in its step 5, which gives a form of the first command that signs only a database that still needs it, and, for a deploy that does not sign, the order to follow when CI deploys on every merge. The same step lists two CI changes the upgrade's pull request may need: an exception for a check that runs `migration.ts` files, and making read-only checks against shared databases non-blocking during the switch. That first command also moves Prisma's own tables (`prisma-tables-move-to-prisma-schema`, `sqlite-prisma-tables-renamed`); if it stops, its section says why and what to do. On PostgreSQL, right after it and before the application on the new release runs, grant a role other than the one that ran the command `SELECT` on `prisma.signatures`, and on `prisma.config` where the role runs Prisma's commands (`name-the-prisma-schema`).

## The application lists the platform packages

### `list-the-platform-packages`

The database package, such as `@prisma/orm-postgres`, no longer brings `@prisma/orm-framework`, its family, its target and `@prisma/orm-toolchain` along as its own dependencies. It names them as peer dependencies, and so does every extension. A package manager never gives a package its own copy of a peer dependency: it uses the copy the application lists. So the application now lists them, and holds one copy of each. A monorepo whose applications are on different Prisma versions can still get two copies under npm workspaces and Bun's hoisted linker; keep such applications on one version, or use pnpm, Yarn or Bun's isolated linker. Yarn installs no peer dependencies at all, so an application under Yarn that does not list them cannot load the database package. npm and pnpm install a missing peer by themselves, which hides the gap until the project moves to another package manager.

For each `package.json` that lists a database package, add every `@prisma/orm-*` package that the database package and each installed `@prisma/orm-*` extension name as peer dependencies. Put them in the same field as the database package (usually `dependencies`), each naming the same version as the database package, written the same way as the database package's line (an exact version, or a caret if that line has one), so an update moves them together. Leave entries the file already has.

These are the packages each database package names:

| The database package | Add |
| --- | --- |
| `@prisma/orm-postgres` | `@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-postgres`, `@prisma/orm-toolchain` |
| `@prisma/orm-sqlite` | `@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-sqlite`, `@prisma/orm-toolchain` |
| `@prisma/orm-mysql` | `@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-mysql`, `@prisma/orm-toolchain` |
| `@prisma/orm-mariadb` | `@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-mariadb`, `@prisma/orm-target-mysql`, `@prisma/orm-mysql`, `@prisma/orm-toolchain` |
| `@prisma/orm-mongo` | `@prisma/orm-framework`, `@prisma/orm-family-mongo`, `@prisma/orm-target-mongo`, `@prisma/orm-toolchain` |

The extensions name a subset of the PostgreSQL list, except `@prisma/orm-extension-supabase`, which also names `@prisma/orm-postgres`. For a PostgreSQL application on version `8.0.0-rc.26` with pgvector, `package.json` reads:

```json
"dependencies": {
  "@prisma/orm-postgres": "8.0.0-rc.26",
  "@prisma/orm-framework": "8.0.0-rc.26",
  "@prisma/orm-family-sql": "8.0.0-rc.26",
  "@prisma/orm-target-postgres": "8.0.0-rc.26",
  "@prisma/orm-toolchain": "8.0.0-rc.26",
  "@prisma/orm-extension-pgvector": "8.0.0-rc.26"
}
```

Besides the `@prisma/orm-*` packages, check the other required peer dependencies the database package and those packages name, the ones `peerDependenciesMeta` does not mark optional: `temporal-polyfill` for every database package, `pg` and `@types/pg` for `@prisma/orm-postgres`, and `mongodb` for `@prisma/orm-mongo`. A package manager that installs no peer dependencies, such as Yarn, leaves out any the application does not list, and the application then cannot load. Add each one the application does not list yet, at the range its manifest gives, in the same field as the database package, usually `dependencies`. `@types/pg` is only needed to compile, so `devDependencies` will do for it. An entry already under `devDependencies` satisfies a peer while you develop, but an install that leaves out development dependencies, such as `npm ci --omit=dev` in a deploy, leaves it out too, and the application then cannot load; move such an entry for `temporal-polyfill`, `pg` or `mongodb` to `dependencies`.

`@prisma/orm-toolchain` also names `@prisma/cli-engine`, the engine of the `prisma` command, as a peer. It is the exception:

- Do not add it. The `prisma` package depends on it at the exact version it runs, and the toolchain uses that copy, or a copy at its own version that the package manager installs for it.
- Add it, at the version `@prisma/orm-toolchain` names, only if the project's own code imports `@prisma/cli-engine`, or in a Yarn project whose `.yarnrc.yml` sets `nmHoistingLimits: dependencies`.
- Under Yarn, install reports the engine as a peer the project does not provide. That is expected.

To read the names from the installed packages instead of the table, run this from the project folder after the install, naming the database package and each `@prisma/orm-*` extension the project lists. It prints every package they need as a required peer: the `@prisma/orm-*` ones followed through the peers of those, and the others with the range their manifest gives. It leaves out the names the command was given and `@prisma/cli-engine`, and exits with an error when it cannot find one of them:

```sh
node -e 'const given=process.argv.slice(1);const read=(n)=>{try{return require(require.resolve(n+"/package.json",{paths:[process.cwd()]}))}catch{return undefined}};for(const n of given)if(!read(n)){console.error("cannot find "+n+" from this folder; install it first, or under Yarn Plug\x27n\x27Play run this with yarn node -e");process.exit(1)}const seen=new Set(given);const todo=[...given];const found=[];while(todo.length){const m=read(todo.shift())??{};const meta=m.peerDependenciesMeta??{};for(const [p,r] of Object.entries(m.peerDependencies??{})){if(seen.has(p)||meta[p]?.optional||p==="@prisma/cli-engine")continue;seen.add(p);if(p.startsWith("@prisma/orm-")){found.push(p);todo.push(p)}else found.push(p+"@"+r)}}console.log(found.join(" "))' @prisma/orm-postgres @prisma/orm-extension-pgvector
```

Under Yarn Plug'n'Play, run it as `yarn node -e '…'` with the same arguments, so it finds the installed packages. Under a package manager that installs no peer dependencies, a package the project does not list yet is not on disk, so its own peers are not read: add the names it printed, install, and run it again until it prints no name the project does not list.

This change alone changes no application code and no generated file. The application lists the platform packages because it may import them: the `facade-paths-an-application-uses` script below sends some imports, those of paths the database package no longer publishes, to `@prisma/orm-framework`, `@prisma/orm-family-sql` and the other platform packages.

## The config imports `prisma/config`, and the application does not list the engine

### `config-imports-prisma-config`

`prisma orm init` used to write `import { definePrismaConfig } from '@prisma/cli-engine';` into `prisma.config.ts` and add `@prisma/cli-engine` to `devDependencies`. The `prisma` command runs on one exact version of that engine and depends on it at that version. The `prisma` package also exports `definePrismaConfig` from `prisma/config`, re-exported from that same engine. Importing it from there means the config is made by the engine the command runs. A line of the application's own for the engine stays where it was written while each release of `prisma` and the ORM toolchain names a new exact engine version. Once they move on, npm refuses to install the project (`ERESOLVE`), and pnpm installs it with the toolchain running on the old engine. So `init` now writes the `prisma/config` import and lists no engine.

Do this in each project whose `package.json` lists the `prisma` package, the one that provides the `prisma` command. `prisma` exports `prisma/config` from `8.0.0-rc.9` on; update `prisma` first if the project has an earlier version.

1. In each `prisma.config.*` file of that project that imports `definePrismaConfig` from `@prisma/cli-engine`, change that module name to `prisma/config`. If the file imports anything else from `@prisma/cli-engine`, leave the file as it is.
2. Decide about the `@prisma/cli-engine` line in that `package.json`. Do this step also in a project whose config already imports `prisma/config` but whose `package.json` still lists the engine.
   - Keep the line if the project's own source files, outside `node_modules`, import from `@prisma/cli-engine` or one of its subpaths, such as `import type { CliStructuredError } from '@prisma/cli-engine/protocol'`.
   - Keep the line in a Yarn project whose `.yarnrc.yml` sets `nmHoistingLimits: dependencies`. Yarn then keeps the engine inside `node_modules/prisma`, where the toolchain cannot find it.
   - Otherwise remove the line from `devDependencies` (or `dependencies`), then install.

   A line you keep names the exact version `@prisma/orm-toolchain` gives for `@prisma/cli-engine` in its `peerDependencies`. Any other version makes npm refuse to install (`ERESOLVE`). If you change the version, install afterwards.

```ts
// prisma.config.ts, before
import { definePrismaConfig } from '@prisma/cli-engine';
// after
import { definePrismaConfig } from 'prisma/config';
```

```diff
 // package.json, when no source file imports the engine and Yarn does not limit hoisting
   "devDependencies": {
-    "@prisma/cli-engine": "^0.10.4",
     "prisma": "<the version step 2 of the order chose>"
   }
```

Nothing else in the config changes, and `prisma contract emit` produces the same files.

Under Yarn, install now reports that the project does not provide `@prisma/cli-engine` to `@prisma/orm-toolchain`. That is expected: the toolchain uses the copy `prisma` brings. Under Yarn Plug'n'Play no `prisma.config.ts` loads today, with either import, so this step changes nothing there.

## The database packages publish only what an application uses

### `facade-paths-an-application-uses`

#### What changed

From release 8.0 every path a Generally Available Prisma package publishes is kept until 9.0 (see [the versioning policy](https://github.com/prisma/orm/blob/v8.0.0-rc.26/docs/oss/versioning.md) for each package's level). So each database package (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-mongo`) now publishes only what applications and generated files import, where it used to forward the platform packages whole. The platform packages are the packages a database package is built from, and each removed path is still published by one of them, under its own name:

- `@prisma/orm-framework`: the contract types, the components and the general helpers.
- `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB: the database family's contract, query and migration code.
- `@prisma/orm-target-<database>`, such as `@prisma/orm-target-postgres`: the target, adapter and driver of one database.
- `@prisma/orm-toolchain`: the command-line tooling, such as the migration tools.

This guide's script rewrites each import of a removed path. Files Prisma generated, such as `contract.d.ts`, import nothing that was removed. A `migration.ts` can, when code in it, such as a data transform, imports a removed path like `@prisma/orm-postgres/adapter/runtime`. The script rewrites that import too, so that the file still compiles. That is expected and harmless: the migration's hash covers its `migration.json` and `ops.json`, not its `migration.ts`, and `ops.json` does not change. Commit the change, and do not run that `migration.ts` again (`contract-hash-inputs`, under "Do not run a planned `migration.ts` again"). The extension guide has a script of the same file name, which sends every import to a platform package; this one sends a few to the database package's own modules. The folder each sits in, `upgrading/app/` or `upgrading/extension/`, tells them apart.

#### Where the guide and its script are

This guide is part of the `prisma-8` skill. Read it, and run its scripts, from the skill of the newest published release, which [Step 0 of the upgrade reference](../../../../references/upgrade-app.md#step-0--read-the-newest-releases-skill) unpacks in a folder outside the project. The commands in this guide name the copy that `prisma skills sync` writes into the project, `.agents/skills/prisma-8/` (or `.claude/skills/prisma-8/`, `.cursor/skills/prisma-8/` or `.windsurf/skills/prisma-8/`); put the newest release's folder in its place. The script sits beside this guide in that copy, for example:

```text
.agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

Run it from that copy, not from the one under `node_modules/@prisma/orm-<database>/skills/`: Node does not strip types from a file under `node_modules`, so it refuses to run the script there. You need Node.js 24 or later, which Prisma 8 already requires; it runs the TypeScript file directly. It may print an `ExperimentalWarning` about type stripping, which is harmless.

The script works on the folder you give it, or on the working directory, and every folder below it except `node_modules`, `dist`, `build`, folders whose name starts with a dot, and, in a git repository, the files and folders git ignores (through `.gitignore`, `.git/info/exclude` or the user's global ignore file). A file git tracks inside an ignored folder is still read, and so is the folder you give it, even if git ignores it. The two scripts that rewrite stored files, `stored-files-format-version` and `contract-hash-inputs`, also read a migrations folder that git ignores, and every file in it: nothing else writes those files again, and this release refuses a snapshot they have not upgraded. They recognise a migrations folder by what it holds, a contract snapshot store, a migration package or a ref file, directly or in a space folder. A copy of one inside a folder git ignores, such as `wip/`, is still skipped. The ignore rules of a nested repository or a submodule are not applied, so the scripts walk the folders it ignores. In a monorepo, a run at the repository root covers every package in it, and so does a run in each package that imports Prisma. The two scripts that read code with TypeScript, `platform-paths-an-extension-uses` and `contract-signature-names`, load the `typescript` package that code in the folder you give them would import, so where packages use different TypeScript versions, run those two once in each package. The two scripts that rewrite stored files, `stored-files-format-version` and `contract-hash-inputs`, are different: run each of them once per Prisma project folder, as `contract-hash-inputs` says in its step 2.

#### Run the script

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script from the folder that holds the skills copy, usually the project root, and give it the folder to work on; `.` is the working directory, which is also the default. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts .
```

With another copy, replace `.agents` with `.claude`, `.cursor` or `.windsurf`. The script prints each file it changed. For example:

```ts
// before
import { blindCast } from '@prisma/orm-postgres/utils/casts';
import { param } from '@prisma/orm-postgres/relational-core/expression';
import postgresPack from '@prisma/orm-postgres/target/pack';

// after the script
import { blindCast } from '@prisma/orm-framework/utils/casts';
import { param } from '@prisma/orm-postgres/runtime';
import postgresPack from '@prisma/orm-postgres/target';
```

#### Change by hand what the script cannot

##### A mock of a path the script sent to the database package

The script sends three kinds of `import` to the database package's own module:

- one that takes only the default of `target/pack` or `family/pack` (PostgreSQL and MongoDB);
- one that takes only `param` from `relational-core/expression` (PostgreSQL, SQLite, MySQL and MariaDB);
- one that takes only `isStructuredError` from `utils/structured-error`.

A `vi.mock(…)` or `require.resolve(…)` of the same path is not an `import`, so the script sends it to the platform package. `vi.mock` replaces the module its path names, and the code now imports a different module, the database package's, which only re-exports the mocked one; whether the test then sees the mock depends on how the test runner treats that re-export. Change the mock by hand to name the same path as its import, so the mock and the import name one module:

```ts
// after the script
import postgresPack from '@prisma/orm-postgres/target';
vi.mock('@prisma/orm-target-postgres/target/pack');

// after your change
import postgresPack from '@prisma/orm-postgres/target';
vi.mock('@prisma/orm-postgres/target');
```

This command lists each mock or resolve call of those four platform paths. Change the ones whose `import` in the same code now names the database package:

```sh
grep -rnE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  "(mock|doMock|resolve)\\(['\"\`]@prisma/orm-(target-(postgres|mongo)/target/pack|family-(sql|mongo)/family/pack|family-sql/relational-core/expression|framework/utils/structured-error)['\"\`]" *
```

##### Recommended: replace three kinds of platform import

Three kinds of import now name a Prisma platform module an application does not need: two helpers that become plain code, and a control stack that becomes `create<Database>ControlClient`. The code builds and runs as it is; replacing them removes a dependency on a Prisma platform helper.

A helper from `@prisma/orm-framework/utils/*`. Replace `blindCast` on an ORM input with the plain value: an ORM input takes the same type a query returns for that field, such as a string for a `Uuid` id. Replace `ifDefined` with a spread, and `SimplifyDeep` with the type itself. Nothing changes at run time. A `blindCast` that is not on an ORM input stays, and keeps importing from `@prisma/orm-framework/utils/casts`.

```ts
// before
orm.User.where({ id: blindCast<UserId, 'the CLI passes a string'>(userId) });
mongo({ contract, url, ...ifDefined('dbName', options.dbName) });
type PostsResponse = SimplifyDeep<Awaited<ReturnType<typeof getPosts>>>;

// after
orm.User.where({ id: userId });
mongo({ contract, url, ...(options.dbName === undefined ? {} : { dbName: options.dbName }) });
type PostsResponse = Awaited<ReturnType<typeof getPosts>>;
```

An enum helper from `@prisma/orm-framework/contract/enum-accessor`. Use the enum accessor: `db.enums` on the client, with the namespace on PostgreSQL, such as `db.enums.public.Priority`, or the `enums` of the static context, such as `mongoStatic({ contract }).enums`.

```ts
// before
type Priority = EnumValues<typeof db.enums.public.Priority>;
setOrderType(blindCast<EnumValues<typeof db.enums.public.OrderType>, 'the form emits members'>(value));

// after
type Priority = (typeof db.enums.public.Priority.values)[number];
if (db.enums.public.OrderType.has(value)) setOrderType(value);
```

The `has` guard changes behaviour: a value that is not a member is now skipped, where the cast passed it on.

A control stack built by hand from `adapter/control`, `driver/control` and `target/control`. The database package's `control` path assembles the same client:

```ts
// after the script
import { createControlClient } from '@prisma/orm-toolchain/cli/control-api';
import sql from '@prisma/orm-postgres/family/control';
import postgres from '@prisma/orm-target-postgres/target/control';
import postgresAdapter from '@prisma/orm-target-postgres/adapter/control';
import postgresDriver from '@prisma/orm-target-postgres/driver/control';
const url = process.env['DATABASE_URL'];
const client = createControlClient({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresDriver,
  ...(url === undefined ? {} : { connection: url }),
});

// after your change
import { createPostgresControlClient } from '@prisma/orm-postgres/control';
const url = process.env['DATABASE_URL'];
const client = createPostgresControlClient(url === undefined ? {} : { connection: url });
```

The other databases have `createSqliteControlClient`, `createMysqlControlClient`, `createMariadbControlClient` and `createMongoControlClient`, each from its database package's `control`.

##### Keep: the two imports of a PSL default control policy

A PostgreSQL config that sets a PSL contract's default control policy builds the contract source itself, because the database package's `defineConfig` has no option for the policy. It imports `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider` and, after the script, `postgresCreateNamespace` from `@prisma/orm-target-postgres/target/types`. Keep both: they are the two platform imports you should not replace by hand.

#### List the platform packages in `package.json`

A project created before `8.0.0-rc.26` lists none of the platform packages. Apply the `list-the-platform-packages` change in this guide first: it adds every platform package the database package names, so after it the search below finds nothing to add. A project that already lists them still needs the search, since an import may now name a platform package it does not list.

The script's imports name platform packages, so the project must list each one it now imports. This command prints the packages the code names; in a monorepo, run it in each project:

```sh
grep -rnoE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  '@prisma/orm-(framework|family-sql|family-mongo|target-[a-z]+|toolchain)' * \
  | sed 's/.*://' | sort -u
```

Add each one that `package.json` does not list yet to the same field as the database package, usually `dependencies`, then reinstall. On the release candidates every package has the database package's version, as the `list-the-platform-packages` change in this guide says:

```json
"dependencies": {
  "@prisma/orm-family-sql": "<version of @prisma/orm-family-sql>",
  "@prisma/orm-framework": "<version of @prisma/orm-framework>"
}
```

Without them, the type check below reports `TS2307 Cannot find module` for paths that are published.

#### Check the result

Run this in the folder you ran the script in. It searches the files the script reads, outside folders whose name starts with a dot, for a path the database packages no longer publish. This command lists every `@prisma/orm-<database>/…` path in them, then drops the paths each database package still publishes:

```sh
grep -rnoE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  '@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/[A-Za-z0-9_./$-]*' * \
  | grep -vE ':@prisma/orm-postgres/(adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|relational-core/ast|runtime|serverless|static|target|target/codec-ids|target/codec-types|target/full-text|target/migration|target/operation-types|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-sqlite/(adapter/codec-types|adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|relational-core/ast|runtime|static|target/codec-ids|target/codec-types|target/migration|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mysql/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|define-contract|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|relational-core/ast|runtime|static|target/codec-ids|target/codec-types|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mariadb/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|relational-core/ast|runtime|static|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mongo/(bson|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm|package.json|query-ast/execution|query-builder|runtime|static|target|target/codec-ids|target/codec-types|target/migration|target/runtime|value|vite-plugin-contract-emit)$'
```

Each line it prints is a file, a line and a path that is no longer published. A template literal with `${…}` in it shows as a path that ends at `$`, and a path built from parts shows as its first part. Change each one by the reference below. Two kinds of line the reference does not cover:

- `@prisma/orm-postgres/adapter/operation-types` in a stored migration snapshot comes from a release before `8.0.0-rc.12`, which removed that path. The script leaves it. Leave it too, or point it at `@prisma/orm-postgres/target/operation-types`.
- An `@prisma/orm-postgres/internal/…` path, or a `family-runtime/internal/prepared-query` path, named internals that were there only for the Supabase extension, and another change removes them. An application has no replacement for them; the extension guide's `postgres-client-parts-early-access-names` change lists the Early Access names that replace them for an extension.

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
| `relational-core/ast` | yes | yes | yes | yes |  |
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

- rewrites only a path that release `8.0.0-rc.25` published and this change removes. It leaves every other path: one an older release removed, and the `internal/…` paths that the `postgres-client-parts-early-access-names` change in the extension authors' guide for this release removes.
- changes every string that is exactly such a path, in single quotes, double quotes, or backticks with nothing interpolated, wherever it is in the file, and edits nothing else.
- cannot rewrite a path built from parts.

The paths below are under `@prisma/orm-<database>/`, and each row skips the paths that stay.

The first three rows apply to an `import` statement that takes exactly that one name. An import that takes more names, and a `vi.mock` or `require.resolve` of the path, follow the later rows.

| Removed path | Its replacement | Example |
| --- | --- | --- |
| `relational-core/expression`, imported for `param` alone (PostgreSQL, SQLite, MySQL and MariaDB) | `@prisma/orm-<database>/runtime`, which re-exports `param` | `import { param } from '@prisma/orm-mysql/relational-core/expression'` becomes `import { param } from '@prisma/orm-mysql/runtime'` |
| `utils/structured-error`, imported for `isStructuredError` alone | `@prisma/orm-<database>/runtime`, which re-exports `isStructuredError` | `import { isStructuredError } from '@prisma/orm-postgres/utils/structured-error'` becomes `import { isStructuredError } from '@prisma/orm-postgres/runtime'` |
| `target/pack` or `family/pack`, imported for its default alone (PostgreSQL and MongoDB) | the bare `@prisma/orm-<database>/target` or `@prisma/orm-<database>/family`, whose default export is the same pack | `import pack from '@prisma/orm-postgres/target/pack'` becomes `import pack from '@prisma/orm-postgres/target'` |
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

## The platform packages publish only the paths extensions use

### `platform-paths-an-extension-uses`

#### What changed

From release 8.0 every path and name a Generally Available Prisma package publishes is kept until 9.0, except a name that starts with a maturity level (`ea_`, `preview_` or `rc_`, or `Ea_`, `Preview_` or `Rc_` for a type or a class), which may still change in a later release. An Early Access package, such as `@prisma/orm-sqlite`, makes no such promise (see [the versioning policy](https://github.com/prisma/orm/blob/v8.0.0-rc.26/docs/oss/versioning.md)). An application imports from its database package, such as `@prisma/orm-postgres`, but the `facade-paths-an-application-uses` change in the same release sends some of its imports to the platform packages, the packages a database package is built from. Those packages now stop publishing the paths that nothing outside their own package imported:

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

#### Run the scripts

Run the `facade-paths-an-application-uses` script first, then this one, which takes in what it wrote. This guide's script sits beside it in the agent skills copy of the `prisma-8` skill, for example:

```text
.agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts
```

Commit your work first, so the script's changes can be reviewed and undone with git. Then run it from the folder that holds the skills copy, and give it the folder to work on; `.` is the working directory, which is also the default:

```sh
node .agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts .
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
- A file that re-exports a renamed name under its old name. Rename the name where the project imports it, then drop the alias. When the project re-exports Prisma's error from a module of its own, such as a shared database package, every file that imports it from there uses the old name, which can mean a rename across most of the repository. The alias keeps those files compiling, so you can make that rename in a change of its own. Until then, make sure none of them tests the error's `name` against `'InternalError'`, which no error of this release has.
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

#### Check the result

Type-check and test the application. The script renames a check of `name` against `'InternalError'` only in a comparison or a `case`. A test that matches the name another way, such as `expect.objectContaining({ name: 'InternalError' })`, keeps it and fails; search the project for `'InternalError'` and change each match that means Prisma's error to `'InvariantError'`. A local binding of the same name as a renamed import, such as a parameter destructured as `{ InternalError }`, keeps its name, and so does a member read through a local binding that has the name of a namespace import, such as `errors.InternalError` on a parameter `errors`. Then run the script again: once you have rewritten everything it listed, it changes nothing and lists only what you chose to keep, such as a re-export alias or a check of your own error's name.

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

Run the type checker after the `facade-paths-an-application-uses` script, so the paths you write are ones the database package still publishes.

## The contract marker is now the contract signature

Each database records, per contract space, which contract it was last signed with: the contract's hashes, when it was signed, and the invariants it holds. Prisma called this record the contract marker; it is now the contract signature, after `db sign`, the command that writes it. Every name that carried the old word now says signature.

If you do nothing:

- A CI step or script that runs `prisma db verify --marker-only` fails, because the command no longer knows that flag.
- Code that matches an error code such as `CONTRACT.MARKER_MISSING` or `MIGRATION.MARKER_MISMATCH` stops matching, because Prisma raises `CONTRACT.SIGNATURE_MISSING` and `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. A runtime warning filter on those codes stops filtering.
- A `log` that filters or routes the client's warnings by their scope, `marker-verification`, stops matching them: the scope is now `contract-signature-verification`.
- Code or a `jq` filter that reads `marker` or `markerHash` from a command's `--json` output reads `undefined` or `null`.
- Code that uses the control API's `readMarker`, `readAllMarkers` or the `skipMarker` option no longer type-checks.
- In TypeScript, `verifyMarker: false` on a client no longer type-checks. In JavaScript, or a project that does not type-check, it is ignored without an error, and the check the client makes on its first use of the database comes back on.

The new word renames no table, column, row, lock or grant by itself. Other changes of this release do move Prisma's own tables: on PostgreSQL to `prisma.signatures` and `prisma.config`, which a role other than their owner needs a new grant to read (`prisma-tables-move-to-prisma-schema`, `name-the-prisma-schema`), and on SQLite to `prisma_signatures`, `prisma_config` and `prisma_ledger` (`sqlite-prisma-tables-renamed`). On MySQL and MariaDB the table is still named `_prisma_marker`.

### `contract-signature-flag`, `contract-signature-error-codes`, `contract-signature-json-fields`, `contract-signature-published-names`

#### What changed

| Before | Now |
| --- | --- |
| `db verify --marker-only` | `db verify --signature-only` |
| `CONTRACT.MARKER_MISSING`, `CONTRACT.MARKER_MISMATCH`, `CONTRACT.MARKER_READ_FAILED`, `CONTRACT.MARKER_ROW_CORRUPT` | `CONTRACT.SIGNATURE_MISSING`, `CONTRACT.SIGNATURE_MISMATCH`, `CONTRACT.SIGNATURE_READ_FAILED`, `CONTRACT.SIGNATURE_ROW_CORRUPT` |
| `MIGRATION.MARKER_LOCK_TIMEOUT`, `MIGRATION.MARKER_ORIGIN_MISMATCH` | `MIGRATION.SIGNATURE_LOCK_TIMEOUT`, `MIGRATION.SIGNATURE_ORIGIN_MISMATCH` |
| `MIGRATION.MARKER_MISMATCH` (`db migrate`) and `MIGRATION.MARKER_NOT_IN_HISTORY` (`migration status`) | one code for the one condition, `MIGRATION.SIGNATURE_NOT_IN_GRAPH`: an error from `db migrate`, a warning from `migration status` |
| the `meta` of `migration status`'s warning for a signature outside the migration graph: `space` | `spaceId`, as in `db migrate`'s error with the same code |
| `MIGRATION.MARKER_CAS_FAILURE` | `MIGRATION.CONCURRENT_CHANGE`: another process changed the contract signature or the database's policies during the run |
| `CONTRACT.MARKER_REQUIRED`, `CONFIG.FAMILY_READ_MARKER_REQUIRED` | gone: no command raised them |
| `--json` field `marker` (`db verify`, `db init`, `db update`, and each `perSpace` entry of `db init`, `db update` and `db migrate`) | `signature` |
| `--json` field `markerHash` (`db migrate`) | `signatureHash` |
| `--json` mode `marker-only` (`db verify`) | `signature-only` |
| error value `orphanMarker` (a contract space violation's `kind`), `markerChanged` (the `reason` of `MIGRATION.CONCURRENT_CHANGE`) | `orphanSignature`, `signatureChanged` |
| `scope` of the client's warnings about the contract signature, `marker-verification` | `contract-signature-verification` |
| control API: `readMarker`, `readAllMarkers`, the `db verify` option `skipMarker` | `readSignature`, `readAllSignatures`, `skipSignature` |
| client option `verifyMarker`, its type `VerifyMarkerOption` | `verifyContractSignature`, `VerifyContractSignatureOption` |

The client option turns on or off the check the client makes, on its first use of the database, of the database's contract signature against the contract the application carries; `false` turns it off, as `verifyMarker: false` did. It is not named `verifySignature`, because beside options such as `jwtSecret` on `supabase()` that would read as checking a cryptographic signature.

Each renamed name the script renames, in a file that imports it or uses it as a member:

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

Prisma 8.0 no longer publishes nine of these new names: `buildSignBootstrapQueries`, `contractHashAtSignature`, `ContractSignatureCheckResult`, `ContractSignatureCheckSection`, `ContractSignatureOperations`, `ContractSignatureReader`, `ContractSignatureRecordLike`, `ContractSignatureRow` and `SpaceSignatureRecord`. The script leaves an import of the old name as it is and lists it under `Not renamed:`. Remove that import and what uses it: these are steps of Prisma's own migration commands and signature checks, which the `prisma` command and the control client's `dbVerify` run. To read the application's contract signature from a database, call the control client's `readSignature`; `readAllSignatures` reads the signature of every contract space except the Prisma contract space, which holds Prisma's own tables. `createControlClient` comes from `@prisma/orm-toolchain/cli/control-api`, which no facade forwards, so the application adds `@prisma/orm-toolchain` as a dependency, and it connects the client before it reads. On a database whose Prisma tables still have the layout of an earlier release, both fail with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` until the Prisma contract space is applied: by the client's `bringPrismaContractSpaceUpToDate`, which writes to the database, or by `prisma db init`, `db update`, `db migrate` or `db sign`.

#### Run the script

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script that sits beside this guide in the `prisma-8` skill, from the folder that holds the skills copy, usually the project root, and give it the folder to work on; `.` is the working directory, which is also the default. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/contract-signature-names/contract-signature-names.ts .
```

With another copy, replace `.agents` with `.claude`, `.cursor` or `.windsurf`. Run it from that copy, not from `node_modules`, where Node does not strip the types. It walks the folder, skipping `node_modules`, `dist`, `build`, folders whose name starts with a dot other than `.github`, `.circleci`, `.gitlab` and `.buildkite`, and, in a git repository, the files and folders git ignores. It prints each file it changed, and a second run changes nothing. In a file that uses a renamed name through an import, it reads the code with the project's own TypeScript compiler, so that a local binding of that name, such as a parameter destructured as `{ errorMarkerMissing }`, keeps its name, and so does a member read through a local binding that has the name of a namespace import, such as a parameter `errors` in a file that imports `@prisma/orm-framework/errors` as the namespace `errors`; if it finds no `typescript` package, it says so and stops without changing any file. Like `platform-paths-an-extension-uses`, it needs TypeScript 5 or 6: it tries the project's `typescript` and then one beside the script, and when it needs TypeScript and finds only TypeScript 7, it changes no file and exits with code 1, with the same message and the same two ways out. It changes:

- `--marker-only` to `--signature-only` wherever it is written as a whole word, in code, `package.json`, shell scripts, YAML, TOML, `Makefile`, `Dockerfile` and `justfile`;
- each of the nine renamed codes, wherever it is written outside Markdown;
- in code, the values `'orphanMarker'`, `'markerChanged'` and `'marker-verification'`, written as strings;
- in a code file that imports a renamed name from an `@prisma/orm-*` package, that import and the file's uses of it, keeping the key of an object written in shorthand (`{ errorMarkerMissing }` becomes `{ errorMarkerMissing: errorSignatureMissing }`), and in a file that imports from such a package, a renamed option or method where the file passes or calls it, such as `verifyMarker: false` or `.readMarker(…)`;
- in a code file that runs `db verify`, `db init`, `db update` or `db migrate` with `--json`, the fields `marker` and `markerHash` where the file reads them, writes them as keys, or destructures them (`const { marker } = …`, `const { marker }: T = …`, `({ marker }) => …`), and the mode `'marker-only'`; and in a script or CI file, `.marker` and `.markerHash` on a line that runs one of those commands with `--json`.

In Markdown files it changes nothing. It lists each place in them that names the old flag or an old code, or an old `--json` field on a line that runs `db verify`, `db init`, `db update` or `db migrate` with `--json`, because a sentence around it usually needs rewriting too, and a dated record, such as a changelog or a log of past problems, should keep the old names. It prints them last, under `Not changed:`, one line each, as `file:line: old -> new`, and still exits with code 0. Change by hand the places that describe how the project works now.


```ts
// before
const { stdout } = await execa('prisma', ['db', 'verify', '--marker-only', '--json']);
if (error.code === 'CONTRACT.MARKER_MISSING') return signFirst();
const { marker } = JSON.parse(stdout);
return marker?.storageHash;

// after the script
const { stdout } = await execa('prisma', ['db', 'verify', '--signature-only', '--json']);
if (error.code === 'CONTRACT.SIGNATURE_MISSING') return signFirst();
const { signature: marker } = JSON.parse(stdout);
return marker?.storageHash;
```

#### Read the script's changes before you commit them

The script finds names by searching the text of your code. It uses TypeScript only to tell a local binding of a renamed name from the import. So read its diff, and expect to fix a few lines by hand:

- **Names of your own that match Prisma's.** In a file that imports from an `@prisma/orm-*` package, a name of your own that is in the table of renamed names below is renamed whoever owns it, where it is a member, a key, a property read, or a quoted name after `[` or in `Pick<…>` and `Omit<…>`: your own `{ markerHash: … }`, `pin.currentMarker`, `updateMarker() {}`, `pin['currentMarker']`, `['markerHash', 'lat']` or `Pick<Mine, 'readMarker'>` becomes `signatureHash`, `currentSignature`, `updateSignature`, `pin['currentSignature']`, `['signatureHash', 'lat']` or `Pick<Mine, 'readSignature'>`. In a file that runs `db verify`, `db init`, `db update` or `db migrate` with `--json`, every `.marker`, `marker:` key (in an object, a type literal or an interface, `markerHash?:` included), `'marker'` string and destructured `marker` is renamed, yours included. A variable, parameter, function or export you declare keeps its name, and a destructured field keeps your local name (`const { signature: marker } = …`). Where one of your objects crosses into a file the script did not change, revert the rename, or rename the other file to match.
- **Shapes it misses.** A member destructured under its own name, `const { readMarker, markerLocation } = adapter`, keeps the old names: the script cannot tell your object from Prisma's there, and renaming it would make your own destructuring read `undefined`. TypeScript reports each one; in a JavaScript project nothing does, and the old name reads `undefined` at run time, so read the results of the searches below.
- **Files it can misread.** In `.tsx` and `.jsx`, an apostrophe in JSX text (`<p>Don't …</p>`) and a quote inside a regular expression (`/['"]/`) can make it misjudge where a string ends, and miss or wrongly make a rename after it. Read its changes to such files closely, and search them for what is left.

#### Change by hand what the script cannot

- **Two codes that are now one.** Code that handled `MIGRATION.MARKER_MISMATCH` and `MIGRATION.MARKER_NOT_IN_HISTORY` apart now has two branches for `MIGRATION.SIGNATURE_NOT_IN_GRAPH`, and only the first is reached: merge them, telling `db migrate`'s error from `migration status`'s warning by the command that raised it.
- **The two removed codes.** Code that matches `CONTRACT.MARKER_REQUIRED` or `CONFIG.FAMILY_READ_MARKER_REQUIRED` handles something no command raises: remove that branch.
- **`--json` output read away from the command.** The script renames `marker` and `markerHash` only in a file that also runs the command. Output saved to a file and read elsewhere, or passed between CI steps, is not renamed. Find the readers with this search, and change each one that reads Prisma's output:

  ```sh
  grep -rnE --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir=upgrading '\.marker(Hash)?\b|\[.marker(Hash)?.\]|\{[^}]*\bmarker(Hash)?\b[^}]*\}[[:space:]]*[=:)]' .
  ```

- **Messages.** The script renames codes and `--json` fields, not the text of messages. `db verify` now reports "The database's contract signature and schema match the contract" where it reported "Database marker and schema match contract", and, with `--signature-only`, "The database's contract signature matches the contract" where it reported "Database marker matches contract". Change a test or script that matches the old text.
- **An option or name in a file with no Prisma import.** Options built in a separate object, or a file that uses a Prisma name without importing it from an `@prisma/orm-*` package, keep the old names. This search lists the old names left; change each one that is Prisma's:

  ```sh
  grep -rnwE --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir=upgrading 'ContractMarkerRecord|ContractMarkerRecordLike|ContractMarkerRow|MARKER_LOCK_TIMEOUT_SECONDS|MarkerCheckResult|MarkerCheckSection|MarkerDestination|MarkerHashes|MarkerInsert|MarkerOperations|MarkerReadResult|MarkerReader|MarkerSwapFailure|SpaceMarkerConflict|SpaceMarkerHashConflict|SpaceMarkerRecord|SpaceSignature|VERIFY_CODE_HASH_MISMATCH|VERIFY_CODE_MARKER_MISSING|VerifyMarkerOption|acquireMarkerLock|bootstrapSignMarkerQueries|buildSignMarkerBootstrapQueries|contractHashAtMarker|currentMarker|currentMarkerHash|currentMarkerInvariants|currentMarkerStorageHash|databaseMarkerHashBySpace|errorHashMismatch|errorMarkerMissing|errorMarkerReadFailed|errorMarkerRowCorrupt|holdMarkerLock|initMarker|insertMarker|lockMarker|markerCheck|markerDrift|markerHash|markerInvariants|markerLocation|markerOps|markerReader|markerRowsBySpace|markerSwapFailure|markersBySpaceId|orphanMarkers|parseContractMarkerRow|parseMarkerRowSafely|readAllMarkers|readMarker|readMarkerDiscriminated|releaseMarkerLock|rethrowMarkerReadError|sameMarkerHashes|skipMarker|updateMarker|verifyMarker|withMarkerLock|withMarkerReadErrorHandling' .
  ```

The searches leave out the `upgrading` folder of the skill copy, whose guides name the old names.

## A contract stores what it requires as `requiredCapabilities`

These changes apply to a project on any database. The PostgreSQL entries of this guide, from `postgres-contract-lists-required-capabilities` on, cover what else changes for PostgreSQL.

### `code-reads-required-capabilities`

A contract used to store the capabilities it requires as `capabilities`, each key in the namespace of its vocabulary: `sql.` for a key the SQL databases share and `postgres.` for PostgreSQL's own. It now stores them as `requiredCapabilities`, each key in the namespace of who provides it: `conn.` for the connection, whose only key is `conn.interactiveTransactions`, and `db.` for every other key, which the database provides. The field holds the keys as a list, sorted and without duplicates. A MongoDB contract's list stays empty, under its new name.

Change code that reads the list:

| Before | After |
| --- | --- |
| `contract.capabilities` | `contract.requiredCapabilities` |
| `contract.capabilities.sql.returning` | `contract.requiredCapabilities.includes('db.returning')` |
| `contract.capabilities.postgres.distinctOn` | `contract.requiredCapabilities.includes('db.distinctOn')` |
| `contract.capabilities.sql.interactiveTransactions` | `contract.requiredCapabilities.includes('conn.interactiveTransactions')` |
| Code that walks the groups and their flags, such as `Object.entries(contract.capabilities).flatMap(([namespace, flags]) => Object.entries(flags)…)` | Iterate `contract.requiredCapabilities` directly: each entry is a key such as `db.returning`. Renaming the field alone still compiles, because `Object.entries` accepts an array, but walks the characters of each key. |

A contract built by hand, not emitted, such as a JSON object in a test, renames its field and its keys the same way:

```json
"requiredCapabilities": ["conn.interactiveTransactions", "db.jsonAgg", "db.returning"]
```

A key whose prefix is neither `db.` nor `conn.` is read as written, and neither signing nor the client's connection check selects it.

`mysqlAdapterCapabilities` from `@prisma/orm-target-mysql/adapter`, `mariadbAdapterCapabilities` from `@prisma/orm-target-mariadb/adapter` and `sqliteAdapterCapabilities` from `@prisma/orm-target-sqlite/adapter` are lists of keys the same way: `mysqlAdapterCapabilities.sql.enums` becomes `mysqlAdapterCapabilities.includes('db.enums')`. Each now also lists `conn.interactiveTransactions`.

### `stored-contract-needs-the-upgrade-script`

The emitted `contract.json` and each migration snapshot under `migrations/snapshots/<hash>/` that a release candidate wrote store `capabilities`. This release refuses to read such a `contract.json`, for every database, with `CONTRACT.VALIDATION_FAILED`:

> This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED

The client, `prisma db sign`, `prisma db verify` and the migration commands all read these files. Follow the `contract-hash-inputs` instructions in this guide: their script renames the field, writes the keys as a sorted list in every contract and snapshot, and in the type of the list in the `contract.d.ts` beside each, and they then have you run `prisma contract emit`.

## A contract stores its required capabilities as a list of keys

### `required-capabilities-as-list`

`contract.json` stores the capabilities a contract requires as the sorted list of keys its author writes:

| Before | After |
| --- | --- |
| `"requiredCapabilities": { "db": { "returning": true }, "conn": { "interactiveTransactions": true } }` | `"requiredCapabilities": ["conn.interactiveTransactions", "db.returning"]` |

In each file the detection matches:

- Replace a read of one capability, `X.requiredCapabilities.db.returning` or `X.requiredCapabilities.db?.returning`, with `X.requiredCapabilities.includes('db.returning')`. Do the same for `conn.` keys.
- Code that walks the groups and their flags, such as `Object.entries(X.requiredCapabilities).flatMap(([namespace, flags]) => Object.entries(flags)…)`, iterates `X.requiredCapabilities` directly: each entry is a key such as `db.returning`.
- Replace `prismaContract(path, { requiredCapabilities: postgresRequiredCapabilities([...]) })` with `prismaContract(path, { requiredCapabilities: [...] })`, passing the list directly, and remove the `postgresRequiredCapabilities` import. Do the same for `prisma7Contract`. A type annotation `PostgresRequiredCapabilities` becomes `RequiredCapabilities`, from the same entry.

### `stored-required-capabilities-as-list`

A development build wrote `requiredCapabilities` grouped by prefix, as in the "Before" column above. This release refuses such a `contract.json` or migration snapshot with `CONTRACT.VALIDATION_FAILED`.

There is no step of its own. The `contract-hash-inputs` script of this release rewrites a grouped `requiredCapabilities` to the sorted list, in `contract.json`, `contract.d.ts` and every migration snapshot, and computes the profile hash of the list. A contract already in the list form keeps its profile hash. Run the script, emit the contract and sign each database as the `contract-hash-inputs` instructions say: their last step, "Sign every database in that release's deploy", covers databases created later and databases that are behind.

## A PostgreSQL contract lists the capabilities it requires

These changes apply to a project on `@prisma/orm-postgres`. Do them in the order below.

### `postgres-contract-lists-required-capabilities`

A capability is a fact that a database version or a connection provides, and that a contract requires. Each capability's key names who provides it: `db.` for the database, such as `db.lateral`, and `conn.` for the connection, such as `conn.interactiveTransactions`. A contract's capabilities used to come from the adapter. Now you write, where the contract is written, the list of every capability the contract requires. Nothing is added to it.

The list is recommended now and required from Prisma 8.0. A contract that does not list them requires the newest PostgreSQL version's list and the driver's, the list `prisma orm init` writes, and the commands that load the contract source, `prisma contract emit` and `prisma contract print` among them, warn until you add it. The warning shows what to write, with its import, as `prisma orm init` writes it. For a Prisma schema given as `contract: './prisma/contract.prisma'` it reads:

```text
Your contract does not list the capabilities it requires, so it requires those of the newest PostgreSQL version and of the driver. Prisma 8.0 removes this default and requires the list. Write this as the contract entry in the config, with its import:

contract: {
  path: "./prisma/contract.prisma",
  requiredCapabilities: [...postgres18, ...postgresDriver],
}

import { postgres18, postgresDriver } from '@prisma/orm-postgres/config';
```

Its code is `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. It does not change emit's exit code.

#### 1. Choose the lists

`@prisma/orm-postgres/contract-builder` and `@prisma/orm-postgres/config` export one list for each supported PostgreSQL version, `postgres15`, `postgres16`, `postgres17` and `postgres18`, and `postgresDriver`, what the connection of the PostgreSQL driver provides. Each is a list of capability keys as error messages print them, such as `db.returning`.

Spread the list of the oldest PostgreSQL version the contract must run on, and the driver's: `[...postgres18, ...postgresDriver]`. If production runs PostgreSQL 16 and development runs 17, use `postgres16`. A database newer than 18 provides what 18 provides. Today all four versions provide the same capabilities, so the version you choose does not change the emitted contract. It will matter when a later release adds a version with new features.

To leave a capability out, filter it out or write the keys yourself:

```ts
requiredCapabilities: [
  ...postgres18.filter((capability) => capability !== 'db.insertOnConflictTarget'),
  ...postgresDriver,
],
```

A list that leaves out `postgresDriver` does not require `conn.interactiveTransactions`, so the callback passed to `transaction()` is a type error. See `postgres-transaction-needs-interactive-transactions`.

#### 2. Write the list where the contract is written

There are four forms. Change each one the project has.

A contract written in TypeScript lists them in `defineContract`, from `@prisma/orm-postgres/contract-builder`. Before:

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

Under the PostgreSQL `defineConfig`, `prisma contract emit` warns without the list, saying to add `requiredCapabilities: [...postgres18, ...postgresDriver]` in `defineContract` with the import from `@prisma/orm-postgres/contract-builder`. Building the contract elsewhere, such as in a test, prints nothing, and so does emit under the core `defineConfig`: the contract then gets the default list silently.

An empty list throws:

> State the capabilities your contract requires in requiredCapabilities in defineContract. The list is empty.

A capability set, such as `{ db: { returning: true } }`, is refused as not a list:

> requiredCapabilities in defineContract is not a list. State the capabilities your contract requires as a list of capability keys.

Any string is accepted as a key, but only a `db.` key is checked against the database and only a `conn.` key against the connection, so a key in the form a release candidate's `contract.json` used, such as `sql.returning`, is required by nothing that checks it. Write it with its provider's prefix, `db.returning`. An entry that is not a string is refused, for example:

> requiredCapabilities in defineContract lists 42, which is not a capability key. A capability key is a string, such as `db.returning`.

The config and `prisma7Schema` refuse the same three cases, naming where they take the list. These refusals have the code `CONTRACT.ARGUMENT_INVALID`.

A `db.` key that no PostgreSQL version provides, such as a mistyped one, is written to the contract as it is. `prisma db sign`, `prisma db verify` and the migration commands then refuse every database for it, with `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED` (`MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED` from the migration commands):

> Your contract requires unrecognized database capabilities (db.notAThing). They are not provided by any known PostgreSQL version. Remove them from your contract's required capabilities.

A contract written in the Prisma schema language lists them in the config's contract entry, in the `defineConfig` from `@prisma/orm-postgres/config`. The contract path becomes an object. Before:

```ts
import { defineConfig } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: defineConfig({
    contract: './prisma/contract.prisma',
  }),
});
```

After:

```ts
import { defineConfig, postgres18, postgresDriver } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: defineConfig({
    contract: {
      path: "./prisma/contract.prisma",
      requiredCapabilities: [...postgres18, ...postgresDriver],
    },
  }),
});
```

A `.prisma` path without the list, or an entry `{ path }` without it, still works, and `prisma contract emit` prints the warning quoted at the start of this section.

A config whose contract is a TypeScript file (`contract: './prisma/contract.ts'`) does not change. The TypeScript contract lists its capabilities in `defineContract`, so the config refuses `requiredCapabilities` beside a `.ts` path.

A Prisma 7 schema read with `prisma7Schema` takes the list in a second argument. Before:

```ts
contract: prisma7Schema('prisma/schema.prisma'),
```

After:

```ts
contract: prisma7Schema('prisma/schema.prisma', {
  requiredCapabilities: [...postgres18, ...postgresDriver],
}),
```

Without it, `prisma contract emit` warns and shows that call, with the import of the lists.

The fourth form, a contract source the config builds itself, is in `postgres-config-without-define-config-passes-capabilities` below.

#### 3. Emit the contract

The `contract-hash-inputs` instructions in this guide have you run their script on the project and then `prisma contract emit`. That emit is this step: run it after the script, once the list is written.

```sh
prisma contract emit
```

`contract.json` and `contract.d.ts` change. They store the list as `requiredCapabilities`, with exactly the keys the list names, so they lose the keys in `postgres-capability-flags-removed` and gain `conn.interactiveTransactions` when the list spreads `postgresDriver`. Commit them.

#### 4. Sign each database with the `contract-hash-inputs` steps

Signing now checks that the database provides every capability the contract requires of it, and refuses to sign when it does not. A database signed by an earlier release was signed without that check, so its signature does not yet promise that the database satisfies the contract. Signing again makes that check. `prisma db migrate`, `prisma db update` and `prisma db init` make the same check before they change the database.

Do not sign here. The `contract-hash-inputs` instructions in this guide, in their step on signing every database in the deploy, say which command each database gets: most get `prisma db sign --no-advance-ref`, a database that is behind is signed at a migration directory, and a database created later is not signed. That signing makes this check, so following them completes this step.

### `postgres-config-without-define-config-passes-capabilities`

A config that builds its contract source itself, with `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider` or `prisma7Contract` from `@prisma/orm-family-sql/contract-prisma7/provider`, passes the source its required capabilities: the same list of keys as the other forms, from `@prisma/orm-postgres/config`. The target, adapter and driver no longer add capabilities to the contract.

Before:

```ts
contract: prismaContract('./prisma/contract.prisma', {
  target: postgres,
  createNamespace: postgresCreateNamespace,
}),
```

After:

```ts
import {
  postgres18,
  postgresDriver,
} from '@prisma/orm-postgres/config';

contract: prismaContract('./prisma/contract.prisma', {
  requiredCapabilities: [...postgres18, ...postgresDriver],
  target: postgres,
  createNamespace: postgresCreateNamespace,
}),
```

A source given no `requiredCapabilities` and passed to the PostgreSQL `defineConfig`, as `contract: prismaContract(...)`, still works until Prisma 8.0, a schema with a scalar list or `@@check` included: it is read with the newest version's list and the driver's, its contract requires them, and `prisma contract emit` warns and shows the `requiredCapabilities` line above with its import.

A config built with the core `defineConfig`, from `@prisma/orm-toolchain/cli/config-types` or `@prisma/orm-framework/config/config-types`, which names the target, adapter and driver itself, gets no default, because only the PostgreSQL `defineConfig` knows it. A source given no `requiredCapabilities` writes, on the next `prisma contract emit`, a contract that lists no capabilities, with no warning. The client then refuses the features that need a capability: `transaction()` is a type error and throws `ORM.CAPABILITY_MISSING`, and row locks, `distinctOn`, skip-on-conflict writes, prepared reads with includes, and writes that read back their rows through `db.returning`, such as a `create()` whose key the database generates, are refused with the same code. Includes still work, with one query per relation. A schema with a scalar list (`String[]`) or `@@check` does not emit at all. So add `requiredCapabilities: [...postgres18, ...postgresDriver]` to the source, and `import { postgres18, postgresDriver } from '@prisma/orm-postgres/config';` to the config, before emitting.

Prisma 8.0 keeps publishing the generic `defineConfig` on `@prisma/orm-toolchain/cli/config-types`, for a config that names its own family, target, adapter and driver. A config that fits its facade's options may instead import `defineConfig` from the facade's `config` path, such as `@prisma/orm-postgres/config`, which supplies those four itself.

Then emit and sign, as in steps 3 and 4 above.

### `postgres-emitted-contract-is-emitted-again`

A `contract.json` that a release candidate emitted, and each migration snapshot under `migrations/`, stores what the contract requires as `capabilities`, with keys such as `sql.returning` and `postgres.distinctOn`. This release stores it as `requiredCapabilities`, with `db.` and `conn.` keys, and refuses to read a `contract.json` that still has `capabilities`, with `CONTRACT.VALIDATION_FAILED`:

> This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED

A command that reads a migration snapshot the release candidate wrote refuses it before that check, with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. The client, `prisma db sign`, `prisma db verify` and the migration commands all read these files, so each refuses until they are rewritten.

The `contract-hash-inputs` script of this release rewrites every one of them, and, where it finds it, the type of the list in the `contract.d.ts` beside each: it renames the field, gives each key its new prefix, and drops the flags in `postgres-capability-flags-removed`. Its own instructions describe how to run it. `prisma contract emit` rewrites only the head snapshot of each extension, from the extension's new version, so the script is the only way to bring the application's snapshots, and an extension's earlier ones, to this release. After the script, run `prisma contract emit` (step 3 above), which writes the contract's own list.

### `postgres-transaction-needs-interactive-transactions`

`transaction()` on the PostgreSQL client, on a serverless connection, and on a Supabase role-bound client now needs the contract to require `conn.interactiveTransactions`. The PostgreSQL driver provides it, and `postgresDriver` lists it, so a contract that spreads `postgresDriver` into its list has it.

For a contract without it, the callback passed to `transaction()` is a type error that names `conn.interactiveTransactions`, and calling it throws `ORM.CAPABILITY_MISSING`:

> `transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. To enable it, add `conn.interactiveTransactions` to your contract's required capabilities.

With `@prisma/orm-better-auth`, `prismaAdapter(db, { transaction: true })` needs the same capability in the client's contract.

### `postgres-hand-built-contract-lists-capabilities`

A contract stores what it requires as `requiredCapabilities`, the list of keys, sorted and without duplicates: `db.` for the database and `conn.` for the connection:

```json
"requiredCapabilities": ["conn.interactiveTransactions", "db.distinctOn", "db.lateral", "db.returning"]
```

The client used to add the capabilities of its target, adapter and driver to the contract's. It no longer does: it offers exactly what the contract lists. An emitted contract already lists what it needs. A contract built by hand, for example a JSON object written in a test, must list every capability the code uses in `requiredCapabilities`. Take the keys from a contract emitted with the same list. A key whose prefix is neither `db.` nor `conn.` is read as written, and no check selects it.

Code that reads a contract's capabilities reads `contract.requiredCapabilities`: `contract.capabilities.sql.returning` becomes `contract.requiredCapabilities.includes('db.returning')`, and `contract.capabilities.postgres.distinctOn` becomes `contract.requiredCapabilities.includes('db.distinctOn')`.

### `postgres-signing-refuses-servers-older-than-15`

`prisma db verify`, `prisma db sign`, `prisma db migrate`, `prisma db update` and `prisma db init` read the server's version and check that it provides every capability the contract requires of the database, its `db.` keys. On failure, nothing is signed and nothing is changed. Verification reports the code `CONTRACT.DATABASE_CAPABILITIES_NOT_PROVIDED`, and the migration commands report `MIGRATION.DATABASE_CAPABILITIES_NOT_PROVIDED`.

A server older than PostgreSQL 15 is always refused. For example, for PostgreSQL 14.10:

> This release of Prisma requires PostgreSQL 15 or later. This database runs PostgreSQL 14.10. Upgrade the database to PostgreSQL 15 or later.

Upgrade such a database to PostgreSQL 15 or later. When the server's version cannot be read, the refusal says:

> Prisma could not read this database's PostgreSQL version, so it cannot check that the database provides what your contract requires. Check that the connection reaches a PostgreSQL server, and that SHOW server_version_num returns its version there.

Point the connection at a PostgreSQL server that reports its version, then run the command again.

### `postgres-capability-flags-removed`

These flags are removed from PostgreSQL contracts. Nothing read them, and no `db.` key replaces them:

- `postgres.orderBy`, `postgres.limit`, `postgres.lateral`, `postgres.jsonAgg` and `postgres.returning`. The `db.lateral`, `db.jsonAgg` and `db.returning` flags, which were `sql.lateral`, `sql.jsonAgg` and `sql.returning`, remain.
- `sql.enums`. MySQL and MariaDB contracts keep it, as `db.enums`.
- `postgres.pgvector.cosine` from `@prisma/orm-extension-pgvector`, `postgres.postgis.geometry` from `@prisma/orm-extension-postgis` and `postgres.paradedb/bm25` from `@prisma/orm-extension-paradedb`.

The `contract-hash-inputs` script removes them from `contract.json`, `contract.d.ts` and each snapshot. Remove them from any contract you build by hand, and from any code or type that names them.

### `postgres-capability-exports-moved`

Change these, if the project has them. `postgresAdapterCapabilities` keeps compiling until Prisma 8.0 removes it:

| Before | After |
| --- | --- |
| `postgresAdapterCapabilities` from `@prisma/orm-target-postgres/adapter/adapter` | Nothing: it is empty. Remove the import and the code that reads it |
| The capabilities that `postgresAdapterCapabilities` listed | `postgres15` to `postgres18` from `@prisma/orm-postgres/contract-builder` or `@prisma/orm-postgres/config`, or the table they are built from, `postgresCapabilitiesByVersion` (one row per version, each a list of keys such as `db.returning`) from `@prisma/orm-target-postgres/target/server-version` |
| `pgVersion` (text) on `PostgresDatabaseSchemaNode` from `@prisma/orm-target-postgres/target/types` | `serverVersionNumber`: the server's `server_version_num` as a number, such as `150004` for 15.4, or `undefined` when it could not be read |

`postgresAdapterCapabilities` is now an empty list: every key in `postgresCapabilitiesByVersion` is a fact about the database, and the target declares those by version. The driver's list, `postgresDriverCapabilities`, `['conn.interactiveTransactions']`, is in `@prisma/orm-target-postgres/driver/capabilities`.

## Stored files carry a format version

### `stored-files-format-version`

Each file Prisma writes into your repository now says which version of its format it is in, so a later release can tell an old file from a new one and refuse a file written by a newer release instead of misreading it. Prisma writes the new form from this release on:

```jsonc
// contract.json, before
{ "schemaVersion": "1", "targetFamily": "sql", ... }
// after
{ "formatVersion": 1, "targetFamily": "sql", ... }

// migration.json and refs/<name>.json, before
{ "from": null, "to": "...", ... }
// after
{ "formatVersion": 1, "from": null, "to": "...", ... }
```

This release, and every release candidate after it up to `8.0.0-rc.29`, still reads a `migration.json` or a ref file a release candidate wrote without it: it converts the file in memory and leaves it on disk as it is, so you need not run this script now for those files. A contract or a migration snapshot a release candidate wrote is different. The contract stores what it requires as `capabilities`, which this release refuses, whatever its format version, with `CONTRACT.VALIDATION_FAILED` and the message "This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED" A snapshot is refused before that check, with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH`, because its storage hash was computed by the old hash rules. The `contract-hash-inputs` step of this release's upgrade instructions fixes both: it rewrites every hash, the contract and every snapshot. A `migration.json` or ref file from the newest release candidate is otherwise read as that release candidate wrote it, and holds this release's hashes once the `contract-hash-inputs` step has run. A file from an earlier release candidate also needs the other upgrade steps of each release since the one that wrote it; the command that reads the file names the step for content it no longer accepts. Later releases, `8.0.0` included, read only files that have it. Without it, `prisma db migrate`, `prisma db update`, `prisma migration plan` and the other commands stop with `CONTRACT.FORMAT_VERSION_MISSING` (for a contract or a snapshot) or `MIGRATION.FORMAT_VERSION_MISSING` (for a `migration.json` or a ref file), naming the file. So does a client given a `contract.json` that lacks it. Run the script before you upgrade past `8.0.0-rc.29`. A contract that Prisma built in memory, by the TypeScript contract builder or by `contractFromJson`, has no format version and needs none.

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script once for each Prisma project folder, the folder that holds a `prisma.config.ts` and the migrations folder it configures, from the folder that holds the skills copy, usually the repository root. Give it the project folder as its one argument, relative to where you run it; without one, it works on the working directory. For a project at the repository root, the argument is `.`; for one in `packages/database`:

```sh
node .agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/stored-files-format-version/stored-files-format-version.ts packages/database
```

Do not give it a folder that holds more than Prisma projects, such as the root of a monorepo whose projects are in packages: it would also reach files that look like Prisma's but are not, such as test fixtures copied from another project. If one of them cannot be read as Prisma's, the script changes no file at all and exits with code 1. The script takes one argument at most, the folder, and no option; given more, it prints its usage line and exits with code 1.

The path names the copy of the `prisma-8` skill in `.agents/skills/`. Put the folder of the newest release's skill in its place, as [Step 0 of the upgrade reference](../../../../references/upgrade-app.md#step-0--read-the-newest-releases-skill) says.

Node 24 or later runs the TypeScript script directly; it needs no `tsx`. It reads and writes files only and needs no database. It walks the folder you gave it, skipping `node_modules`, `dist`, `build`, directories whose name starts with a dot, and, in a git repository, the files and folders git ignores other than a migrations folder and what is in it, and:

- in every contract (any `*.json` file with `targetFamily`, `storage` and `schemaVersion` at the top level: the emitted `contract.json` and each snapshot's), replaces `"schemaVersion": "1"` with `"formatVersion": 1`;
- in every `migration.json` that has an `ops.json` next to it, and every ref file under `<migrations>/<space>/refs/`, adds `"formatVersion": 1` as the first field. `<migrations>` is a folder that holds Prisma's contract snapshot store (a `snapshots` folder with a `<hash>/contract.json` in it) or a migration (a folder with both `migration.json` and `ops.json`), whatever the folder is named, so a migrations folder configured under another name is found too, and another tool's folder named `migrations` is not. A JSON file in any other `refs` folder is a ref when its content is one: a `hash` that is `empty` or a 64-character storage hash, and an `invariants` list of strings. So the refs of a space with no migrations are found even when `migrations/snapshots/` was deleted. Any other JSON file in a `refs` folder is not Prisma's, and the script leaves it alone.

It edits each file in place and keeps the rest of its bytes and layout. It prints each file it changed. A project already in the new form is left unchanged, and the script says nothing changed.

A ref file may have fields a ref does not have, for example a note added by hand. Earlier releases ignored such a field when they read the ref, and dropped it when they wrote the ref again. A ref file with `formatVersion` and such a field is refused, so the script drops the field and lists each field it dropped.

The script says what is wrong with a file and what to do, and exits 1, when it cannot tell the file is one a release of Prisma wrote: a `contract.json`, `migration.json` or ref file it cannot read or parse; a ref file in a migrations folder it recognises without a `hash` or an `invariants` list; a `migration.json` next to an `ops.json` with a field the format does not have or without one it has; a contract with both `formatVersion` and `schemaVersion`; a `contract.json` holding a contract with neither; a contract whose `schemaVersion` is not `"1"`; a stored file whose `formatVersion` is not `1`; a snapshot's `contract.json` that is not a JSON object; and a directory it cannot list. It checks every file before it writes any, so in that case it changes no file: it prints `Changed no file, because:` and one line for each problem. Fix each reported file by hand as the report says, then run the script again.

Outside a migrations folder the script recognises, it cannot tell a broken ref from another tool's file, so it leaves alone, without a report, any file in a `refs` folder that does not have a ref's content. If a command still refuses a ref file after the script ran, that ref was already invalid, and earlier releases refused it too. Restore it from version control, or delete it and set it again with `prisma migration ref set <name> <contract>`.

The script does not follow symbolic links. A link to a folder inside the project that the walk enters, or to a `.json` file in such a folder, leads to files it reaches anyway, and a link to the project folder or a folder above it leads back to the project; the script ignores both. It reports such a link, and exits 1, when it would not handle the target as it would at the link: for example a ref file in a `refs` folder that links to a file elsewhere, which the script finds as a ref only in a `refs` folder. Replace that link with what it points to. A link to a file or folder inside the project that the walk skips, such as one in a folder whose name starts with a dot, is reported like a link outside the project. A link to a file or folder outside the project, such as a migrations folder shared between packages, that holds a stored file the script would change or report is reported, and the script exits 1: run the script on that folder too.

No hash covers the format version: storage hashes, snapshot directory names and each `migrationHash` stay as they are, and no database needs signing again.

Then run the `contract-hash-inputs` script below, and run `prisma contract emit` only after it, as its step 4 says. That emit writes the new form itself.

## A contract's hashes cover only what the contract means

### `contract-hash-inputs`

A contract has three hashes: the storage hash (`storage.storageHash`), which names the database schema the contract describes; the profile hash (`profileHash`); and the execution hash (`execution.executionHash`). Until this release each covered its own section inside a stand-in contract with a fixed `schemaVersion` and blank fields. Now each covers only its own section, and no longer the target or the family. So a project that moves to another target with the same storage, such as from MySQL to MariaDB, keeps its storage hashes, and with them its migrations, snapshots and refs; its profile hash changes where the capabilities differ, as they do from MySQL to MariaDB, and each database is signed again with `prisma db sign`. So every hash in your project changes once, and from `8.0.0` the rules that compute them do not change within the major version.

The storage hash names a contract everywhere Prisma refers to one: the snapshot directories under `migrations/snapshots/<hash>/`, the `from` and `to` of each `migration.json` and the query plans of a data transform in its `ops.json` (and so its `migrationHash`), the `hash` of each ref file, the snapshot imports and hash literals of each `migration.ts`, and the contract signature Prisma writes in each database. All of them must move to the new hashes together.

#### 1. Bring every database to the newest contract first

This is the normal path. The release that upgrades Prisma assumes that every database is at the newest contract, the application's and every extension's.

Before you upgrade Prisma, deploy every pending migration to every database the project uses (development, staging, production and any other) with the release you are on now, application and extension migrations alike. Upgrade each extension to its latest version for that release first, and deploy its migrations too: an extension's version for this release adds no migration. Each database is then at the newest contract, and the upgrade's own release carries no migration, except in the one case step 4 describes. `prisma migration status`, run against a database, lists the migrations still pending in each space.

The upgrade signs each database at the newest contract, which is safe only for a database that is already there. Signing a database that is behind either fails, because its schema does not match, and leaves `db migrate` refusing to run, or, when its pending migrations only drop something or move data, succeeds and marks it as up to date, so those migrations never run. A database that is still behind when the upgrade is deployed is covered in step 5, under "A database that is still behind".

##### Which databases this means

"Every database" is easy to get wrong, because some databases are set up by CI or by a deploy and are not named in the project's config. Before you deploy anything, make a list with the user: each database that a `prisma` command or a Composer deploy touches, grouped by environment, with where its connection string comes from. Look at least for:

- production, and staging or any other environment set up like it;
- development databases, such as a shared development workspace;
- the database of each pull request environment, if pull requests get one. Such an environment is often deployed from the pull request merged with the main branch, so its database moves to this release as soon as the upgrade is merged;
- preview and demo databases;
- databases that CI sets up with `prisma db init` or `prisma db migrate` and keeps between runs, such as a cache of a migrated test database;
- databases that live on developers' machines for a long time, such as a local `prisma dev` or Docker database.

Do step 1 for each database on the list, and step 5 for each one that exists when the upgrade is deployed. For each database you cannot reach, ask the user to check it.

#### 2. Upgrade Prisma and run the script

Upgrade Prisma in a release of its own, with no new migration of your own in it. The script works on files with or without `formatVersion`, and leaves their format as it is, so it does not matter whether you have run the upgrade step for the stored-file format version (`stored-files-format-version`). Commit your work, so the script's changes can be reviewed and undone with git. Then run the script once for each Prisma project folder, the folder that holds a `prisma.config.ts` and the migrations folder it configures, from the folder that holds the skills copy, usually the repository root. Give it the project folder as its one argument, relative to where you run it; without one, it works on the working directory. For a project at the repository root, the argument is `.`; for one in `packages/database`:

```sh
node .agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/contract-hash-inputs/contract-hash-inputs.ts packages/database
```

Do not give it a folder that holds more than Prisma projects, such as the root of a monorepo whose projects are in packages. The script checks every stored file below the folder before it changes anything. A hand-written `migration.json` whose `migrationHash` does not match its migration, or a snapshot with hashes no release wrote, such as in a test fixture written to look like another project, makes it change no file at all and exit with code 1. The script takes one argument at most, the folder, and no option; given more, it prints its usage line and exits with code 1. It skips a file git ignores, such as an emitted `contract.json` the project does not commit; the `prisma contract emit` of step 4 writes that file again.

The path names the copy of the `prisma-8` skill in `.agents/skills/`. Put the folder of the newest release's skill in its place, as [Step 0 of the upgrade reference](../../../../references/upgrade-app.md#step-0--read-the-newest-releases-skill) says.

Node 24 or later runs the TypeScript script directly. It reads and writes files only and needs no database. It walks the folder you gave it, skipping `node_modules`, `dist`, `build`, directories whose name starts with a dot, and, in a git repository, the files and folders git ignores other than a migrations folder and what is in it, and finds the same files the format version script does: every contract (any `*.json` file with `targetFamily` and `storage`, so the emitted `contract.json` and each snapshot), every `migration.json` with an `ops.json` beside it, and every ref file.

First it checks every contract: each stored hash, and each snapshot directory's name, must be the hash the old rules or the new rules give the contract's content. A storage hash that matches neither means the file was edited by hand or comes from another release. The script then changes no file, names each such file, and exits 1. The one exception is a contract that is not a snapshot and whose storage hash no migration, ref or snapshot names, such as a hand-made test fixture: the script leaves that file alone, prints the hashes its content gives, still upgrades the rest of the project, and exits 1. Restore the file from version control, or emit it again if it is the emitted contract (`prisma contract emit` rewrites only the head snapshot of each extension, not the application's snapshots), and run the script again. It does the same for a `migration.json` whose `migrationHash` does not match the migration. An intermediate contract beside a migration's `migration.ts` is left alone the same way, but does not make the script exit 1 and is not to be restored or emitted, as "An intermediate contract" below says. Two kinds of snapshot are accepted although a stored hash does not match. An earlier release may have written a snapshot's profile or execution hash by other rules, and no version of the file has the right one; `prisma db sign <contract reference>` copies a snapshot's profile hash into the database's contract signature, so the script gives such a snapshot the hashes its content gives, before any database is signed, and lists it. And the upgrade steps that renamed MongoDB indexes and field storage names rewrote snapshots in place and kept their storage hashes, because contract signatures, the ledger and migrations name a snapshot by its hash; such a MongoDB snapshot, whose directory name and stored hash agree, takes the new hash of its content, every file that names it follows, and the script lists it.

Then it computes each contract's new hashes and rewrites, keeping every other byte of each file:

- the list of capabilities in every contract, and its type in the `contract.d.ts` beside it, described below;
- the storage, profile and execution hash in every contract, and the same hashes in the `contract.d.ts` beside it;
- the name of each snapshot directory, `snapshots/<old>/` to `snapshots/<new>/`;
- `from` and `to` in every `migration.json`, each old storage hash in the `ops.json` beside it (a data transform's query plans carry the storage hash of the contract they were built for), and its `migrationHash`, which covers both (the rule for the migration hash is unchanged);
- `hash` in every ref file;
- each old storage hash in every `migration.ts`, which names its snapshots in its imports.

A contract stored the capabilities it requires as `capabilities`, each key in the namespace of its vocabulary: `sql.` for a key the SQL targets share, `postgres.` for PostgreSQL's own. This release stores them as `requiredCapabilities`, each key in the namespace of who provides it: `conn.interactiveTransactions` for the connection, and `db.` for every other key, which the database provides. So `sql.returning` becomes `db.returning` and `postgres.distinctOn` becomes `db.distinctOn`. The script renames the field and the keys in every contract and snapshot, and the type of the list in the `contract.d.ts` beside each. A PostgreSQL contract also loses the nine keys the release candidates wrote that nothing reads: `postgres.jsonAgg`, `postgres.lateral`, `postgres.limit`, `postgres.orderBy`, `postgres.returning`, `postgres.paradedb/bm25`, `postgres.pgvector.cosine`, `postgres.postgis.geometry` and `sql.enums`; and any contract loses the keys in a namespace other than `sql` and `postgres`, such as one an extension declared in an earlier release, which nothing reads either. The profile hash it writes covers the renamed list. This release refuses to read a contract that still has `capabilities`, and `prisma contract emit` writes only the head snapshot of each extension again, so the script is the only way to bring the application's snapshots, and an extension's earlier ones, to this release. A contract a development build wrote, with `requiredCapabilities` grouped by provider (`{ "db": { "returning": true } }`), gets the sorted list too, of the keys it sets to `true`; a contract already in the list form keeps it.

It prints each file it rewrote, each directory it renamed, each hash it replaced and each contract whose capabilities it renamed. A snapshot directory's new name may already exist: `prisma contract emit` with this release writes an extension's snapshot under its new hash, for example when you ran it at the end of the format version step. When the contract in that directory gives the same storage hash, the script keeps that directory as it is, removes the old one, and lists both; snapshots are named by storage hash, and two contracts with the same storage share one. Otherwise it changes no file and names both directories. If you ran `prisma contract emit` with this release before the script, and the contract source holds a value the earlier release left out (step 4), the emitted contract's storage hash differs from the new hash of the contract the earlier release wrote, which is the one your databases are at. The script gives every snapshot, migration and ref that named the old hash that new hash, whether or not a snapshot of the contract is left. It leaves the emitted contract as it is and lists it with both hashes, on every run; step 4 says what to do. A second run changes nothing. A run that stops partway, for example on a full disk, leaves each file either as it was or rewritten, and running the script again finishes the upgrade.

The script changes no file at all, names the cause and exits 1 when a link leads to a file or folder that holds stored files and that the walk does not reach: one inside the project where the walk skips, such as a folder whose name starts with a dot, or one outside the project, such as a migrations folder shared between packages; or that the walk reaches but reads as another kind of file, such as a ref in a `refs` folder that links to a file elsewhere; or when a snapshot directory, or the `contract.json` in one, is itself a link, wherever it points, or a folder above it is a link to a place where the snapshot is not under a `snapshots` folder by the same hash, such as a `snapshots` folder linked to a folder with another name, since the script renames each snapshot directory to its new storage hash and through the link it would keep the old name; or when a link outside a snapshot directory points into one, such as a `contract.json` linked to a snapshot's, since after the rename the link would point at nothing. It does the same when a snapshot whose storage hash changes cannot be rewritten without changing other content: migrations and refs would then name a snapshot directory that keeps its old name. Fix the file as the report says and run the script again.

The script exits 1 without changing that file when it cannot finish one:

- A `migration.json` or ref file names a storage hash that no contract or snapshot in the project has, so the script cannot tell its new value. Prisma copies an extension's migrations into `migrations/<extension>/`, without a snapshot of every contract in between. For a migration there, delete its folder: after you upgrade the extension, `prisma contract emit` writes it again from the extension's new version, with the new hashes, and the script accepts it from then on, because those migrations lead to the extension's head, which already has its new hash. Restore anything else from version control, or set a ref again with `prisma migration ref set` after the upgrade.

  This happens in many projects that use an extension, such as pgvector, whose earlier releases shipped migrations the project's snapshots do not cover. The run has then rewritten every other file, often hundreds, and exits with code 1 although it did its work. That exit is expected: delete the folders it names, as above, and go on to step 3 and step 4, whose `prisma contract emit` writes them again.
- A contract file that is not a snapshot, and whose storage hash no migration, ref or snapshot names, such as a hand-made test fixture, has a hash its content does not give. The script leaves it alone and prints the hashes its content gives; set them, or emit it again if Prisma writes it. The rest of the project is still upgraded.
- A `contract.json` has neither `formatVersion` nor `schemaVersion`, so no release of Prisma wrote it. The script leaves it alone.
- A `contract.d.ts` names a hash that is not one of its contract's. Emit the contract again with `prisma contract emit` (or, for a snapshot, restore both files from version control) and run the script again.
- A contract's capabilities cannot be renamed: two old keys become one key with different values (such as `sql.distinctOn: false` beside `postgres.distinctOn: true`, which both become `db.distinctOn`), the file has both `capabilities` and `requiredCapabilities`, `requiredCapabilities` is neither a list of strings nor an object, or a `sql` or `postgres` namespace of `capabilities`, or a provider of a grouped `requiredCapabilities`, is not an object. The script changes no file and names the contract and the reason. Emit the contract again with `prisma contract emit` if Prisma writes it, or fix the file by hand (for a snapshot, keep one value per key and one of the two fields), and run the script again.
- A contract's `execution.mutations.defaults` refs still have the keys `table` and `column`, which 8.0.0-rc.13 renamed to `entry` and `field`. When the contract is a snapshot, or a migration, ref or snapshot names its storage hash, the script changes no file, exits 1, and names the contract and its refs under "Changed no file, because:". For such a contract under a `migrations` folder, run the command the message gives from the project root. It runs the script of the 8.0.0-rc.12 to 8.0.0-rc.13 step `execution-ref-entry-field` from the same skill copy, which renames the keys in every contract under `migrations/`: `node <skill>/upgrading/app/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/scripts/execution-ref-entry-field/rename-execution-ref-keys.ts`, where `<skill>` is the folder of the `prisma-8` skill copy, such as `.agents/skills/prisma-8`. For any other such contract, emit it again with `prisma contract emit`, as that step says. Then run this script again. A contract with such refs that nothing names, and that is not a snapshot, does not stop the run: an intermediate contract is listed as one, as below, and any other, such as a hand-made test fixture, is listed under "Left unchanged:" and makes the script exit 1. Emit that one again if Prisma writes it, or rename the keys by hand.

An intermediate contract is a contract emitted into a migration's directory, such as `intermediate.json`, that its `migration.ts` imports to type the queries of a data migration against a state between its two contracts. When its stored hashes are the ones the earlier release gave its content, the script rewrites it like any other contract. When they are not, for example because a release before 8.0.0-rc.25 emitted it, or it was edited by hand, or when its execution default refs still have the keys from before 8.0.0-rc.13, the script leaves it alone and lists it last, under "Intermediate contracts, left as they are". Such a file does not make the script exit with code 1: when it is all that is left, the script exits with code 0, and a second run lists it again and still exits with code 0. Leave such a file as it is, and do not set its hashes. It keeps its old `capabilities`, so running that `migration.ts` again would fail with `CONTRACT.VALIDATION_FAILED`. The file is read only when that `migration.ts` runs, and after this upgrade you do not run it again (see "Do not run a planned `migration.ts` again" below). The script takes a contract for an intermediate one only when its directory also holds the migration's `migration.json`, `ops.json` and `migration.ts`. A contract with wrong hashes elsewhere, whose storage hash nothing names, is listed under "Left unchanged:" as in the list above, and makes the script exit with code 1. A contract with wrong hashes whose storage hash a migration, ref or snapshot names, in a migration's directory or not, stops the run as described above.

#### 3. Upgrade every extension with Prisma

An extension package bundles a contract and migrations with its hashes, and this release checks them when it loads the extension. An extension built for an earlier release fails to load with `MIGRATION.DESCRIPTOR_HEAD_HASH_MISMATCH`, whose message names the extension. Upgrade each extension to its version for this release in the same change. Its migrations that are already in your databases come with it, renamed to the new hashes; step 1 already applied them.

#### 4. Emit the contract and commit

Run `prisma contract emit` and commit the result with the script's changes. It writes the emitted contract, with the storage and execution hashes the script wrote, and the files Prisma keeps for each extension under `migrations/<extension>/`. It also replaces the snapshot of each extension's head, under `migrations/snapshots/<hash>/`, with the extension's contract as this release builds it: the storage hash stays, and the required capabilities and the profile hash may change. That is expected; commit it. The profile hash covers the contract's `requiredCapabilities`. For a PostgreSQL contract, `contract emit` writes the list the contract gives in `requiredCapabilities`. A PostgreSQL contract that gives none is covered by this guide's PostgreSQL capability entries, from `postgres-contract-lists-required-capabilities` on: under the PostgreSQL `defineConfig` it requires the newest supported version's list and the driver's, with a warning, but a `prismaContract` or `prisma7Contract` source under the core `defineConfig` gets no list at all. For other databases it takes them from the target and the adapter. When this release writes the same capabilities as your release did, the emitted contract keeps the profile hash the script wrote. When it writes different ones, the emitted contract has this release's list and the profile hash of that list. That happens for every contract that now requires `conn.interactiveTransactions`, which no release candidate's contract listed: every MySQL, MariaDB and SQLite contract, and a PostgreSQL contract whose list spreads `postgresDriver` or that takes the default. It happens too for a PostgreSQL list that differs from what the release candidate wrote. That is expected: step 5 signs each database with the emitted contract.

##### When the emitted contract gets a different storage hash

The earlier release left out almost every `false`, `[]` and `{}` in the storage section when it wrote `contract.json`. This release keeps every such value except the defaults each family names as the same as leaving the value out, such as an index's `unique: false`. The values the earlier release left out and this release keeps include a PostgreSQL index's options, a type's parameters, a value set member that is an object (such as `{ "round": false }`), the entries an extension pack adds to storage, a MongoDB index's partial filter expression, a MongoDB collation's `backwards: false` and `normalization: false`, a MongoDB collection's storage engine and clustered index options, and a MongoDB validator's `additionalItems: false`. For example, an index with the options `{ fastupdate: false }` was written with the options `{}`, and its migration created the index without `fastupdate = false`. This release keeps those values. If your contract source holds one, the script gives the stored contract, without the value, its new hash, and `prisma contract emit` then writes the value back and a different storage hash. To tell, compare the emitted contract's `storageHash` with the new hash the script printed for it under "Storage hashes (old -> new)", or, if you ran `prisma contract emit` before the script, read the list of such contracts that the script prints; `git diff` on `contract.json` also shows the value restored. The same happens to a default generator's parameters, but they are in the execution section, not in storage: `prisma contract emit` writes such a value back and gives the contract a new execution hash, which no database or migration checks, so it needs no migration. After `prisma contract emit`, the file may also list a table's foreign keys and a collection's MongoDB indexes in a new order, which changes no hash; only the `storageHash` comparison tells whether the hash changed.

The emitted contract then truly differs from your databases, which were built without the value, so this is the one case where the release that upgrades Prisma carries a migration. Plan it with `prisma migration plan` and review it: it applies the value to the database for the first time. The planner cannot plan every such change. For a change to an index's options, such as `fastupdate`, `prisma migration plan` stops with `MIGRATION.PLANNING_FAILED` and advises `migration new`, so write that migration by hand:

1. Run `prisma migration new --name <name>`. It writes a migration from the contract the `db` ref names, which the script rewrote, to the emitted contract. Where there is no `db` ref, add `--from <hash>`, with the new hash the script printed for the `to` of your last migration.
2. In the new `migration.ts`, import `rawSql` from `@prisma/orm-postgres/migration`, beside `Migration` and `MigrationCLI`, and return one operation that runs the `ALTER INDEX … SET (…)` statement. Name the index as the emitted `contract.json` does, in its `name`. For the `fastupdate` example:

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

3. Run `node <migration directory>/migration.ts`. It writes the migration's `ops.json` and its hash into `migration.json`.

Each database is then at the contract the script's hashes name, which is the `to` of the migration before the new one, not at the emitted contract. So in step 5 sign each database at that migration's directory name, `prisma db sign --no-advance-ref <migration directory name>`, for example `prisma db sign --no-advance-ref 20261128T0807_add_post_meta` (with `--force` where the change policy permits only migrations), and then `prisma db migrate` applies the new migration. This is the route under "A database that is still behind" in step 5, with the directory name of your last migration before the new one.

##### Do not run a planned `migration.ts` again

Running a migration's `migration.ts` writes its `ops.json` and the `migrationHash` in its `migration.json`. This release can write other checks into `ops.json` than the release that planned the migration, such as new prechecks and postchecks. So after this upgrade, running a `migration.ts` that an earlier release planned changes its `ops.json` and its `migrationHash`, and the migration is no longer the one every database applied in step 1. Do not run a planned `migration.ts` again: after step 1, a database has applied every one in the project. The one `migration.ts` this upgrade runs is a new one you write in the step above, which no database has applied yet.

The scripts change planned `migration.ts` files without running them: `contract-hash-inputs` rewrites the hashes in each, and `facade-paths-an-application-uses` may rewrite an import. Neither changes what the migration does, and the migration's hash does not cover `migration.ts`.

Some projects have a CI check that runs each `migration.ts` a pull request changes and fails when the files it writes differ from the committed ones. On the upgrade's pull request that check runs every planned `migration.ts`, because the script changed each one, and it fails. Make an exception for that one pull request, for example by skipping the check on it, and keep the check for later pull requests. Tell the user before you change CI.

#### 5. Sign every database in that release's deploy

Each database records the storage and profile hash of the contract it was last moved to, in its contract signature. That is the old hash, so each database must be signed with this release. `db sign` checks that the database's schema matches the contract and then writes the new hashes into the signature; it changes no table.

In the deploy of the release that upgrades Prisma, run these two lines, in place of `prisma db migrate`, against every database that existed before that deploy. In a deploy script, guard the first line as "Sign only a database that still needs it" below shows.

```sh
prisma db sign --no-advance-ref
prisma db migrate
```

If step 4 gave the release a migration, name the directory of the migration before it in the first line, as step 4 says.

`--no-advance-ref` keeps `db sign` from moving the `db` ref of each space it signs to the contract it signs, which would write `migrations/<space>/refs/db.json` and a snapshot into the checkout the deploy runs from. `db migrate` then advances `db` by its own rule, as in every deploy: not when the CLI detects CI, and not with `--db` (`db-init-db-update-ref-rule`). A deploy that must write no ref, run where CI is not detected, passes `--no-advance-ref` to `db migrate` too.

A database whose change policy permits only migrations, usually production, refuses `db sign` with "This database's change policy permits only migrations". For it, the first line is `prisma db sign --no-advance-ref --force`. `--force` overrides only the change policy's refusal: `db sign` changes no schema, still checks that the database matches the contract of the application and of each extension before it writes a signature, and leaves the database's policies as they were.

##### Sign only a database that still needs it

A deploy script runs on every deploy, and it may also create databases. So guard the `db sign` line: let it run only against a database that a release candidate signed, and not against a database the deploy creates or one this release already signed. Do not leave the bare line in the deploy for someone to remove later. If it is forgotten, a later deploy signs the newest contract over a database that a pending migration has not reached yet, which either fails or marks that migration as applied, so it never runs.

`prisma db verify --signature-only --json` tells the cases apart. It exits with a code other than 0 for every database that is not yet signed with this release, whatever the reason, so read the output, not the exit code. It writes one JSON object per line.

On PostgreSQL and SQLite, it stops against a database a release candidate signed with the code `CONTRACT.PRISMA_SPACE_BEHIND` and, in the error's `meta`, `"situation":"releaseCandidateSchema"`, because Prisma's own tables have not moved yet. Sign when the output has that situation. Match the situation and not the code alone: the code has other situations too, where signing would be wrong.

```sh
verify=$(prisma db verify --signature-only --json || true)
case "$verify" in
  *'"situation":"releaseCandidateSchema"'*) prisma db sign --no-advance-ref ;;
esac
prisma db migrate
```

On MySQL, MariaDB and MongoDB, Prisma's tables do not move, and `db verify` reports a database a release candidate signed with `CONTRACT.SIGNATURE_MISMATCH`. That code also comes back for a database that a pending migration has not reached, so match the hash the database is signed with instead. That is the old storage hash of the contract every database is at after step 1: the `to` of the application's last migration before the script rewrote it, which `git diff` on that `migration.json` shows, and which the script printed under "Storage hashes (old -> new)" beside the new one; in a project with no migrations, take the line whose new hash is the `storageHash` in `contract.json`. The output names the database's hash, so sign when it contains the old one:

```sh
old=<the old storage hash>
verify=$(prisma db verify --signature-only --json || true)
case "$verify" in
  *"\"$old\""*) prisma db sign --no-advance-ref ;;
esac
prisma db migrate
```

In both forms, add to each command the options the deploy gives `prisma db migrate`, such as `--db` and `--config`, and add `--force` to `db sign` where the database's change policy permits only migrations. If step 4 gave the release a migration, name the directory of the migration before it in the `db sign` line, as step 4 says.

The guard relies on step 1: every database that existed before the deploy is at the newest contract. A database that is still behind needs the route under "A database that is still behind" below, run by hand; leave it out of the deploy until then.

On PostgreSQL and SQLite the guard matches only until Prisma's tables have moved. If a command of this release that changes the database already ran against it, for example a first deploy that stopped after `db migrate` moved the tables, or a `db sign` refused by the change policy, which moves the tables before it checks the policy, the guard no longer signs, and `prisma db migrate` stops with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. Sign that database by hand with `prisma db sign --no-advance-ref` (with `--force` where its change policy permits only migrations; if step 4 gave the release a migration, name the directory of the migration before it, as step 4 says), then run the deploy again.

After the deploy, `prisma db verify --signature-only` passes against every database on your list, because each signature then holds the emitted contract's storage and profile hash. Once every database on the list is signed, remove the guard, and later deploys run `prisma db migrate` alone. Until then it is safe to keep: it signs no database that this release signed or created.

##### A database created during or after the deploy

A database created during or after the deploy, such as a preview or test database, has no signature. `db verify` reports it with `CONTRACT.SIGNATURE_MISSING`, the guard leaves it alone, and `prisma db migrate` sets it up and signs it. Do not run `db sign` on it: it checks the contract against the empty database, which does not match, and exits with code 4, which stops a deploy script before `db migrate` runs.

The guard tells such a database from one that existed before the deploy because no database that existed before the deploy lacks a signature: the release you are on writes one with every `db migrate`, `db init`, `db update` and `db sign`, and step 1 ran `db migrate` against every database. A database that has tables but no signature is one no Prisma 8 command has set up, such as a database from before Prisma 8. The guard would treat it as new, and `db migrate` would apply every migration to it from the first. If the user names such a database, stop and tell them that this step does not cover it, and leave it out of the deploy until it is set up for Prisma 8.

What `db migrate` writes into the new signature depends on how it is run. Without `--to`, or with `--to @contract`, it signs the emitted contract, with the storage and profile hash in `contract.json`. With `--to <ref>`, as every Composer deploy runs it, it signs the contract the ref names, with the hashes in that contract's snapshot under `migrations/snapshots/`. The script gave each snapshot the profile hash of the capabilities the snapshot lists, which are your earlier release's, and `prisma contract emit` of `8.0.0-rc.26` does not change the application's snapshots. So with `8.0.0-rc.26`, a new database migrated with `--to <ref>` is signed with the earlier release's profile hash. `prisma db verify` then fails with `CONTRACT.SIGNATURE_MISMATCH`, "The database is signed for other capabilities", and the client logs a `CONTRACT.SIGNATURE_MISMATCH` warning on its first query, though queries run.

From `8.0.0-rc.27`, `prisma contract emit` also brings the application's snapshot up to date when its storage hash is the emitted contract's (a ref that names an older contract still has that contract's old profile hash): it writes the emitted contract's required capabilities and profile hash into that snapshot's `contract.json` and `contract.d.ts`, and says so. It writes the snapshot's `contract.d.ts` again from its `contract.json`, so a diff of that file can show the whole file as changed. Its `contract.json` changes only in the profile hash and the required capabilities; its `contract.d.ts` is what this release writes for that `contract.json`, which for a snapshot an earlier release wrote can differ in other declarations too. Type-check the project after the emit. So:

- Run this upgrade with `8.0.0-rc.27` or later installed, as step 2 of the order at the top of this guide says, so that step 4's `prisma contract emit` is that release's.
- A project that upgraded with `8.0.0-rc.26` installed: after upgrading to `8.0.0-rc.27` or later, run `prisma contract emit` and commit the snapshot it rewrites. Then run `prisma db sign --no-advance-ref` against each database created since the upgrade, with `--force` where its change policy permits only migrations. `prisma db verify` then passes against it.

##### When CI deploys on every merge

With the guard, the deploy of the release that upgrades Prisma signs, which is the safe moment, and this section does not apply. It is for a deploy with no `db sign` line, where a person signs by hand: for example because the role the deploy runs as may not sign, or because someone runs the read-only checks of `prisma-tables-move-to-prisma-schema` first. When CI deploys the main branch on every merge, follow this order for each database the deploy migrates:

1. Merge the upgrade. Merge nothing else until the last step.
2. Let the deploy run. Its `prisma db migrate` stops with `MIGRATION.SIGNATURE_NOT_IN_GRAPH` and applies no migration; on PostgreSQL and SQLite it has first moved Prisma's own tables. The deploy stops there, and the application already running keeps serving.
3. Sign the database: `prisma db sign --no-advance-ref`, with `--force` where its change policy permits only migrations. If step 4 gave the release a migration, name the directory of the migration before it, as step 4 says, so that `db migrate` then applies that migration.
4. Run the deploy again.

Do not sign before the merge. Until the upgrade is merged, any other merge deploys the earlier release, and that release does not work against a database this release signed. On PostgreSQL and SQLite its `prisma db migrate` does not see the tables `db sign` moved, creates new, empty ones and applies every migration again (`prisma-tables-move-to-prisma-schema`). On MySQL, MariaDB and MongoDB it finds a signature that none of its migrations leads to, and stops.

##### Read-only checks in CI during the switch

Some projects run a command that only reads the database on every pull request, such as `prisma migration status --to <ref>` against production. Expect it to fail while the project switches to this release:

- Until a database is signed with this release, this release's read commands do not recognise how it is signed. On PostgreSQL and SQLite they stop with `CONTRACT.PRISMA_SPACE_BEHIND`, because Prisma's own tables have not moved yet; on MySQL, MariaDB and MongoDB, `migration status` warns with `MIGRATION.SIGNATURE_NOT_IN_GRAPH` and exits 0, which fails a check that reads the warning. So the check fails on the upgrade's own pull request.
- Once the database is signed, a pull request whose branch is still on the earlier release runs that release's command. On PostgreSQL and SQLite it does not find the signature where that release looks for it; on MySQL, MariaDB and MongoDB it finds a signature none of its migrations leads to. So the check fails the other way, on every open pull request that has not merged the upgrade yet.

Make such a check non-blocking for the length of the switch: from the upgrade's pull request until every open pull request has merged the main branch with the upgrade in it. Then make it blocking again. Tell the user before you change CI.

##### A database that is still behind

A database that did not get every migration before the upgrade is behind the newest contract. If at least one of the application's migrations, and none of an extension's, is pending on it, sign it at the contract it is at instead, then let `db migrate` apply the rest:

```sh
prisma db sign --no-advance-ref <migration directory name>
prisma db migrate
```

Add `--force` to the first line where the change policy permits only migrations. `db sign` takes the directory name of a migration as its contract and signs the contract that migration leads to; `db migrate` then applies the migrations after it. Give its name, for example `prisma db sign --no-advance-ref 20261128T0807_add_post_meta`. A path to the directory, such as `migrations/app/20261128T0807_add_post_meta`, works too (`contract-argument-one-parser`).

The directory must be that of the migration that brought the database to the contract it is at, usually the last one it applied. On PostgreSQL, a database a release candidate set up keeps Prisma's own tables in the schema `prisma_contract`, and until a command that changes the database has moved them to `prisma` (see `prisma-tables-move-to-prisma-schema`), `migration status` and `migration log` stop with `CONTRACT.PRISMA_SPACE_BEHIND`. Run `prisma db migrate` once first: it moves Prisma's tables, then stops with `MIGRATION.SIGNATURE_NOT_IN_GRAPH` and changes nothing else. From `8.0.0-rc.28`, when the database's ledger shows that an earlier release migrated it, that error says so and points to this step; it prints no command. Whatever that error advises, sign the database as this section says. To find the directory, run two commands against the database:

- `prisma migration status` warns "The database's contract signature <hash> is not in the on-disk migration graph". That hash, shortened, is the contract the database is at, under the old hash rules.
- `prisma migration log` lists the migrations the database applied, oldest first, each with its directory name and the contracts it moved the database from and to, under the old hashes and shortened to their first 7 characters. It shows a Space column only when more than one space has run migrations on the database; without it, every row is the application's. Take the directory of the last application row whose second hash is the first 7 characters of the signature's.

If that directory is the application's last migration, the one whose `migration.json` has as its `to` the `storageHash` in the emitted `contract.json`, nothing is pending on the database and it is not behind. Sign it with the two lines at the top of this step, which sign the emitted contract, and not at that directory. Signing it at the directory can give the signature the wrong profile hash, with `8.0.0-rc.26`'s `prisma contract emit`, when step 4 changed the contract's required capabilities. The script gave each snapshot the profile hash of the capabilities that snapshot lists, which are your earlier release's, while step 4 wrote this release's list, and its profile hash, into the emitted contract. `prisma db verify` then fails with `CONTRACT.SIGNATURE_MISMATCH`, "Contract profileHash does not match the database's contract signature", and `prisma db migrate` says "Already up to date" and leaves the signature as it is, because it has nothing to apply. When at least one migration is pending, `db migrate` applies it and writes the hashes of the contract it migrates to into the signature: the emitted contract's without `--to` or with `--to @contract`, and the snapshot's with `--to <ref>`, which match the emitted contract's once `prisma contract emit` of `8.0.0-rc.27` or later has run (see "A database created during or after the deploy"). So the route ends with both hashes right.

To put right a database signed at a directory with nothing pending, run `prisma db sign --no-advance-ref` against it (with `--force` where the change policy permits only migrations). It signs the emitted contract and writes its profile hash into the signature. `prisma db verify` then passes.

If no application row ends at the signature's hash, the database was moved at some point by `prisma db update` or `prisma db sign`, and its ledger of applied migrations does not show the contract it is at. Do not guess a directory: `db sign` ignores tables and columns the contract does not have, so it accepts a migration the database has already moved past, and `db migrate` then runs migrations the database already has.

The route does not apply when an extension's migrations are pending on the database. Whatever contract you name for the application, `db sign` signs each extension at its newest contract, so that extension's pending migrations either make the signature fail or never run. To check after the upgrade that no extension is behind, look at each extension's rows in `prisma migration log`: the last one must end at the first 7 characters of the old hash that the script's output, under "Storage hashes (old -> new)", maps to the hash in `migrations/<extension>/refs/head.json`. Before the upgrade, `prisma migration status` lists the pending migrations of each space directly. Bring such a database, and one whose ledger does not show its contract, to the newest contract with the release you were on before the upgrade, as step 1 says, then sign it with the two lines above. A database whose change policy permits `db update`, such as a development database, can instead be brought to the newest contract with `prisma db update`, which does not run the migrations' data transforms.

##### If you skip signing

The database stays usable, but the commands that compare it with the project see a contract they do not know:

- `prisma db migrate` stops before it applies any migration, with `MIGRATION.SIGNATURE_NOT_IN_GRAPH` (on PostgreSQL it has first moved Prisma's own tables, as `prisma-tables-move-to-prisma-schema` describes): "The database is at a contract that is not in the migration graph". From `8.0.0-rc.28`, when the ledger shows an earlier release migrated the database, the error says so and points to this step. Whatever it advises, such as `prisma db update`, authoring migrations or installing a version of an extension, sign the database as this step says.
- `prisma migration status` warns with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`: "Database was updated outside the migration system".
- `prisma db verify` fails with `CONTRACT.SIGNATURE_MISMATCH`: "The database is signed with a different contract".
- At runtime, queries still run. A SQL client logs one `CONTRACT.SIGNATURE_MISMATCH` warning, to the console unless the application passes its own `log` (`default-logger-console`); a MongoDB client does not check the signature.

##### What `migration status` shows afterwards

After the upgrade, `prisma migration status` shows none of the migrations applied before it as applied. The database's ledger records each applied migration by its `migrationHash`, the ledger keeps the old values, and the script gave every migration a new one. `prisma migration log` likewise lists the earlier migrations with their old hashes. No command decides anything from the ledger: `db migrate` decides what to apply from the contract signature, which `db sign` moved to the new hash. The ledger is otherwise read only to explain a signature that is outside the migration graph, should that happen later. Migrations applied after the upgrade show as applied.

## A `__proto__` key in a generated `migration.ts`

### `migration-ts-proto-key-computed`

A plan can hold a value with a `__proto__` key, for example a JSON column default. The previous release wrote that key into `migration.ts` as `__proto__:`, with or without quotes. In an object literal JavaScript reads that as the prototype of the object, not as a key. Applying the planned migration worked, because `migration plan` writes `ops.json` itself. Running `migration.ts` to regenerate `ops.json` did not: for a JSON default it failed with `CONTRACT.DEFAULT_INVALID`.

`migration plan` now writes the key as `['__proto__']:`, and a newly planned migration needs no edit. A `migration.ts` that an earlier release generated does not change by itself. In each file the detection matches, rewrite the key before you run the file again. After this upgrade, that is only a migration no database has applied yet, such as one planned with the earlier release on a branch that is merged later: do not run a `migration.ts` that a database has applied (`contract-hash-inputs`, under "Do not run a planned `migration.ts` again").

```ts
// before
lit({ __proto__: { x: 1 }, a: 2 })
// after
lit({ ['__proto__']: { x: 1 }, a: 2 })
```

## Prisma's own tables are in the `prisma` schema

Prisma 8 keeps a few tables of its own in your PostgreSQL database. The release candidates kept three, in a schema named `prisma_contract`:

- `marker` recorded which contract (the description of your data model that Prisma emits as `contract.json`) the database was last brought to, once for each contract space. A contract space is a set of tables with its own contract and migrations: the application's own, and one for each extension that brings tables, such as pgvector. From `8.0.0-rc.25` on, the application's row could also hold the database's policies, under its `meta` column.
- `ledger` records each migration applied.
- `contract` holds the contract of each migration.

They are now in a schema named `prisma`, and `marker` is replaced by two tables:

- `prisma.signatures` has one row for each contract space, with the columns `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at`. `signed_at` is the release candidates' `updated_at`. The columns `contract_json`, `canonical_version`, `app_tag` and `meta` are gone.
- `prisma.config` has at most one row, for the whole database. Its `policies` column holds the change policy and the data protection policy, in the form a ref's `policies` declares them, with every setting filled in. No row means the default policies.

`prisma.ledger` and `prisma.contract` are unchanged.

Prisma now creates and updates these tables with migrations of its own, which it applies before anything else. You run no extra command for this, and these migrations are not listed with your own.

### `prisma-tables-move-to-prisma-schema`

#### What the database needs

The first command that changes the database, `prisma db init`, `prisma db update`, `prisma db migrate` or `prisma db sign`, run with the new release, brings Prisma's tables up to date before it reads anything else. On a database a release candidate set up, it renames the schema `prisma_contract` to `prisma`. Then it copies each row of `marker` into `signatures`, copies the policies on the application's row, when it has them, into `config`, and drops `marker`. Everything Prisma recorded is kept; any other key a project wrote into `meta` is not. Renaming a schema changes only PostgreSQL's catalogue, so it is instant however large the tables are, and `marker` has only one row for each contract space.

For each database the project deploys to (development, staging, production), run the command the project already uses to change it, `prisma db migrate`, `prisma db update` or `prisma db sign`, once with the new release. Do this before the application on the new release is deployed against that database.

#### Move every tool that changes the database to this release at once

Once a database has been brought up to date, a release candidate's `prisma db migrate`, or any other of its commands that change a database, does not see the records Prisma keeps in `prisma`. It creates a new, empty `prisma_contract` schema, concludes that no migration was ever applied, and applies every migration again from the beginning. Operations whose result already holds are skipped. A data migration, or raw SQL with no check that its result already holds, runs again on live data.

So every service, deploy script and continuous-integration pipeline that changes the database must move to this release together, and from then on only the new release runs migrations against it. Tell the user this before the first database is brought up to date, and list every place in the project that runs a `prisma` command against a database.

The command renames the schema first, before its own checks. So a command that the database's change policy then refuses, such as `prisma db update` on a database whose policy permits only `db migrate`, or a command the user cancels at a prompt, has still renamed the schema. This is harmless: the rename and the move change only Prisma's own tables, keep every record, and are what the next command would do anyway. The command reads the policies it checks from `prisma.config`, after the move.

Commands that only read the database do not rename anything: `prisma db verify`, `prisma migration status`, `prisma migration log`, `prisma db migrate --show` and a dry run of a command. Pointed at a database that still has `prisma_contract`, they stop with `CONTRACT.PRISMA_SPACE_BEHIND`, which says that the records Prisma keeps for itself are not up to date with the installed release of Prisma. It tells the user to run the command the project already uses to change its database: `prisma db migrate` in a project that applies migrations, `prisma db update` in one that changes its database with `db update`, or `prisma db sign` in one that only signs it. Each brings the records up to date before it does its usual work, so `prisma db migrate` also applies the pending migrations. This includes `prisma db verify --schema-only`. Run that command, then run the read again.

The application's check when the client is first used does not stop queries. On such a database it logs a warning with the same code, summary and advice, and runs the query. It logs the warning to the console, or to the `log` the application passes (`default-logger-console`).

#### When the command stops

The command checks the following before it renames, and stops without changing anything if one of them fails.

**The role that runs it does not own the schema and its tables.** PostgreSQL lets a role rename a schema only if it has the privileges of the schema's owner and the CREATE privilege on the database. Later releases of Prisma change these tables with migrations of their own, such as one that adds a column, and this release drops `marker` after moving its rows; PostgreSQL lets a role alter or drop a table only if it has the privileges of the table's owner. So the command checks these privileges before it renames, though creating tables never needed either. If an administrator role created `prisma_contract` or its tables and the role that runs migrations only has grants on them, the command stops with `MIGRATION.PRECHECK_FAILED` and says that the role that runs it must have the privileges of the role that owns `prisma_contract`, or of the role that owns one of its tables. These queries name the owners:

```sql
SELECT nspowner::regrole FROM pg_namespace WHERE nspname = 'prisma_contract';
SELECT relname, relowner::regrole FROM pg_class WHERE relnamespace = to_regnamespace('prisma_contract') AND relkind = 'r';
```

Give the schema and its three tables to the role that runs migrations, then run the command as usual. This needs a person with the administrator role, so ask the user first:

```sql
ALTER SCHEMA "prisma_contract" OWNER TO <migrating role>;
ALTER TABLE "prisma_contract"."marker" OWNER TO <migrating role>;
ALTER TABLE "prisma_contract"."ledger" OWNER TO <migrating role>;
ALTER TABLE "prisma_contract"."contract" OWNER TO <migrating role>;
```

Running the command once as the role that owns them also works, but the schema and tables then stay owned by that role, so every later release whose migrations change Prisma's tables needs that role again. Prefer giving them to the role that runs migrations.

**The role that runs it does not have the CREATE privilege on the database.** The command stops with `MIGRATION.PRECHECK_FAILED` and says that the role that runs it must have the CREATE privilege on the database. This can happen even when the role owns `prisma_contract`. Ask the user whether to grant it, or to run the command once as a role that has it and also owns the schema and its tables. Only the rename needs it:

```sql
GRANT CREATE ON DATABASE <database> TO <migrating role>;
```

**Another object depends on `prisma_contract.marker`.** The command drops `marker` once its rows are moved, and PostgreSQL does not drop a table that a view, a function, a foreign key or another object depends on. The command stops with `MIGRATION.PRECHECK_FAILED` and changes nothing. Its message says that no object outside `prisma_contract.marker` may depend on it, then names each object with its schema, for example "In this database, those objects are view public.marker_view." A function that takes or returns `marker` rows, including an array of them, counts too. Show them to the user and ask whether to drop them; once the command has run, create each again over `prisma.signatures`, or `prisma.config` for the policies.

**Row-level security is forced on `prisma_contract.marker`.** Row-level security hides rows from a read without an error, so the copy would move only the rows the role may see and the drop would lose the rest. When it applies to the role that runs the command, which for the table's owner means it is forced, the command stops with `MIGRATION.PRECHECK_FAILED` and changes nothing. The role reaches this check only once it owns the schema and its tables, because the ownership checks run first, so it can turn forced row-level security off itself. Ask the user whether to turn it off with `ALTER TABLE "prisma_contract"."marker" NO FORCE ROW LEVEL SECURITY`, or to run the command once as a role that bypasses row-level security and also owns the schema and its tables. A role that bypasses row-level security but owns neither is stopped by the ownership checks instead.

**A schema named `prisma` already exists and holds something other than Prisma's own tables.** The project may have a schema of its own named `prisma`, for example because its contract declares a namespace `prisma`. This release keeps Prisma's own tables in `prisma` and never mixes them with a project's own objects, so the command checks, whether `prisma_contract` exists or not, that `prisma` is Prisma's. It is when its table `signatures` has the columns every release of Prisma 8 reads, `space`, `core_hash`, `profile_hash` and `invariants`, so a database a later release of Prisma 8 has already changed passes. Otherwise `prisma` may hold only Prisma's own tables, each with exactly the columns this release gives it: `signatures`, `config`, `ledger` and `contract`, and a release candidate's `marker` while its rows wait to be moved. Their indexes, constraints and the sequence behind `ledger.id` belong to them. Anything else, of any kind, counts: a table, view, sequence, function or type of the project's own, or a table with one of those names in another form. The check reads PostgreSQL's catalogue, so it finds every object whatever the role's privileges on it. When it fails, the command stops with `MIGRATION.PRECHECK_FAILED` and changes nothing, on a new database as on one a release candidate set up. Its summary names what it found, for example `Schema "prisma" holds table prisma.users and view prisma.emails, which Prisma did not create.` The explanation starts with `Schema "prisma" must hold nothing but Prisma's own tables` and ends by naming each object again, for example `In this database, those objects are table prisma.users and view prisma.emails.`

This is the project's own schema, not Prisma's records. Stop and tell the user that this release keeps Prisma's own tables in a schema named `prisma`, so the project's schema needs another name. If the project's contract, or the contract of an extension it uses, declares the namespace `prisma`, do not rename the schema by hand: follow `rename-a-namespace-named-prisma` below instead. What counts is the contract the database is at, even if the contract source has changed since. Otherwise, with the user's approval, rename it:

```sql
ALTER SCHEMA "prisma" RENAME TO <other schema>;
```

Then change the project's code, grants and scripts that name it. Then run the command again: no schema named `prisma` exists any more, so it creates `prisma`, or renames `prisma_contract` to it on a database a release candidate set up. If the user would rather keep only some of the objects, move each of those to another schema instead (for example `ALTER TABLE "prisma"."<table>" SET SCHEMA <other schema>`, `ALTER FUNCTION "prisma"."<function>"(<argument types>) SET SCHEMA <other schema>` or `ALTER TYPE "prisma"."<type>" SET SCHEMA <other schema>`) and drop the rest, with the user's approval.

If the objects it names include a table named `signatures`, `config`, `marker`, `ledger` or `contract`, do not drop or change it before you know what it holds: it is in a form Prisma does not give it, so it is either the project's own table or Prisma's records from something other than this release. List the tables in each schema, as described below, and stop and ask the user.

**The role that runs it may not create tables in an empty `prisma`.** The project or its provisioning code may have created an empty `prisma` ahead of the upgrade, for example an administrator who creates every schema and grants the role that runs migrations `USAGE` and `CREATE` on it. On a new database, the command keeps Prisma's tables in such a `prisma`, and the role need not own the schema: the tables it creates are its own, which is what later releases need to change them. Without `USAGE` and `CREATE` on `prisma`, the command stops with `MIGRATION.PRECHECK_FAILED`, changes nothing, and says so. Ask the user whether to grant them, or to drop the empty schema:

```sql
GRANT USAGE, CREATE ON SCHEMA "prisma" TO <migrating role>;
-- or
DROP SCHEMA "prisma";
```

On a database a release candidate set up, the command instead drops the empty `prisma` and renames `prisma_contract` to it. Dropping a schema needs the privileges of its owner, so there the command stops, changes nothing, and says that the role must have the privileges of the role that owns `prisma`. Ask the user whether to give the empty schema to the role that runs migrations with `ALTER SCHEMA "prisma" OWNER TO <migrating role>`, or to drop it.

On a database a release candidate set up, the command drops an empty `prisma` before the rename, with a plain `DROP SCHEMA "prisma"`. Any grants and default privileges set on that empty `prisma` go with it; the renamed schema keeps the grants of `prisma_contract`. So apply changes to provisioning code that name `prisma` after the first command has run against the database, or apply them again then.

**`prisma_contract` exists and `prisma` holds Prisma's own tables too.** Prisma does not choose between the two schemas. The command stops with `MIGRATION.PRECHECK_FAILED`, changes nothing, and its explanation starts with `Schema "prisma" must be empty while schema "prisma_contract" exists.` Do not drop either schema before you know which holds the records. First list the tables in each:

```sql
SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('prisma_contract', 'prisma') AND c.relkind IN ('r', 'p', 'f', 'v', 'm') ORDER BY 1, 2;
```

This reads the catalogue, so it lists every table, partitioned table, foreign table and view whatever the role's privileges on it. Then count the rows of `marker`, `signatures` and `ledger` in each schema that has them. If the role may not read one of them, ask the user to run the count as a role that may. Stop and ask the user, because a schema that is dropped loses its rows.

**`prisma_contract` holds something other than the release candidates' tables.** The command renames `prisma_contract` to `prisma`, which holds only Prisma's own tables, so it first checks that `prisma_contract` holds nothing but the tables `marker`, `ledger` and `contract`, with their sequences (such as the one behind `ledger.id`), indexes and constraints. These three are Prisma's tables whatever columns the project added to them, such as an audit column on `ledger`: the checks of their columns accept extra columns, and the command renames `ledger` and `contract` and keeps them with those columns. `marker` is different, as the next paragraph says. A view, table, function or other object the project put there, such as a report over `prisma_contract.ledger`, stops the command with `MIGRATION.PRECHECK_FAILED` before anything changes. Its summary names each object, for example `Schema "prisma_contract" holds view prisma_contract.migrations_by_space, which Prisma did not create.` Show them to the user and ask whether to move each to a schema of the project's own, for example `ALTER VIEW "prisma_contract"."migrations_by_space" SET SCHEMA <other schema>`, or to drop it. A view moved that way still reads Prisma's tables after the rename, since PostgreSQL follows the table, not its name. Never drop or move `marker`, `ledger` or `contract` to get past this check: they hold Prisma's records, and the check never names them.

**The project added a column to `prisma_contract.marker`.** The command copies the rows of `marker` into `signatures` and `config`, which keep only some of its columns, and then drops it, so the data in a column the project added would be lost. So before anything changes, the command checks that `marker` has no columns but the release candidates' (`space`, `core_hash`, `profile_hash`, `contract_json`, `canonical_version`, `updated_at`, `app_tag`, `meta` and `invariants`), and stops with `MIGRATION.PRECHECK_FAILED` otherwise. Its summary names each added column, for example `Table "prisma_contract"."marker" has column note, which Prisma did not create and does not keep.` Show it to the user and ask where its data should go. Copy it to a table of the project's own, for example `CREATE TABLE <table> AS SELECT "space", <column> FROM "prisma_contract"."marker"`, then drop the column with `ALTER TABLE "prisma_contract"."marker" DROP COLUMN <column>`, and run the command again. Drop the column only once the user has agreed, since dropping it loses its data.

For the checks that name objects they found, the command's summary names them, as above. Every check points to these instructions. For every other check, the command's summary is `The records Prisma keeps for itself in this database could not be brought up to date`, and its explanation is the check that failed.

**A table in `prisma_contract` is in a form from before the release candidates.** Prisma checks the columns of each of its tables. A database set up by a `0.x` release can have tables in an older form, and those forms are not migrated. The command stops with an error that names the table and the column it expected. Stop and tell the user. Prisma's tables in such a database cannot be kept, but the application's own tables can. First list everything in `prisma_contract` and show it to the user:

```sql
SELECT pg_describe_object(classid, objid, objsubid) FROM pg_depend
WHERE refclassid = 'pg_namespace'::regclass AND refobjid = to_regnamespace('prisma_contract') AND deptype = 'n';
```

The list also shows `sequence prisma_contract.ledger_id_seq`, which belongs to the `ledger` table and is dropped with it. If it holds anything other than Prisma's tables `marker`, `ledger` and `contract` and that sequence, ask the user whether to move each such object to another schema or drop it, and do neither without their approval. Then, after a backup and with the user's approval, drop Prisma's tables and the schema without `CASCADE`:

```sql
DROP TABLE IF EXISTS "prisma_contract"."marker", "prisma_contract"."ledger", "prisma_contract"."contract";
DROP SCHEMA "prisma_contract";
```

Without `CASCADE`, PostgreSQL refuses and names the object when something outside the schema, such as a view, a foreign key or a function, depends on one of these tables, or when the schema still holds something else. Show that error to the user and ask what to do; do not add `CASCADE`, which drops those objects too. Then run `prisma db sign`, which checks that the database matches the contract and records it in a new `prisma.signatures`. The history of applied migrations in the old `ledger` is lost. No release before the release candidates recorded policies, so the database keeps the default policies it had.

**A table in `prisma` is not in the form this release creates.** Prisma reads and writes its tables only in the form it creates. A table of one of its names in `prisma` in another form is named by the check that `prisma` holds only Prisma's own tables, described above: for example the project keeps a table of its own named `signatures`, `config`, `marker`, `ledger` or `contract` in a schema of its own named `prisma`. Stop and tell the user. Do not drop or change the table without asking. If it is the project's own table, it can be moved to another schema with `ALTER TABLE "prisma"."<table>" SET SCHEMA <other schema>`, after which the command can run again; the project's code that names it must then name the other schema.

#### Check each database before the deploy

The checks above run in the deploy of the upgrade, and several need an administrator to fix. Find them before that deploy. Run these read-only queries against each PostgreSQL database, connected as the role that will run the deploy's `prisma` commands. Queries 1 to 6 each mirror one check of the command, and return a row only when that check would stop it. Query 7 is different: it lists a schema named `prisma` and what it holds, which is not by itself a problem. A database with no `prisma_contract` returns no row from the queries that name it; the command creates `prisma` there.

```sql
-- 1. The role lacks the privileges of the owner of prisma_contract or of one of its tables
SELECT 'schema prisma_contract' AS object, nspowner::regrole AS owner FROM pg_namespace
WHERE nspname = 'prisma_contract' AND NOT pg_has_role(current_user, nspowner, 'USAGE')
  AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
UNION ALL
SELECT 'table prisma_contract.' || relname, relowner::regrole FROM pg_class
WHERE relnamespace = to_regnamespace('prisma_contract') AND relname IN ('marker', 'ledger', 'contract')
  AND NOT pg_has_role(current_user, relowner, 'USAGE')
  AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user);

-- 2. The role lacks the CREATE privilege on the database, which renaming prisma_contract needs
SELECT 'no CREATE on the database' AS problem
WHERE to_regnamespace('prisma_contract') IS NOT NULL
  AND NOT has_database_privilege(current_database(), 'CREATE')
  AND NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user);

-- 3. prisma_contract holds something other than the tables marker, ledger and contract and the sequences their columns own
SELECT pg_describe_object(d.classid, d.objid, d.objsubid) AS object FROM pg_depend d
WHERE d.refclassid = 'pg_namespace'::regclass AND d.refobjid = to_regnamespace('prisma_contract') AND d.deptype = 'n'
  AND NOT (d.classid = 'pg_class'::regclass AND d.objid IN (
    SELECT c.oid FROM pg_class c
    WHERE c.relnamespace = to_regnamespace('prisma_contract') AND c.relkind = 'r'
      AND c.relname IN ('marker', 'ledger', 'contract')
    UNION ALL
    SELECT dep.objid FROM pg_depend dep JOIN pg_class t ON t.oid = dep.refobjid
    WHERE dep.classid = 'pg_class'::regclass AND dep.refclassid = 'pg_class'::regclass
      AND dep.deptype IN ('a', 'i') AND t.relnamespace = to_regnamespace('prisma_contract')));

-- 4. An object outside marker depends on it, on its row type or on the array of its row type
SELECT DISTINCT pg_describe_object(d.classid, d.objid, d.objsubid) AS object
FROM pg_depend d
JOIN pg_class c ON c.oid = to_regclass('prisma_contract.marker')
JOIN pg_type t ON t.oid = c.reltype
WHERE d.deptype = 'n'
  AND ((d.refclassid = 'pg_class'::regclass AND d.refobjid = c.oid)
    OR (d.refclassid = 'pg_type'::regclass AND d.refobjid IN (c.reltype, t.typarray)))
  AND NOT (d.classid = 'pg_class'::regclass AND d.objid = c.oid);

-- 5. Row-level security can hide rows of marker from the role
SELECT relname FROM pg_class
WHERE oid = to_regclass('prisma_contract.marker') AND relrowsecurity
  AND (relforcerowsecurity OR NOT pg_has_role(current_user, relowner, 'USAGE'))
  AND NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user);

-- 6. marker has a column the project added
SELECT attname FROM pg_attribute
WHERE attrelid = to_regclass('prisma_contract.marker') AND attnum > 0 AND NOT attisdropped
  AND attname NOT IN ('space', 'core_hash', 'profile_hash', 'contract_json', 'canonical_version', 'updated_at', 'app_tag', 'meta', 'invariants');

-- 7. A schema named prisma exists, and what it holds
SELECT n.nspname, pg_describe_object(d.classid, d.objid, d.objsubid) AS object
FROM pg_namespace n LEFT JOIN pg_depend d
  ON d.refclassid = 'pg_namespace'::regclass AND d.refobjid = n.oid AND d.deptype = 'n'
WHERE n.nspname = 'prisma';
```

What to do with each result:

- Queries 1 to 6: each row is a check that stops the command. Fix it as the paragraph above on that check says, then run the query again.
- Query 7 is different: a row is not by itself a problem. A row whose `object` is empty means an empty `prisma` schema. On a new database the command keeps Prisma's tables in it, if the role has `USAGE` and `CREATE` on it; on a database a release candidate set up, the command drops it before the rename, if the role has the privileges of its owner. Rows that name objects mean `prisma` holds something, and the paragraph on a schema named `prisma` that already exists says when that stops the command. Read those paragraphs and decide with the user. Do not drop or rename a `prisma` schema that the project or its provisioning code created on purpose, and never drop one that holds anything, without the user's approval.

On SQLite, check each database for what `sqlite-prisma-tables-renamed` lists: a view or trigger that names `_prisma_marker` or `_prisma_ledger`, a foreign key to either, a column the project added to either, and an object named `prisma_signatures`, `prisma_config` or `prisma_ledger`. `sqlite3 <database file> .schema` prints all of them.

#### After the database is brought up to date

A release candidate's application pointed at the database finds no contract signature in `prisma_contract` and keeps running, so instances of the old application that run during a deploy keep working. It logs a warning about the missing signature only when the application gives its client a `log`.

A release candidate's command-line tool must not be used against the database again. As the section on moving every tool at once says, it creates a new `prisma_contract` schema beside `prisma`, writes its records there, and applies every migration again; the new release neither reads those records nor reports them. Its `prisma db verify` reports that the database is not signed and suggests `prisma db sign`, which would also write into a new `prisma_contract`.

If a release candidate's tool may have run against the database after it was brought up to date, check whether a `prisma_contract` schema exists again:

```sql
SELECT count(*) FROM pg_namespace WHERE nspname = 'prisma_contract';
```

If it does, the older tool ran migrations against the database from the beginning. List what it recorded:

```sql
SELECT space, migration_name, destination_core_hash FROM prisma_contract.ledger ORDER BY id;
```

Compare each row with `prisma.ledger` by space and `destination_core_hash`, not by migration name. A database first set up by `prisma db init` has a ledger row with an empty `migration_name` for the contract `db init` reached, so a migration that leads to the same contract has a name only in `prisma_contract`.

- A row whose destination is also a destination in `prisma.ledger` for the same space is a migration the older tool ran again. Its operations whose result already held were skipped, but its data migrations, and raw SQL with no such check, ran a second time.
- A row whose destination is not in `prisma.ledger` is a migration only the older tool applied, and it is not in the new release's history.

Stop and tell the user what you found before dropping anything.

### `name-the-prisma-schema`

PostgreSQL keeps grants when a schema is renamed, so roles that were granted privileges on the schema `prisma_contract` or on its `ledger` and `contract` tables keep them. Grants on `prisma_contract.marker` do not carry over: the table is dropped once its rows are moved, and `prisma.signatures` and `prisma.config` are new tables, which only their owner and superusers may read, unless default privileges for the role that runs the command (`ALTER DEFAULT PRIVILEGES`) grant more. Anything that names the schema or the `marker` table in its own text still names the old one.

Search the project for `prisma_contract`, outside `node_modules` and build output. Look in particular at:

- SQL files the project runs itself.
- Migrations: do not edit a migration that has been planned. Its hash covers its SQL, so an edited migration fails to load with `MIGRATION.HASH_MISMATCH`. A migration that names `prisma_contract` and has already been applied to every database needs no change. If one will still run on a database that has not applied it, stop and tell the user: from this release it fails there, because the schema it names no longer exists, and the user decides how to replace it.
- Scripts that drop or reset the database, such as a `drop-db` or `reset` script, and test helpers that reset the database between tests.
- Infrastructure code that grants privileges, such as Terraform, Pulumi, Helm charts or SQL run by a provisioning step.
- Monitoring and alerting queries.
- Row-level-security setup.

Replace `prisma_contract` with `prisma` in each of these, except planned migrations, which stay as they are. `prisma` needs no quotes in SQL. Where one of them names the `marker` table, name the table that now holds what it uses:

- The contract a space was signed with, its hashes and its invariants: `prisma.signatures`, which has the columns `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at`. Use `signed_at` where it used `updated_at`. The columns `contract_json`, `canonical_version`, `app_tag` and `meta` are gone, and nothing replaces the first three.
- The change policy and the data protection policy, which it read from `meta` on the application's row (`meta -> 'policies'`): the `policies` column of `prisma.config`, which has at most one row. No row means the default policies.

The application's role reads `prisma.signatures` when the client is first used, to check which contract the database was signed with. It does not read `prisma.config`. Without `SELECT` on `prisma.signatures`, that check cannot read which contract the database was signed with, and queries still run. It logs a warning, to the console unless the application passes its own `log`: `CONTRACT.SIGNATURE_MISSING` ("Contract signature not found in database"), because Prisma looks for the table in `information_schema.tables`, which lists only tables the role has a privilege on. A client created with `verifyContractSignature: false` makes no such check.

A role that runs Prisma's commands may read more. `prisma db migrate`, `db migrate --show`, `db update` and `db sign` read the policies from `prisma.config`, so a role that runs them needs `SELECT` on `prisma.signatures` and on `prisma.config`. Without `SELECT` on `prisma.config`, the command stops with `CONTRACT.DATABASE_POLICIES_READ_FAILED` and names `prisma.config`; it never reads the default policies in their place. It stops the same way when row-level security applies to the role on `prisma.config`, because a row that row-level security hides cannot be told apart from no row. `prisma migration status` reports the same code as a warning and still gives its report. `prisma db verify` does not read the policies, so it needs `SELECT` on `prisma.signatures` only.

A role that owns these tables needs no grant. The role that ran the first command of this release against the database owns `prisma.signatures` and `prisma.config`, so an application that connects as that role, as a default Supabase project does with `postgres`, needs nothing. Only an application that connects as another role needs the grant.

For example, for the application's role, `app`:

```sql
-- Before
GRANT USAGE ON SCHEMA prisma_contract TO app;
GRANT SELECT ON prisma_contract.marker TO app;

-- After
GRANT USAGE ON SCHEMA prisma TO app;
GRANT SELECT ON prisma.signatures TO app;
```

Apply a change like this to each database after the first command of the new release has run against it: before that, `prisma` and its new tables do not exist, and the grants on the schema `prisma_contract` carry over in the rename anyway. The grant on `signatures` is needed from the moment that command has run, so apply it right after it, before the application on the new release is deployed. Do not make provisioning code create `prisma` ahead of the upgrade to make such a grant succeed; the command drops an empty `prisma` before the rename, with its grants.

A script that drops Prisma's tables to reset a database should drop `prisma`. If it also runs against databases that have not been brought up to date yet, keep a second statement that drops `prisma_contract`:

```ts
await client.query('DROP SCHEMA IF EXISTS prisma CASCADE');
await client.query('DROP SCHEMA IF EXISTS prisma_contract CASCADE');
```

A test that creates Prisma's tables by hand must create them in `prisma`.

Prisma Studio reads the `ledger` and `contract` tables for its Migrations view. Studio 0.37.0 is the first version that reads them from `prisma`: versions before 0.36.0 read them from `prisma_contract`, and 0.36.0 reads them from `_prisma`, a schema no release of Prisma uses. So once the database has been brought up to date, the Migrations view of an earlier Studio is empty. Where the project depends on `@prisma/studio-core`, upgrade it to 0.37.0 or later. If the user runs Studio some other way, tell them an empty Migrations view means their Studio is older than 0.37.0, and that the records are still in `prisma.ledger` and `prisma.contract`.

### `rename-a-namespace-named-prisma`

On PostgreSQL, each namespace of the project's contract is a schema in the database. The schemas `prisma` and `prisma_contract` are reserved for Prisma's own tables: this release keeps them in `prisma`, and the release candidates kept them in `prisma_contract`. So the project's contract may not declare a namespace whose schema has either name. `prisma migration plan`, `prisma db init` and `prisma db update` refuse such a contract with `MIGRATION.PLANNING_FAILED`, and `prisma db migrate` refuses a migration that leads to one with `MIGRATION.CONTRACT_SPACE_VIOLATION`. Both say, for example, `Namespace "prisma" of this contract is the schema "prisma", which is reserved for Prisma's own tables.` Neither changes the database. `prisma contract emit` does not refuse the contract.

Look in the contract source for a namespace named `prisma` or `prisma_contract`: `namespace prisma {` in a `.prisma` file, or, for a TypeScript contract, a namespace with either id in the emitted `contract.json` under `storage.namespaces`. Look in the contract of each extension the project uses too. If one declares such a namespace, stop and tell the user: the extension's author must rename it in a release. What counts for a database is the contract it is at, even if the contract source has changed since: before the upgrade, `SELECT core_hash FROM prisma_contract.marker WHERE space = 'app'` gives its hash, and `migrations/snapshots/<that hash>/contract.json` is the contract, when the project has migrations. If the upgrade has already begun, look in the commit before it, because the upgrade renames these folders; the query still works on a database whose first command stopped at this check. If only that contract declares the namespace, set the source's later changes aside, put the contract source back to that contract, and make those changes again after step 4. They need a migration of their own: plan it, and deploy it to every database with the release the project is on, before step 5, because the release that upgrades Prisma carries no new migration of the application. A project without migrations runs `prisma db update` again for them, also before step 5. If its file is missing and you cannot tell what it declares, stop and ask the user. If no contract declares one, this section does not apply; for a schema `prisma` that the project made without a contract, see "A schema named `prisma` already exists" under [When the command stops](#when-the-command-stops).

If one is named `prisma_contract`, stop and tell the user. In a database a release candidate set up, that schema also holds Prisma's own records, so it must not be renamed, by hand or with a migration. The user decides which schema each of the project's tables moves to. The steps below are not for this case.

If one is named `prisma`, stop and tell the user that the namespace and the schema need another name, and ask which. Tell them too that the running application stops finding its tables once the schema is renamed, until its version with the new name is deployed. The first command of this release stops, before it changes anything, while the project's schema is named `prisma`. So rename the schema before the upgrade, with the release the project is on, and not by hand: a schema renamed by hand leaves the application's contract signature at a contract whose tables no longer exist. With the user's approval:

1. If the upgrade has already begun, return the project to the commit before it, with the packages it had, and run steps 2 to 4 there. First check every database a command of the new release has run against, even one that failed or was refused, unless it stopped at this check: such a command may already have moved Prisma's own tables. If a database has a table `prisma.signatures` with all of the columns `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at`, they have moved: stop and tell the user, because the earlier release must not be used against that database again. It would apply every migration again. A table `prisma.signatures` that lacks one of these columns is the project's own, even if it has a column `core_hash`.
2. Rename the namespace in the contract source, change the application code, grants and scripts that name the schema, but no planned migration, and run `prisma contract emit`.
3. Run `prisma migration plan --rename prisma:<new name>`. Read the migration: it must rename the schema (`ALTER SCHEMA … RENAME TO`). If it drops a table or creates a new one instead, stop and tell the user, since applying it would lose the tables' data.
4. Apply it to every database the project deploys to with `prisma db migrate`. A project that changes its databases with `db update` and has no migrations first runs `prisma db update --rename prisma:<new name> --dry-run` against each database, which prints the plan and changes nothing. Read it the same way: it must rename the schema, and drop or create no table. Then run the command without `--dry-run`.
5. Upgrade, following "Order of the steps" from its step 2. If the project has migrations and a database may ever be set up from empty, plan a baseline right after that order's step 5 has emitted the contract: `prisma migration plan --from @empty --name baseline`. This release creates its own tables in `prisma` before the project's migrations run, so an older migration that creates the project's tables there cannot run on a new database; `db migrate` takes the shortest path from the empty contract, which is the baseline. The baseline is the one new migration the upgrade then carries, and a database that already exists does not run it.

A database that records no contract signature for the contract that declares the namespace may have its schema renamed by hand instead, with `ALTER SCHEMA "prisma" RENAME TO <new name>`. Before the upgrade, `SELECT space, core_hash FROM prisma_contract.marker` lists the signatures; the project's own contract is the space `app`. If that table does not exist, the database records none. The rename alone does not make such a database ready for this upgrade: when it records no signature for the project's own contract but holds tables that contract describes, no Prisma 8 command has set it up, and `db migrate` would apply every migration to it from the first. Stop and tell the user, and leave it out of the deploy until it is set up for Prisma 8.

The baseline provides no invariants. If the ref a new database is migrated to requires invariants, `db migrate` keeps to the older path, which cannot run there; stop and tell the user, who decides how the project's history should provide those invariants without it.

## The marker table is split into signatures and config

### `marker-table-is-signatures`

The change `prisma-tables-move-to-prisma-schema` describes the whole upgrade, including how the first command moves the rows. This entry covers only text in the project that names the marker table.

Search the project for `prisma.marker` and `prisma_contract.marker`, also written with quoted names (`"prisma"."marker"`, `"prisma_contract"."marker"`), outside `node_modules`, build output and planned migrations, and for docs that describe "the marker table". Also search for SQL that names `marker` without a schema, in code that sets `search_path` to include `prisma_contract`: such a query reads the same table when no schema earlier in that `search_path` has a `marker` of its own (check that before rewriting it; if one does, the query is the project's, and stays), and fails once Prisma's is dropped; changing `search_path` does not help, since `prisma` has no `marker` either. This upgrade does not edit planned migrations: a migration's hash covers its SQL, and a migration a database has already applied must stay as it ran. Search them too, for the same names, but only to read. A planned migration that names the marker table follows the rule `prisma-tables-move-to-prisma-schema` gives for one that names `prisma_contract`: if it has already been applied to every database it needs no change; if it will still run on a database that has not applied it, stop and tell the user that from this release it fails there, because the table it names no longer exists, and the user decides how to replace it. In each of the other matches:

- Where it reads which contract a space was signed with, its hashes or its invariants, name `prisma.signatures`. Use `signed_at` where it used `updated_at`. The columns `contract_json`, `canonical_version`, `app_tag` and `meta` are gone.
- Where it reads the policies from `meta -> 'policies'` on the application's row, read the `policies` column of `prisma.config`, which has at most one row.

`prisma.signatures` also has a row for the space `_prisma`, the contract space of Prisma's own tables. A query or a doc that lists every space should leave it out or say it is there. For example:

```sql
-- Before
select space, core_hash, invariants from prisma_contract.marker order by space;

-- After
select space, core_hash, invariants from prisma.signatures where space <> '_prisma' order by space;
```

## Prisma's own tables on SQLite have new names

### `sqlite-prisma-tables-renamed`

Every service and pipeline that changes a SQLite database must move to this release at the same time. Once this release has moved a database's tables, a release candidate's command-line tool no longer finds them, concludes the database was never migrated, and applies every migration again from the beginning.

Search the project for `_prisma_marker` and `_prisma_ledger`, outside `node_modules`, build output and planned migrations. Search planned migrations too, but only to read: a migration's hash covers its SQL, so this upgrade does not edit them. If a planned migration that names one of these tables will still run on a database that has not applied it, stop and tell the user that from this release it fails there, because the table no longer exists; the user decides how to replace it. In each other match:

- Where it reads which contract a space was signed with, its hashes or its invariants, name `prisma_signatures`. Use `signed_at` where it used `updated_at`. The columns `contract_json`, `canonical_version`, `app_tag` and `meta` are gone.
- Where it reads the policies from `meta` on the application's row (`json_extract(meta, '$.policies')`), read the `policies` column of `prisma_config`.
- Where it reads the ledger, name `prisma_ledger`. Its columns `contract_json_before` and `contract_json_after` are gone; no release wrote them.

`prisma_signatures` and `prisma_ledger` also have rows for the space `_prisma`, the contract space of Prisma's own tables. A query or a doc that lists every space should leave it out or say it is there. For example:

```sql
-- Before
SELECT space, core_hash FROM _prisma_marker ORDER BY space;

-- After
SELECT space, core_hash FROM prisma_signatures WHERE space <> '_prisma' ORDER BY space;
```

While `_prisma_marker` or `_prisma_ledger` exists, a view or trigger that names it, even in a string, or a project table with a foreign key to it, stops the first command before anything changes, and the message names each one. Remove such a foreign key by rebuilding the table without it. Drop it, run the command, then create it again over the new tables. Once the old tables are gone, such a view stops nothing.

A column a project added to `_prisma_marker` or `_prisma_ledger`, generated or not, also stops the first command, and the message names it, because the command drops those tables. Copy its data to a table of the project's own, drop the column with `ALTER TABLE "<table>" DROP COLUMN <column>`, then run the command again.

The first command also stops on an object that takes one of Prisma's table names, `prisma_signatures`, `prisma_config` or `prisma_ledger`, in any letter case:

- An index or view of one of these names always stops it. SQLite cannot rename an index or a view: drop it and create it again under another name.
- A project table of one of these names stops it, unless Prisma can take it as its own. Prisma takes a table whose columns are exactly Prisma's, with Prisma's types and nullability. Once `prisma_signatures` has the four columns every release reads (`space`, `core_hash`, `profile_hash`, `invariants`), it also takes all three tables with extra columns, because a later release may have added them; each table must still have every one of Prisma's columns, with Prisma's types and nullability. For example, a `prisma_config` with columns `id`, `policies` and `theme` stops the command on a database without Prisma's tables but is taken once `prisma_signatures` is Prisma's, while a `prisma_ledger` that lacks `operations`, or whose `operations` is not `TEXT NOT NULL`, always stops it. To rename a project's table, follow the steps below.
- The planner refuses a contract that declares a table of one of these names.

**Renaming a project's own table of one of Prisma's names.** A table no model maps to, one the application creates and uses itself, is renamed by hand: `ALTER TABLE "<table>" RENAME TO <other name>`, then change the code that names it. The steps below are for a table a model maps to. What counts is the contract the database is at, even if the contract source has changed since: before the upgrade, `SELECT core_hash FROM _prisma_marker WHERE space = 'app'` gives its hash, and `migrations/snapshots/<that hash>/contract.json` is the contract, when the project has migrations. If the upgrade has already begun, look in the commit before it, because the upgrade renames these folders; the query still works on a database whose first command stopped at this check. If only that contract maps a model to the table, set the source's later changes aside, put the contract source back to that contract, and make those changes again after step 4. They need a migration of their own: plan it, and deploy it to every database with the release the project is on, before step 5, because the release that upgrades Prisma carries no new migration of the application. A project without migrations runs `prisma db update` again for them, also before step 5. If its file is missing and you cannot tell what it maps, stop and ask the user. If the contract of an extension maps a model to the table, stop and tell the user: the extension's author must rename it in a release. The first command stops before it changes anything, so each database is still as the release the project used before left it. Rename the table with that release, through a migration, and not by hand: a table renamed by hand leaves the application's contract signature at a contract whose table no longer exists, and only `db sign` could move it, which a database whose change policy permits only migrations refuses. A database that records no contract signature for that contract may have its table renamed by hand instead. Before the upgrade, `SELECT space, core_hash FROM _prisma_marker` lists the signatures; the project's own contract is the space `app`. If that table does not exist, the database records none. The rename alone does not make such a database ready for this upgrade: when it records no signature for the project's own contract but holds tables that contract describes, no Prisma 8 command has set it up, and `db migrate` would apply every migration to it from the first. Stop and tell the user, and leave it out of the deploy until it is set up for Prisma 8.

Ask the user which name to use, and tell them that the running application stops finding the table once it is renamed, until its version with the new name is deployed. With their approval:

1. If the upgrade has already begun, return the project to the commit before it, with the packages it had, and run steps 2 to 4 there. First check every database a command of the new release has run against, even one that failed or was refused, unless it stopped at this check: such a command may already have moved Prisma's own tables. If a database has a table `prisma_signatures` with all of the columns `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at`, they have moved: stop and tell the user, because the earlier release must not be used against that database again. It would apply every migration again. A table `prisma_signatures` that lacks one of these columns is the project's own, even if it has a column `core_hash`.
2. Map the model to another table name in the contract, and emit the contract.
3. Run `prisma migration plan`. Read the migration: it must rename the table (`ALTER TABLE … RENAME TO`). If it drops the table or creates a new one instead, stop and tell the user, since applying it would lose the table's data.
4. Apply it to every database the project deploys to with `prisma db migrate`, which a database whose change policy permits only migrations accepts. A project that changes its databases with `db update` and has no migrations first runs `prisma db update --dry-run` against each database, which prints the plan and changes nothing. Read it the same way: it must rename the table, and not drop it or create a new one. Then run `prisma db update`.
5. Upgrade, following "Order of the steps" from its step 2. If the project has migrations and a database may ever be set up from empty, plan a baseline right after that order's step 5 has emitted the contract: `prisma migration plan --from @empty --name baseline`. This release creates `prisma_signatures`, `prisma_config` and `prisma_ledger` before the project's migrations run, so an older migration that creates a table of one of those names would stop on a new database; `db migrate` takes the shortest path from the empty contract, which is the baseline. The baseline is the one new migration the upgrade then carries, and a database that already exists does not run it.

The baseline provides no invariants. If the ref a new database is migrated to requires invariants, `db migrate` keeps to the older path, which stops on the migration that creates the table; stop and tell the user, who decides how the project's history should provide those invariants without that migration.

## `db init` and `db update` advance the `db` ref by the same rule as `db migrate`

### `db-init-db-update-ref-rule`

`prisma db init` and `prisma db update` now advance refs by the rule `prisma db migrate` follows. Without `--advance-ref`, they no longer advance the `db` ref when the CLI detects CI, and say so with `MIGRATION.REF_NOT_ADVANCED_IN_CI`; they still advance nothing with `--db`. Both take the new `--no-advance-ref`, which a pipeline passes to write no ref and silence the notice. A ref they cannot write is now a warning and the command exits 0, which matters to a script that checks their exit code. A pipeline or script that runs `db init` or `db update` from the config in CI and needs `migrations/app/refs/db.json` written passes `--advance-ref db`. Without a ref they also store no snapshot of the contract they applied, so a pipeline that later runs `db update` with statements such as `--rename` passes `--advance-ref <name>` on the earlier run. The detection finds `db init` and `db update` commands that pass `--advance-ref`, and those that pass neither `--db` nor `--no-advance-ref`, including a Dockerfile's exec form, a YAML list and a command split with a backslash between `db` and the command; it reads the flags only up to the end of that command on its line (a `;`, `&`, `|` or an unescaped quote, so a command in a JSON string is read alone, and an exec form such as `["prisma","db","update","--db","$URL"]` matches even with `--db`); check each against the cases below, and look for others in files it does not search.

`prisma db init` and `prisma db update` move the `db` ref to the contract the database is at only when the connection comes from `db.connection` in `prisma.config.ts` and the CLI does not detect CI, as `prisma db migrate` does. Unless the `CI` environment variable is `false`, which turns detection off whatever else is set, the CLI detects CI when `CI` is set or when a variable that CI services set is present, such as `BUILD_NUMBER`, `BUILD_ID` or `GITHUB_ACTIONS`. When CI detection is what stops the advance, the command says so with `MIGRATION.REF_NOT_ADVANCED_IN_CI`, in one line: `Ref db not advanced because CI was detected. Silence this warning with --no-advance-ref.` `prisma db migrate` prints the same line; its notice used to be several lines long with next actions, so a script or test that matched that text matches the code `MIGRATION.REF_NOT_ADVANCED_IN_CI` instead.

| Situation | Before | Now |
| --- | --- | --- |
| Connection from `prisma.config.ts`, CI not detected | `db` | `db` |
| Connection from `prisma.config.ts`, CI detected | `db` | None, and the run says so |
| `--db <url>` | None | None |
| `--advance-ref <name>` | `<name>` | `<name>`, in every case above |
| `--no-advance-ref` | Not accepted | None, and no notice |
| `--dry-run` in CI, connection from the config, with neither `--advance-ref` nor `--no-advance-ref` | Reports `db` as `plannedAdvanceRef` | Reports none, and says an apply would not advance one |

Change the commands the project runs:

- Where `db init` or `db update` runs from the config in a CI job and a later step needs the `db` ref, for example a job that commits `migrations/app/refs/db.json` or runs `migration plan` from it, add `--advance-ref db`.

  ```bash
  # Before
  prisma db update
  # After, in CI, when the job needs the db ref
  prisma db update --advance-ref db
  ```

- Where a pipeline runs `db update` with statements such as `--rename` against a database an earlier `db init` or `db update` in CI moved, give that earlier run `--advance-ref <name>`. A ref is how those commands store the snapshot of the contract they applied, and `db update` reads that snapshot to resolve the statements; without it, it fails with `MIGRATION.STATEMENT_ORIGIN_UNKNOWN`.
- Where `db init` or `db update` runs from the config in a pipeline that does not need the ref, add `--no-advance-ref`, which writes no ref and silences the notice.
- On a development machine where the notice appears, a variable in the shell, or in a `.env` file that `prisma.config.ts` loads, made the CLI detect CI. Unset it, or set `CI=false`.

A ref that `db init` or `db update` cannot write, for example on a read-only filesystem, is now a warning, `MIGRATION.REF_NOT_WRITTEN`, and the command exits 0. Before, the command failed after the database had changed. A script that checked the exit code to detect that failure reads the warning from the `--json` result's diagnostics instead. The warning's next action is the command it prints: `migration ref set <name> <hash>` when a migration on disk ends at the contract the database is at and its snapshot is stored, and otherwise the run's command with `--advance-ref <name>` and without its statements (`--rename`, `--delete`, `--allow`), which applies nothing if the contract has not changed since and writes the ref. Run the printed command, not the original one: a `db update` with statements fails when run again as typed.

## One parser reads a contract argument on every command

### `contract-argument-one-parser`

Many commands take a contract as an argument: a hash, a hash prefix, a ref name, a migration directory name, `<dir>^` for the contract a migration starts from, or a reserved word, `@empty`, `@db` or `@contract`. Each command used to read the argument with code of its own. They now share one parser. Two things that failed now work:

- A path to a migration directory, such as `migrations/app/20261130T1230_init`, works wherever the directory's name does. It is resolved against the folder the command runs in, and must name a folder directly inside the space's migrations folder.
- `migration new --from` takes everything `migration plan --from` takes, `@empty` included.

Search the project's scripts, CI files and docs for `migration new --from`, for `@db` or `@contract` passed to `migration ref set`, `migration plan --from` or `--to`, and for code that matches on the error codes below. Change each as this table says:

| Command and argument | Before | Now |
| --- | --- | --- |
| `migration new --from` with a hash prefix shorter than six characters | Accepted | `MIGRATION.REF_NOT_FOUND`. Write six characters or more |
| `migration new --from ""` in a project with migrations | Matched every migration | `MIGRATION.REF_INVALID_FORMAT` |
| `migration new --from` with an unknown name, prefix or path | `MIGRATION.HASH_NOT_IN_GRAPH` | `MIGRATION.REF_NOT_FOUND`. A full hash no migration records stays `MIGRATION.HASH_NOT_IN_GRAPH` |
| `migration new --from` with a prefix that matches several contracts | Looked only at contracts a migration ends at | `MIGRATION.REF_AMBIGUOUS`, counting contracts a migration only starts from too |
| `migration new --from @empty`, `empty` or `<first migration>^` | `MIGRATION.HASH_NOT_IN_GRAPH` | Accepted: the migration starts from an empty database |
| `migration ref set`, `migration plan --from` or `--to`, `migration new --from` with `@db` | `MIGRATION.HASH_NOT_IN_GRAPH` | `MIGRATION.REF_WRONG_GRAMMAR` |
| The same four with `@contract` | `MIGRATION.REF_NOT_FOUND` (`MIGRATION.HASH_NOT_IN_GRAPH` on `migration new`) | `MIGRATION.REF_WRONG_GRAMMAR` |
| `migration plan --from empty` or `--from <first migration>^` | `CLI.UNEXPECTED` or `MIGRATION.HASH_NOT_IN_GRAPH`, or `MIGRATION.SNAPSHOT_MISSING` with no migrations | Plans from an empty database |
| `migration plan --from <ref>`, when no migration records the ref's contract and its snapshot is missing | `MIGRATION.SNAPSHOT_MISSING` | `MIGRATION.HASH_NOT_IN_GRAPH` |

`migration ref set <name>` with `@empty`, `empty` or `<first migration>^` is still refused with `MIGRATION.REF_SET_EMPTY_SENTINEL`, with new text. `@db` is not accepted by `migration ref set`, because that command does not connect to a database: name the contract the database is at by its hash, ref or migration directory instead.

Where a script matched on an old code to detect one of these cases, match on the new code. Where it worked around the old rules, for example by passing a migration's directory name where it had a path, it may now pass the path.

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

## A MongoDB field, relation or enum named `__proto__`

### `mongo-proto-field-and-relation-names-refused`

JavaScript reads `__proto__` as the prototype of an object rather than as a key. The previous release refused a MongoDB model, composite type, collection or root of that name, and a field stored under that name. It did not refuse a relation, a member of a composite type or value object, a field stored under another name, or a field of a Prisma 6 schema with no `@map`: depending on the contract source, such a name was left out of the contract or out of every row the client read, without an error. A Mongo PSL contract also left an enum named `__proto__` out of the contract. All of these are now refused. The TypeScript builder raises `CONTRACT.NAME_UNUSABLE_AS_KEY`; a PSL contract reports `PSL_STORED_NAME_UNSUPPORTED` at the field, relation or enum:

```text
A field of model "Item" is named "__proto__", which JavaScript reads as the prototype of an object rather than as a key. Choose another name.
```

A Mongo PSL contract also refuses `__proto__` as an `include` or `exclude` path of a wildcard index, with `PSL_INVALID_INDEX`; the path used to be dropped from the index without an error. Remove it.

Rename the field, relation, member or enum. Renaming an enum changes no document. What the other renames do to stored documents is listed below. Two rules hold for every update in this section. Stop every process that writes to the collection before you start, and restart one only when the update has finished, including any run you repeat, and the process uses the new names. And where an update moves a value to `<new name>`, choose a name that no document already uses as a key in that place; otherwise one of the two values is lost.

- **A model's field.** Keep its stored name with `@map("…")`, or `.mongo({ field })` in TypeScript, and no document changes. A field stored as `__proto__` cannot keep that stored name; give it another one. The TypeScript builder and Mongo PSL already refused such a field. A Prisma 6 schema with a field named `__proto__` and no `@map` lost the field from the contract without an error; documents may hold its values under a top-level `__proto__` key, so move them with the top-level update in the relation bullet below.
- **A member of a composite type or value object.** It is always stored under its own name, so renaming it changes the key in the embedded documents. Documents may already hold values under `__proto__`, and a rename leaves them under the old key. Move them to the new key. For a member of an embedded document:

  ```js
  db.getCollection("<collection>").updateMany(
    { "<field>.__proto__": { $exists: true } },
    [{ $set: { "<field>.<new name>": "$<field>.__proto__" } }, { $unset: "<field>.__proto__" }],
  )
  ```

  For a list of composite values, rename the key in each element:

  ```js
  db.getCollection("<collection>").updateMany(
    { "<field>.__proto__": { $exists: true } },
    [{ $set: { "<field>": { $map: { input: "$<field>", as: "e", in: { $arrayToObject: { $map: {
      input: { $objectToArray: "$$e" }, as: "kv",
      in: { k: { $cond: [{ $eq: ["$$kv.k", "__proto__"] }, "<new name>", "$$kv.k"] }, v: "$$kv.v" },
    } } } } } } }],
  )
  ```
- **A relation.** A reference relation's name is not stored, so no document changes. An embed relation is stored under its name, or under the name the TypeScript contract gives it with `storageRelations`. The client never read or wrote an embed relation named `__proto__`, and a create dropped the value of one stored as `__proto__`; that stored name is now refused with `CONTRACT.ARGUMENT_INVALID`. Give the relation another name or stored name. An embed relation is stored at the top level of the document, so to move embedded documents that another writer stored under `__proto__`, use this update:

  ```js
  db.getCollection("<collection>").updateMany(
    { ["__proto__"]: { $exists: true } },
    [{ $set: { "<new name>": "$__proto__" } }, { $unset: "__proto__" }],
  )
  ```

  Write the filter key as `["__proto__"]`. Written as `"__proto__":` it sets the filter's prototype, the filter matches every document, and the update removes `<new name>` from documents that have no `__proto__`.

## A changed stored name is a rename on MongoDB

A model, field or enum member with the same name in the contract source on both sides of a change is now the same object on MongoDB, as on PostgreSQL and SQLite. When only what it is stored as changes, `migration plan` and `db update` rename the storage or replace the value. This needs a snapshot of the contract the database is at.

### `mongo-stored-name-change-is-a-rename`

Before, changing `@@map("users")` to `@@map("app_users")` on `model User` planned a drop of `users` and a create of `app_users`, and asked for `--delete User`. To keep the documents you renamed the collection by hand: with `db update`, in `mongosh`; with `migration plan`, by writing `renameCollection(...)` into the `migration.ts` and deleting the drop.

Now the same change plans `Rename collection users to app_users` and asks nothing. The documents, indexes and validator stay with the collection. A changed `@map` on a field plans `Rename field email to mail in collection users`. A changed `@map` on a field of an embedded model renames the key in every place the model is stored, as in `Rename key "sku" to "code" at path "$[*]" in field lines of collection orders`. An enum member that keeps its name and changes its stored value, such as `ARCHIVED = "archived"` to `ARCHIVED = "retired"`, has the value replaced in every field and key the enum types, scalar or list. A collection is renamed only when everything stored in it moves and its control policy is `managed` in both contracts.

Stop renaming by hand. Make the contract change and plan it. Migrations you already wrote by hand stay as they are. If you already renamed a collection by hand and use `db update`, it finds the collection under its new name and plans nothing for it.

### `mongo-stored-name-delete-is-unused`

Before:

```bash
prisma db update --delete User
```

Now this fails with `CLI.CONSENT_UNUSED`, since nothing asks about `User`. Remove the `--delete` from the script:

```bash
prisma db update
```

The same holds for `--delete User.email` after a changed `@map`, and `--delete Status.ARCHIVED` after a changed stored value of a member that keeps its name.

### `mongo-stored-name-empty-collection`

Before, a changed `@@map` gave you an empty collection under the new name once you answered `--delete User`. Now it keeps the documents. To start empty, make two changes, each planned and applied before the next:

1. Remove `model User` from the schema, plan, and answer `--delete User`.
2. Add `model User` back with `@@map("app_users")`, and plan again.

### `mongo-stored-name-swaps-refused`

Two models that swap collections (`User` from `users` to `accounts` and `Account` from `accounts` to `users`), two fields that swap stored names, a chain where one moves to a name another frees, and a model that takes the collection of one the change removes are refused with `MIGRATION.PLANNING_FAILED`, as in:

```text
Cannot rename collection "accounts" to "users": collection "users" is renamed in the same plan
```

Enum members are refused when they swap stored values, shift them along a chain (`A` takes `"b"` while `B` takes `"c"`), or take the stored value of another member of the origin. Before, a swap or chain was asked about, with advice to make the change in two migrations. MongoDB applies a migration's operations one at a time with no transaction, so a rewrite that reads a value another rewrite of the same migration writes is not safe to run again after a stop.

Follow the message: make the change in two plans, each planned and applied before the next, through temporary names or values neither contract uses, such as `prisma_swap_users` or `prisma_swap_1`, or, for a takeover, by first removing the collection's model, the field or the enum member that holds the name. For a field held by a field of another root model in the same collection, removing that model does not free the name, since its documents keep the key: keep the model and remove only its field first, or keep the stored name. A boolean enum has no third value, so members that swap `true` and `false` are refused with no route: keep the stored values of the enum in the contract.

A collection rename whose old name the change uses again, for a new model or another model's collection, is refused too: make the rename in one plan and add what uses the old name in the next.

When the two collections or fields have the same shape and nothing else changes, the storage does not change at all, so `migration plan` still reports no change and writes nothing; `db update` refuses the swap. Make such a swap through a temporary name in the same way. `migration plan` cannot see the database, so if the database already has a collection or field of a suggested temporary name, pick another.

### `mongo-shared-collection-rename-refused`

Before, `--rename User:Member`, where `User` shares collection `users` with another root model and `Member` has a collection of its own, renamed `users` to `members`, and the other model's documents moved too. Now it is refused:

```text
Cannot rename model "User" to "Member": collection "users" also stores model "Admin"
```

A plan cannot tell the two models' documents apart, since nothing in a document names its root model. Without the statement the plan does not move them either: `User` is removed and nothing is asked, since nothing is deleted; its documents stay in `users`, where `Admin` still reads them, and `Member` starts with none. If the new validator of `users` does not accept them, its change stops the apply in every database that holds them, until they are deleted or moved there. To keep them, move them in a hand-written migration with `migration plan`, as the message describes.

The message says where the move goes in the operations, and when its copy must skip document validation: `rawAggregate` now takes `{ bypassDocumentValidation: true }` as its last argument, as `rawUpdateMany` does. The option is new; nothing you wrote before changes.

### `mongo-create-collection-postcheck`

Before, `createCollection` had no check after it ran. When a later operation of the same migration stopped, running `db migrate` again tried the create again, and it stopped because the collection already existed. Now the create checks that the collection exists with the options it sets, and a re-run skips it, so a migration that stopped part way is finished by fixing what stopped it and running `db migrate` again.

A collection that has the name but not those options, such as one made by hand with no validator, still stops the create: change or drop it yourself, then run the command again. The same holds when a hand-written `migration.ts` changes the options of a collection after creating it, for example with `setValidation`: a re-run then stops at the create, so give the final options in the `createCollection` call instead.

The check is written into `ops.json` when `migration.ts` is run. A migration emitted before this release keeps the old create. Do not run its `migration.ts` again to get the check: every such migration was applied in step 1 of `contract-hash-inputs`, and running it again changes its `ops.json` and its migration hash, so it is no longer the migration your databases applied (`contract-hash-inputs`, under "Do not run a planned `migration.ts` again"). If one of those older migrations stops after its create, for example on a database created later, follow the steps below. Drop the collection only if it holds nothing you need, even when an earlier run of the command created it: an operation of that run may have moved documents into it from a collection it then deleted them from, and those documents are only there. After a stop on a database whose collection holds documents you need, move the collection aside, then run `prisma db migrate --to <migration directory name>` so the create makes the collection and the run stops after that migration, and copy the documents back. Follow the steps under the heading "Moving a MongoDB collection aside" in the entry for [`MIGRATION.PRECHECK_FAILED`](https://docs.prisma.io/docs/orm/v8/reference/error-reference#MIGRATION.PRECHECK_FAILED) in the error reference. They say to stop the application's writes first and keep them stopped until the last step, to apply the changes of the later operations to the moved documents, how to compare a document the run writes again under the same `_id`, how to copy a time-series collection, which MongoDB cannot rename, to drop the moved copy only once the copy back is checked, and to finish by running the command that stopped again as you ran it. That run starts again from the migration contract signature, so it may stop at another older create whose collection exists, in that migration or another one it applies; the same steps apply to it. This works under every change policy, and `migration status` then marks the migration as applied. Where the database's change policy permits `reconcile`, you can instead apply the operations that did not run by hand, then run `prisma db sign <migration directory name>`. `db sign` checks the collections, their validators and their indexes against the contract the migration leads to, not the documents, so check the documents yourself first. It then records the database at that contract, so the next `db migrate` starts after that migration; `migration status` shows the database as up to date but does not mark that migration as applied.

## The runtime's contract signature check only warns

### `runtime-signature-check-only-warns`

On its first use of the database, the runtime reads the database's contract signature and compares it with the contract. A mismatch and a missing signature already only warned. Two more cases now only warn:

- the signature cannot be read, logged as `CONTRACT.SIGNATURE_READ_FAILED`;
- the signature row cannot be decoded, logged as `CONTRACT.SIGNATURE_ROW_CORRUPT`.

In both cases the query runs. Before, the call rejected with that code, and every later call read the signature again and rejected again until a read succeeded.

Most applications need no change. Search for the two codes in the application's code. If the application catches one of them from a query, that branch no longer runs. Decide what it was for:

- To stop a deploy when the database does not match the contract, run `prisma db verify` in the deploy. It still exits with an error for every one of these cases.
- To report the problem, pass `log` to the client and read the warnings there:

```ts
const db = postgres({
  contract,
  url,
  log: {
    ...console,
    warn: (entry) => report(entry),
  },
});
```

When the server does not answer or refuses the connection, the first query now rejects with the driver's own connection error, where before it rejected with `CONTRACT.SIGNATURE_READ_FAILED`. When a PostgreSQL or MySQL server answers and refuses the sign-in, or reports that the database does not exist, the runtime logs the `CONTRACT.SIGNATURE_READ_FAILED` warning and the query rejects with the server's own error. Code that matched on the signature code to detect a database it cannot use matches on those errors instead.

## The client logs to the console by default

### `default-logger-console`

The runtime logs warnings and errors that do not stop a call: the contract signature warnings such as `CONTRACT.SIGNATURE_MISMATCH` and `CONTRACT.SIGNATURE_MISSING`, the `CONTRACT.CAPABILITIES_NOT_PROVIDED` warning, the warnings of `lints()` and of `budgets()` in `mode: 'permissive'`, the `runtime.close.waiting-for-activities` warning, and the errors a middleware's `activityEnded` or `activityFinalized` hook throws. A client created without `log` used to drop all of them. It now passes each event object, unchanged, to the console:

| Level | Goes to |
| --- | --- |
| `error` | `console.error` (standard error in Node) |
| `warn` | `console.warn` (standard error in Node) |
| `info` | `console.info` (standard output in Node) |
| `debug` | nowhere |

A client created with `log` receives exactly what it received before. An error that one of its methods throws is now discarded everywhere: it no longer fails a query or the creation of a client.

Most applications need no change: a warning that now prints points to something to fix, such as a database signed for another contract. In each file the detection matches, look at each client created without `log`. If the application must keep its console silent, for example a command-line tool whose output another program reads, pass a logger that does nothing:

```ts
const silent = { info() {}, warn() {}, error() {} };
const db = postgres({ contract, url, log: silent });
```

A test that asserts on console output, or fails on any console write, may now see these events; pass the silent logger to the clients it creates.

`mongo()` takes the same `log` option. Its runtime logs the errors a middleware's `activityEnded` or `activityFinalized` hook throws, which it swallows.

## A fragment for any model is made on the client

### `fragment-on-the-client`

`fragment(fields, body)` moved from the ORM client to the client itself. It needs no database connection, so it is on every client and transaction: `postgres()`, the serverless client from `postgresServerless()` and each connection it returns, `sqlite()`, the MySQL and MariaDB clients, each Supabase role-bound client, `tx` inside a transaction and a nested transaction, and the client the static entry returns (`postgresStatic`, `sqliteStatic`, `mysqlStatic`, `mariadbStatic`).

| Before | After |
| --- | --- |
| `db.orm.fragment(fields, body)` | `db.fragment(fields, body)` |
| `tx.orm.fragment(fields, body)` | `tx.fragment(fields, body)` |
| `const { orm } = db; orm.fragment(fields, body)` | `const { fragment } = db; fragment(fields, body)` |
| `orm({ runtime, context }).fragment(fields, body)` | `fragmentMember<Contract>().fragment(fields, body)`, with `fragmentMember` from `@prisma/orm-postgres/orm-client` (or the `orm-client` entry of the database's package) |

In each file the detection matches, find each call `X.fragment(fields, body)` whose first argument is field declarations, written in place as an object or held in a variable:

- If `X` is `db.orm` or `tx.orm`, or another expression that ends in `.orm`, remove `.orm`.
- If `X` is a variable holding `db.orm`, call `fragment` on the client the variable came from.
- If `X` is the client `orm()` returned, replace `X.fragment` with `fragmentMember<Contract>().fragment`, where `Contract` is the contract type `orm()` was given, and import `fragmentMember` from the `orm-client` entry the file imports `orm` from.

The detection also matches calls whose first argument is a variable, so a file may hold calls that need no change. Leave calls on a collection, such as `db.orm.public.Post.fragment((posts) => ...)` or `posts.fragment(summarise)`, unchanged: they take one argument, a function.

On SQLite, MySQL and MariaDB, a model named `fragment` was hidden: `db.orm.fragment` was the method. It is now the model's collection.

## `fns` comparisons on a model field take the field's input type

### `orm-fns-comparison-takes-field-input-type`

Each field of the model accessor that an ORM callback receives, such as `p` in `db.Post.where((p, { fns }) => ...)` from `@prisma/orm-postgres/orm-client`, now carries the field's input type from the contract. The comparisons of `fns` read it, so a plain value compared with the field must be of that type. For an enum field, that is one of its members:

```ts
db.Post.where((p, { fns }) => fns.eq(p.status, 'NOT_A_MEMBER'));
```

This compiled before and no longer compiles. It is the same check that `p.status.eq('NOT_A_MEMBER')` and `where({ status: 'NOT_A_MEMBER' })` already made.

A new type error on a call to `fns.eq`, `fns.ne`, `fns.gt`, `fns.gte`, `fns.lt`, `fns.lte`, `fns.in` or `fns.notIn` marks a condition that compiled before. On a column that stores the members as text, a value that is not a member:

- in `fns.eq` and `fns.in` matched no row;
- in `fns.ne` and `fns.notIn` excluded no row;
- in `fns.gt`, `fns.gte`, `fns.lt` and `fns.lte` was compared in text order and can match rows.

Do not edit such a call and do not remove the condition. Report each call that no longer compiles to the user, say which value or narrowing you would propose, say that the condition would then match different rows than before, which before `updateAll` or `deleteAll` changes which rows are written, and ask. This holds for a literal and for a variable of a wider type, such as `string`.

Nothing changes at run time.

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

## A column name that several joined tables share needs its table

### `sql-builder-shared-join-column-name-needs-table`

In a query that joins three or more tables, a column name that more than one of them has, such as `id`, is no longer a top-level field. This code now fails to type-check:

```ts
db.public.users
  .innerJoin(db.public.posts, (f, fns) => fns.eq(f.users.id, f.posts.user_id))
  .innerJoin(db.public.profiles, (f, fns) => fns.eq(f.users.id, f.profiles.user_id))
  .select((f) => ({ id: f.id }));
```

What this code did before depends on the release:

- In 8.0.0-rc.25 it type-checked and ran without an error, and `f.id` returned the column of the last joined table that has the name: `profiles.id` here.
- In earlier releases the database refused the query because `id` was ambiguous.

Do not assume the last joined table that has the name is the right one. Read the code, decide which table's column it means, and name that table. In this example the code most likely meant the user's id:

```ts
  .select((f) => ({ id: f.users.id }));
```

If it meant another table, name that one instead, such as `f.posts.id` or `f.profiles.id`. If the code ran on 8.0.0-rc.25 and meant a table other than the last joined table that has the name, the results it produced, and any data written from them, hold the wrong table's values; check them. The same applies to such a name read in `where`, `orderBy` and the other callbacks.

Passing the name as a string is different. `select('id')`, `orderBy('id')`, `groupBy('id')` and `distinctOn('id')` sent a bare `"id"`, which the database refused as ambiguous in 8.0.0-rc.25 and every earlier release, so that code never returned wrong results. It is now a type error, and it throws `ORM.COLUMN_AMBIGUOUS` when `select` (or `orderBy`, `groupBy` or `distinctOn`) is called, instead of failing in the database. The error's `fix` lists the tables that have the name; decide which one the code means and name it, such as `select('id', (f) => f.users.id)`, or `orderBy((f) => f.users.id)` and the same for `groupBy` and `distinctOn`. Keep `orderBy`'s options; for `select`, `groupBy` and `distinctOn`, put any other names in a separate call, which adds to the earlier one.

In a join of two tables, a name both share was already not a top-level field, so passing it as a string was a type error before too. Code that reached it anyway, through a cast or a name built at run time, used to get `ORM.COLUMN_UNKNOWN` and now gets `ORM.COLUMN_AMBIGUOUS`.

Inside the subquery of `lateralJoin` or `outerLateralJoin`, both forms could run without an error: a name that the subquery's table shared with the parent tables read the subquery's own table. If the code meant a parent table's column, its results hold the wrong values; check them. Write the table's name, such as `f.profiles.id`.

Names that only one joined table has stay available at top level.

## A list column is a list in the PostgreSQL SQL builder

### `sql-builder-list-column-in-a-one-value-position`

In the PostgreSQL SQL builder (`db.sql`), a list column (a `String[]` or other scalar list field) is now typed as a list, so it is refused where one value goes. `fns.eq` and `fns.ne` still compare a list column with an array or another list of the same element type.

These no longer compile:

- An ordered comparison of a list column, such as `fns.gt(f.tags, ['b'])`. Write it in raw SQL (`db.raw.sql`).
- A list column as the left operand of `fns.in` / `fns.notIn`, such as `fns.in(f.tags, [['a'], ['b']])`. Write `fns.in` as `fns.or(fns.eq(f.tags, ['a']), fns.eq(f.tags, ['b']))`, and `fns.notIn` as `fns.and(fns.ne(f.tags, ['a']), fns.ne(f.tags, ['b']))`. Each form leaves out a row whose list is null, as `in` and `notIn` did.
- A raw SQL expression declared as one value where a list goes, such as ``tags: fns.raw`array_append(${f.tags}, 'x')`.returns('pg/text@1')`` in an `update` callback, or the same expression compared with a list column in `fns.eq`. Declare it as a list: `.returns({ codecId: 'pg/text@1', many: { elementNullable: false } })`.

## `char(n)[]` values written with 8.0.0-rc.25

### `postgres-char-bit-list-values-check`

On PostgreSQL, 8.0.0-rc.25 cast each element of a list it wrote to `character` or `bit` without the column's length. PostgreSQL reads those names as length 1. Each element of a `char(n)[]` value was cut to its first character, and the column padded it with spaces. A `bit(n)[]` value was refused instead: the write failed with `bit string length 1 does not match type bit(n)`, so no cut value was stored. This release casts to `bpchar` and `varbit`, which keep the length, so both writes now work. `char(n)[]` values already written stay as they were stored.

Find each `char(n)[]` column, with `n` greater than 1, in the emitted `contract.json`. For each, report it to the user, say that rows written with 8.0.0-rc.25 may hold cut values, and give a query that finds them. A cut element reads back as one character followed by spaces:

```sql
SELECT * FROM "public"."product"
WHERE EXISTS (SELECT 1 FROM unnest("codes") AS code WHERE length(code) = 1);
```

Do not change the data yourself: only the user knows what the cut values were. A `bit(n)[]` column needs no check.

## A prepared declaration's parameter can be a list

### `prepared-declaration-param-spec-can-be-a-list`

A prepared statement on PostgreSQL can now take a whole list as one parameter, declared as `{ codecId: 'pg/int8@1', many: { elementNullable: false } }`. So `ParamSpec`, the type of each parameter in a declaration, gains `many?: { readonly elementNullable: boolean }`. It is exported from `@prisma/orm-family-sql/runtime` and from the `family-runtime` entry of each SQL database package, such as `@prisma/orm-postgres/family-runtime`; `PrepareMember` and `prepareQuery` come from the `orm-client` entries. The `ParamSpec` of `@prisma/orm-framework/operations`, which types the arguments and result of an operation, is a different type and does not change. The guide's search finds both, so check which one a file imports before you change it.

Code that only calls `db.prepare` with its own declaration does not change. Code that is generic over a declaration may no longer type-check: a function that wraps `prepare`, `prepareQuery` or `delegatingRuntime`, a class that implements `PrepareMember` or `DelegatingRuntime`, or a type that maps each parameter of a declaration to the value it takes. Where such code treats every parameter as one value of its codec, give a spec with `many` a list of its codec's values (with `null` elements when `elementNullable` is `true`), or pass the declaration type on to `prepare` unchanged. The type check finds each place.

## Sets of values a later 8.x release may grow

### `app-middleware-handles-later-activities`, `app-switches-over-later-values`

A middleware's hooks can now receive an activity, an ended result or a value of a kind a later 8.x release adds. `Activity` and `ActivityEndedResult` gain a member whose `kind` is a `FutureCase`, and `ActivityContext.mode` and `.scope`, `TransactionEnded.outcome`, `StatementEnded.outcome` and `.source`, `ClientActivityEnded.outcome` and `.source` and `ActivityFinalizedResult.outcome` accept any string beside their named values. Where a middleware checks every kind or value, with a `switch` or a `never` assignment, give it a branch for the rest, and act there as for a value it does not know: for example, cache nothing or pass the activity on. A middleware that narrows away `'statement'` and `'transaction'` and then reads a client activity's `contentHash` must instead check that the kind is a client kind, whose name always contains a hyphen (such as `orm-call`). `FutureCase` (a type every entry of your database package and of the extensions exports, such as `@prisma/orm-postgres/runtime`) only stands for a later kind in the type, and no code can write it; at run time a later kind arrives under its own name, so check for the kinds the middleware knows. Likewise `StatementActivity.returns` accepts any string beside `'rows'` and `'stats'`, and `StatementEnded` gains a member whose `returns` is a `FutureCase`: read `rowCount` after `returns === 'rows'` and `stats` after `returns === 'stats'`, not in an `else` branch.

Sets of values that a later 8.x release may grow now say so in their types. Each is written `NonExhaustive<…>`. `NonExhaustive` and `FutureCase` are types every entry of your database package and of the extensions exports, so import them as types from the entry you import the union from, such as `import type { ColumnDefault, FutureCase } from '@prisma/orm-postgres/contract-builder'`. A union of strings gains `(string & {})`; a union of objects gains a member whose `kind` (or, for a migration statement, `entity`; for the other unions below, the property named) is a `FutureCase`, a value no release has and no code can write, which stands for one a later release adds. The sets:

- a column default (`ColumnDefault`, kinds `'literal'` and `'function'`) and a field's type (`ContractFieldType`, kinds `'scalar'`, `'valueObject'` and `'union'`);
- the database policies a ref declares (`ChangeStrategy`, `DataLossLevel`, `AccessWideningLevel`);
- a migration statement (`ResolvedMigrationStatement` and `MigrationStatementJson`, told apart by `kind` and `entity`) and a migration subject (`MigrationSubject` and `MigrationSubjectJson`);
- the PSL parser's symbols, scope resolutions, token kinds, syntax kinds and diagnostic codes (`PslSymbol`, `ScopeResolution`, `TokenKind`, `SyntaxKind`, `PslDiagnosticCode`);
- the `mode` of the result of the control API's `dbInit()` and `dbUpdate()`;
- more of what the control API hands back: the `outcome` of a `spanEnd` progress event an `onProgress` callback receives, the `kind` of each entry of a result's `perSpace`, the `kind` of a migration plan's `migrationsToTarget`, what a plan question's `namespaceAnswer()` returns, the `reason` of the `unreachable` position `classifyInstalledSpaceRow()` returns, and the `verb` an `answerQuestions` callback receives for each subject answered without asking;
- the `appliedStatements` of a `dbUpdate()` or migration plan result: a consent statement's `statement.kind` accepts any string beside `'delete'` and `'allow'`, and `AppliedStatementReport` gains a member whose `verb` is a `FutureCase` and which has no `statement`;
- what the control API's `dbSign()` returns for each space (`DbSignSpaceOutcome`): its `status` gains a member whose `status` is a `FutureCase`, and a signature conflict gains a member whose `reason` is a `FutureCase` and which has no `expected` or `found`;
- the `setting` of each policy difference a result's `databasePoliciesUpdated` lists (`DatabasePolicyDifference`), whose new member's `declared` and `inForce` are a string or a list of strings;
- the `by` of a migration runner failure's `failedTypeChange` (`FailedTypeChange`), and the `provenance` of what `contractAt()` returns (`ContractAtResult`);
- the `format` of a contract source (`ContractSourceProvider`, as `loadConfig()`, `loadConfigForFile()` and `loadConfigForSections()` return it in `contract.source`), which gains a member whose `format` is a `FutureCase`;
- the `setting` and `subject` of the MongoDB contract builder's refusals (`BuildRefusal`, in a `BuildFailure`);
- what the SQL contract DSL hands back: the state `RelationBuilder.build()` returns (its `kind`, and the `kind` and `source` of its `toModel` and `through`) and the `source` of a `TargetFieldRef` from `constraints.ref()`.

Prisma 8.0 no longer publishes `classifyInstalledSpaceRow`: only the toolchain's own commands use it, and `db migrate`, `db init` and `db update` classify each installed contract space themselves.

What to do:

- Where code checks every value, with a `switch` or a `const unreachable: never = value` assignment, add a `default` branch that acts as for a value the code does not know: report it, skip it, or throw.
- To keep the compiler's check that every kind you know is handled, assign the value in the `default` branch to `FutureCase` in place of `never`: `const later: FutureCase = columnDefault.kind`. A kind the code forgets is still a compile error, and only a kind a later release adds reaches the branch.
- Where code reads a member's own property in an `else` branch, such as `columnDefault.expression` after ruling out `'literal'`, check for the kind it means instead: `columnDefault.kind === 'function'`.
- For `AppliedStatementReport`, read `statement` only after narrowing on a `verb` you handle.
- For `DbSignSpaceOutcome`, `status === 'conflict'` no longer narrows to the conflict over the signature's hashes: read `expected` and `found` after `reason === 'storageHash'`.
- For `ContractSourceProvider`'s `format`, branch on `'psl'` and `'typescript'` by name, and treat any other format as one the code does not read, never as TypeScript.
- For the `mode` of a `dbInit()` or `dbUpdate()` result, use the `mode` the call was given.
- A table keyed by one of these sets, such as a `Record` from each value to a message, accepts any key once the set is open, so a lookup with a value a later release adds returns `undefined` although its type says otherwise: check that the key is present, for example with `Object.hasOwn(table, key)`, before using what it returns.

## A PostGIS geometry may be of a type a later release adds

### `app-geometry-may-gain-types`

A PostGIS geometry (`Geometry`, also published as `GeometryValue`) may be of a type a later 8.x release adds, such as a geometry collection, which has no `coordinates`. The union gains a member whose `type` is a `FutureCase` and which carries only `type` and `srid`, so code that reads `coordinates` before checking `type` no longer compiles: check `type` first, for example `if (geometry.type === 'Point') use(geometry.coordinates)`. A `switch` over `type` that handles every type needs a `default` branch; to keep the compiler's check that every type you know is handled, assign the value there to `FutureCase` in place of `never`, as in `const later: FutureCase = geometry.type`. `FutureCase` is a type every entry of `@prisma/orm-extension-postgis` exports, so import it from the entry you import `Geometry` from, such as `import type { FutureCase, Geometry } from '@prisma/orm-extension-postgis/geojson'`. It only stands for a later type in the type, and no code can write it; at run time a later type arrives under its own name.
