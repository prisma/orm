# Slice 4 inventory: renaming "marker" to "signature"

Research for slice 4 of [the plan](../../plan.md), done on 2026-12-01 on branch `own-tables-signature-rename` at `7703944428` (just after slice 3, prisma/orm#31287). It re-runs the searches of [research/2026-11-25-prisma-table-names.md](../../research/2026-11-25-prisma-table-names.md). Read with [design.md](../../design.md) section 8 and [amendments.md](../../amendments.md).

How the counts were made: `git grep` and `rg`, case-insensitive for "marker" unless a row says otherwise. "Live" counts leave out history (`docs/releases/**`, `upgrade-instructions/releases/**`, `skills/prisma-8/upgrading/**`, `CHANGELOG.md`), `projects/**` and the generated `packages/9-public/**/api.txt`. Counts are approximate; they say how big each change is, not an exact edit list.

The rule for proposed names: "marker" becomes "signature" and the surrounding words stay. In prose and messages the term is "contract signature". A row marked **flag** is one where that rule gives an awkward, ambiguous or misleading name; the reason is given and the name is left for the spec (section 6 lists the options).

## 1. Public names to rename

"Published in" names the `packages/9-public/@prisma/<package>/api.txt` that lists the name. A name listed there is held to the compatibility check, so renaming it needs an `api-breaks.json` record (section 4).

### 1.1 Error codes

All are raised or compared as string literals; `scripts/list-error-codes.mjs` finds them in source and `api:compat:error-codes` in the built `dist`. Defined in `packages/1-framework/1-core/errors/src/` unless said otherwise, and documented in `docs/reference/error-reference.md`.

| Current | Where raised (source files) | Published in (as a literal type) | Live uses | Proposed | Note |
| --- | --- | --- | --- | --- | --- |
| `CONTRACT.MARKER_MISSING` | `errors/src/execution.ts`, `framework-components/src/control/control-operation-results.ts` (`VERIFY_CODE_MARKER_MISSING`), `cli/src/commands/json/schemas.ts`, `cli/src/orm/migration/status-findings.ts`, `2-sql-family/5-runtime/src/sql-runtime.ts` (log warning) | orm-framework | 76 | `CONTRACT.SIGNATURE_MISSING` | The runtime logs it as a warning; users may filter logs on it |
| `CONTRACT.MARKER_MISMATCH` | `errors/src/execution.ts`, `errors/src/migration.ts`, `control-operation-results.ts` (`VERIFY_CODE_HASH_MISMATCH`), `cli/src/orm/db/verify.ts`, `sql-runtime.ts` | orm-framework | 50 | `CONTRACT.SIGNATURE_MISMATCH` | Logged as a warning by the runtime |
| `CONTRACT.MARKER_READ_FAILED` | `errors/src/execution.ts`, `sql-runtime.ts` | — | 55 | `CONTRACT.SIGNATURE_READ_FAILED` | Logged as a warning |
| `CONTRACT.MARKER_ROW_CORRUPT` | `errors/src/execution.ts`, `sql-runtime.ts`, `2-sql-family/9-family/src/core/errors.ts`, `9-family/src/core/verify.ts`, `3-targets/mongo/2-adapter/src/core/errors.ts`, and 3 more | — | 58 | `CONTRACT.SIGNATURE_ROW_CORRUPT` | Logged as a warning |
| `CONTRACT.MARKER_REQUIRED` | factory `errorMarkerRequired` in `errors/src/execution.ts` only | — | 4 | `CONTRACT.SIGNATURE_REQUIRED` | **flag**: no command raises it; the factory is exported and re-exported by `cli/src/utils/cli-errors.ts` but never called. The error reference says a command raises it, which the code shows is wrong. Rename or remove (section 6) |
| `MIGRATION.MARKER_CAS_FAILURE` | `framework-components/src/control/database-policies.ts`, `cli/src/orm/db/sign.ts`, `cli/src/utils/policy-errors.ts`, `9-family/src/core/migrations/{database-policies-check,types}.ts`, the four runners | orm-family-sql (`SqlMigrationRunnerErrorCode`), orm-framework, orm-target-mongo (`MongoMigrationRunnerErrorCode`) | 46 | `MIGRATION.SIGNATURE_CAS_FAILURE` | |
| `MIGRATION.MARKER_LOCK_TIMEOUT` | `3-targets/mysql/1-mysql/1-target/src/core/{errors,marker-lock}.ts` | orm-target-mysql | 4 | `MIGRATION.SIGNATURE_LOCK_TIMEOUT` | MySQL only. The lock's stored name does not change (section 2) |
| `MIGRATION.MARKER_MISMATCH` | `cli/src/control-api/operations/{migrate,migrate-show}.ts`, `cli/src/utils/marker-mismatch.ts` | — | 49 | `MIGRATION.SIGNATURE_MISMATCH` | **flag**: with `CONTRACT.SIGNATURE_MISMATCH` beside it, two codes would read alike and mean different things (hash differs from the contract; signature names a contract not in the migration graph). That ambiguity exists today with `MARKER_MISMATCH` too |
| `MIGRATION.MARKER_NOT_IN_HISTORY` | `cli/src/commands/json/schemas.ts`, `cli/src/orm/migration/status-findings.ts` | — | 26 | `MIGRATION.SIGNATURE_NOT_IN_HISTORY` | A warning diagnostic of `migration status`; listed in the `--json` schema |
| `MIGRATION.MARKER_ORIGIN_MISMATCH` | `migration/src/apply-installed-contract-space.ts`, `9-family/src/core/migrations/types.ts`, the four runners, `mongo/1-target/src/core/mongo-target-errors.ts` | orm-family-sql, orm-target-mongo | 28 | `MIGRATION.SIGNATURE_ORIGIN_MISMATCH` | |
| `CONFIG.FAMILY_READ_MARKER_REQUIRED` | factory `errorFamilyReadMarkerSqlRequired` in `errors/src/control.ts` | — | 8 | `CONFIG.FAMILY_READ_SIGNATURE_REQUIRED` | **flag**: the error reference says it is "reserved … not raised by any command today". Rename or remove (section 6). The research of 2026-11-25 did not count it, so "ten codes" in the plan is eleven |

Not renamed: `CONFIG.VERSION_MARKER_MISSING` (the `$prismaConfig` config marker, another meaning; section 2.2). `MIGRATION.NO_MARKER` is not a code: it appears only in a test title in `test/integration/test/cli-journeys/migration-status-diagnostics.e2e.test.ts`.

Constants that hold codes, in `packages/1-framework/1-core/framework-components/src/control/control-operation-results.ts`, published in orm-framework `./components` and `./components/control`:

| Current | Uses | Proposed |
| --- | --- | --- |
| `VERIFY_CODE_MARKER_MISSING = "CONTRACT.MARKER_MISSING"` | 8 | `VERIFY_CODE_SIGNATURE_MISSING`, value `"CONTRACT.SIGNATURE_MISSING"` |
| `VERIFY_CODE_HASH_MISMATCH = "CONTRACT.MARKER_MISMATCH"` | — | name stays; value becomes `"CONTRACT.SIGNATURE_MISMATCH"` (a break in its literal type) |

### 1.2 Error payload (`meta`) fields and other values inside errors

| Current | Where written | Documented in | Proposed | Note |
| --- | --- | --- | --- | --- |
| `markerHash` | `meta` of `MIGRATION.MARKER_MISMATCH` (`cli/src/control-api/operations/migrate.ts` lines 702, 907, 1039), `migration/src/errors.ts` 263 (`{ spaceId, markerHash, headRefHash, reason }`), `cli/src/orm/migration/status.ts` 807; also a property of `InstalledSpacePosition` and `MarkerCheckResult` (orm-toolchain) | error reference line 1986 | `signatureHash` | **flag**: "signature hash" reads as a hash of a signature, or a cryptographic signature's hash. It is the contract's storage hash that the signature records. 209 live uses (most are local names) |
| `markerStorageHash` | `meta` of `MIGRATION.MARKER_ORIGIN_MISMATCH` in the four runners (`postgres/1-target/src/core/migrations/runner.ts` 950, `mysql/.../runner.ts` 522, `sqlite/1-target/.../runner.ts`, `mongo/1-target/.../mongo-runner.ts` 2945) | error reference line 1994 | `signatureStorageHash` | |
| `markerProfileHash` | same, profile-hash branch | error reference line 1994 | `signatureProfileHash` | |
| `markerLocation` | passed to `errorMarkerRowCorrupt`/`errorMarkerReadFailed` (into `fix` text, not `meta`); `meta` of the "Prisma's tables do not exist" error (error reference line 2153) | error reference 2153 | `signatureLocation` | Also a published member name (1.5) |
| `reason: 'markerChanged'` | `meta` of `MIGRATION.MARKER_CAS_FAILURE` from `cli/src/orm/db/sign.ts` 326 and `mongo/1-target/.../mongo-runner.ts` 403; also the `kind` of `MarkerSwapFailure` (orm-family-mongo) | error reference line 1977 | `'signatureChanged'` | |
| `kind: 'orphanMarker'` | violations of `MIGRATION.CONTRACT_SPACE_VIOLATION` (`cli/src/control-api/operations/{db-run,marker-check-failures}.ts`, `migration/src/verify-contract-spaces.ts`); a member of `SpaceVerifierViolation` (orm-toolchain) | — | `'orphanSignature'` | Reaches `--json` output inside the error envelope |
| log `scope: 'marker-verification'` | the SQL runtime's four warnings, `2-sql-family/5-runtime/src/sql-runtime.ts` 1626–1668 | — | `'signature-verification'` | A field users see in their logger |

### 1.3 CLI flags, modes and client options

| Current | Defined in | Published in | Live uses | Proposed | Note |
| --- | --- | --- | --- | --- | --- |
| `db verify --marker-only` (flag `markerOnly`) | `packages/1-framework/3-tooling/cli/src/orm/db/verify.ts` 436 | — (CLI) | `--marker-only` 6 in src + README, docs, skill, tests | `--signature-only` (`signatureOnly`) | Its conflict error, `CLI.INVALID_VERIFY_MODE` (error reference line 294; still `PN-CLI-4012` in the stale CLI README), names it in `why` and `fix` |
| `DbVerifyMode = 'full' \| 'marker-only' \| 'schema-only'` | `cli/src/control-api/types.ts` 333; human output "verification: marker only (--marker-only)" (`verify.ts` 106–118) | — | ~15 | `'signature-only'` | |
| `verifyMarker?: VerifyMarkerOption` on `RuntimeExecutionOptions` | `packages/2-sql-family/5-runtime/src/sql-runtime.ts` 146, `execution-options.ts`, `stack-capabilities.ts` | orm-family-sql `./runtime` (reaches every SQL facade's options: `postgres()`, `sqlite()`, `mysql()`, `mariadb()`, `supabase()`) | 337 | `verifySignature` | **flag**: `verifySignature` is the usual name for checking a cryptographic signature. `supabase()` takes it beside `jwtSecret`/`jwksUrl`, where `verifySignature: false` reads as "do not verify JWT signatures", a dangerous misreading. Plan.md already writes `verifySignature`. Section 6 |
| `VerifyMarkerOption = 'onFirstUse' \| false` | `2-sql-family/5-runtime/src/runtime-spi.ts` | orm-family-sql `./runtime`; declared in `packages/9-public/value-sets.json` (status `input`) | 9 | `VerifySignatureOption` | Same flag as `verifyMarker` |
| `skipMarker` on `DbVerifyOptions`/`ExecuteDbVerifyOptions` | `cli/src/control-api/types.ts` 354, `operations/db-verify.ts` 70 | orm-toolchain `./cli/control-api` | 33 | `skipSignature` | Control API option |
| `planStartsFromMarker` | `cli/src/control-api/types.ts` 604 | not listed | ~3 | `planStartsFromSignature` | |

### 1.4 Fields in `--json` output and JSON schemas

| Command | Field today | Type it comes from | Proposed |
| --- | --- | --- | --- |
| `db verify --json` | top-level `marker: { storageHash?, profileHash? }` | `VerifyDatabaseResult.marker` (`framework-components/src/control/control-operation-results.ts` 24; orm-framework) and `cli/src/orm/db/verify.ts` 222 | `signature` |
| `db init --json` | top-level `marker` | `DbInitSuccess.marker` (`cli/src/control-api/types.ts` 491; orm-toolchain), `cli/src/orm/db/init.ts` 104 | `signature` |
| `db update --json` | top-level `marker` | `DbUpdateSuccess.marker` (`types.ts` 553; orm-toolchain), `cli/src/orm/db/update.ts` 251 | `signature` |
| `db init`/`db update`/`db migrate --json` | `perSpace[].marker: { storageHash }` | `PerSpaceExecutionEntry.marker` (`types.ts` 458; toolchain, not exported), `operations/run-migration.ts` 371 | `signature` |
| `db migrate --json` | top-level `markerHash` | `MigrateDocument.markerHash` (`cli/src/orm/migrate.ts` 110, 798) and `MigrateSuccess.markerHash` (`types.ts` 832; toolchain, not exported) | `signatureHash` (**flag**, as `markerHash` in 1.2) |
| migration command result | `marker` | `MigrationCommandResult.marker` (`cli/src/utils/formatters/migrations.ts` 98) | `signature` |
| `migration status --json` | diagnostics with code `MIGRATION.MARKER_NOT_IN_HISTORY`, `CONTRACT.MARKER_MISSING` | `markerMissingDiagnosticSchema`, `markerNotInHistoryDiagnosticSchema` in `cli/src/commands/json/schemas.ts` 85–123 | codes as in 1.1; schemas `signatureMissingDiagnosticSchema`, `signatureNotInHistoryDiagnosticSchema` (internal) |
| `db sign --json` | `meta.reason: 'markerChanged'` on a failure | `cli/src/orm/db/sign.ts` 326 | `'signatureChanged'` |
| any command, error envelope | `violations[].kind: 'orphanMarker'` | 1.2 | `'orphanSignature'` |

Documented in the CLI README (lines 449, 1059: `"marker": {`), `recordings/ascii/greenfield-setup/09-db-verify-json.ascii`, and the skill.

### 1.5 Exported types, interfaces, functions, constants and classes in a public `api.txt`

Uses are live occurrences of the exact identifier (word match). Paths are repo-relative source files.

#### Framework (`@prisma/orm-framework`)

| Current | Defined in | Published path(s) | Uses | Proposed | Note |
| --- | --- | --- | --- | --- | --- |
| `ContractMarkerRecord` | `packages/1-framework/0-foundation/contract/src/types.ts` 243 (`@internal/contract/types`) | `./contract`, `./contract/types`; used in signatures across family-mongo, family-sql, target-mongo, target-postgres, target-sqlite, toolchain | 168 | `ContractSignatureRecord` | Extension authors import it; two extension upgrade guides name it |
| `MarkerDestination` | `framework-components/src/control/marker-destination.ts` | `./components`, `./components/control` | 38 | `SignatureDestination` | |
| `MarkerInsert` | same file | same | 10 | `SignatureInsert` | |
| `MarkerHashes` | `framework-components/src/control/control-operation-results.ts` 109 | same | 22 | `SignatureHashes` | **flag** (mild): reads as hashes of a signature; it is the hashes a signature records |
| `sameMarkerHashes` | same | same | 8 | `sameSignatureHashes` | |
| `SpaceMarkerConflict` | same, 169 | same | 3 | `SpaceSignatureConflict` | **flag**: `SpaceSignature` already exists and means the outcome of signing one space (`SpaceMarkerConflict \| SpaceSigned`). After the rename "signature" means the record, so `SpaceSignature` becomes ambiguous and `SpaceSignatureConflict` reads as a member of it. Section 6 |
| `SpaceMarkerHashConflict` | same | same | 3 | `SpaceSignatureHashConflict` | Same flag |
| `ControlFamilyInstance.readMarker`, `.readAllMarkers`, `.markerLocation` | `framework-components/src/control/control-instances.ts` 42 | `./components`, `./components/control` | 380 / 189 / 121 (all owners) | `readSignature`, `readAllSignatures`, `signatureLocation` | Family authors implement these |
| `VerifyDatabaseResult.marker` | `control-operation-results.ts` 24 | same | — | `signature` | JSON output (1.4) |
| `VERIFY_CODE_MARKER_MISSING` | `control-operation-results.ts` | same | 8 | `VERIFY_CODE_SIGNATURE_MISSING` | 1.1 |
| `errorMarkerMissing` | `packages/1-framework/1-core/errors/src/execution.ts` 17 | `./errors`, `./errors/execution` | 15 | `errorSignatureMissing` | |
| `errorMarkerReadFailed` | same, 136 | same | 7 | `errorSignatureReadFailed` | |
| `errorMarkerRequired` | same, 213 | same | 14 | `errorSignatureRequired` | Never called (1.1) |
| `errorMarkerRowCorrupt` | same, 71 | same | 17 | `errorSignatureRowCorrupt` | Option `markerLocation` → `signatureLocation` |
| `parseMarkerRowSafely` | same, 197 | same | 11 | `parseSignatureRowSafely` | |
| `rethrowMarkerReadError` | same, 162 | same | 28 | `rethrowSignatureReadError` | |
| `withMarkerReadErrorHandling` | same, 186 | same | 24 | `withSignatureReadErrorHandling` | |
| `errorFamilyReadMarkerSqlRequired` | `errors/src/control.ts` 375 | `./errors`, `./errors/control` | 12 | `errorFamilyReadSignatureSqlRequired` | Its message names `family.verify.readMarker()`, which no longer exists by that name. Rename or remove with its code (section 6) |

#### SQL family (`@prisma/orm-family-sql`)

| Current | Defined in | Published path(s) | Uses | Proposed | Note |
| --- | --- | --- | --- | --- | --- |
| `MarkerReadResult` | `packages/2-sql-family/4-lanes/relational-core/src/ast/adapter-types.ts` 15 | `./relational-core`, `./relational-core/ast`, `./runtime`; also target-postgres, target-sqlite; declared in `value-sets.json` (`closed`) | 46 | `SignatureReadResult` | value-sets entry's `type` and `reason` change |
| `MarkerReader` | `2-sql-family/5-runtime/src/runtime-spi.ts` 7 (`VerifyMarkerOption` at 41) | `./runtime` | 5 | `SignatureReader` | |
| `RuntimeFamilyAdapter.markerReader` | `runtime-spi.ts` 21, `sql-family-adapter.ts` 12 | `./runtime` | 5 | `signatureReader` | |
| `MarkerReader.readMarker`, `AdapterProfile.readMarker` | same | `./runtime` | — | `readSignature` | |
| `RuntimeExecutionOptions.verifyMarker`, `VerifyMarkerOption` | 1.3 | `./runtime` | | 1.3 | **flag** (1.3) |
| `ContractMarkerRow` | `2-sql-family/9-family/src/core/verify.ts` 58 | `./family/verify` | 3 | `ContractSignatureRow` | |
| `parseContractMarkerRow` | same | `./family/verify` | 31 | `parseContractSignatureRow` | |
| `SqlControlAdapter.readMarker`, `.readAllMarkers`, `.initMarker`, `.updateMarker`, `.insertMarker`, `.lockMarker`, `.holdMarkerLock`, `.markerLocation` | `2-sql-family/9-family/src/core/control-adapter.ts` | `./family/control` (and family root) | 380 / 189 / 180 / 117 / 16 / 14 / 19 / 121 | `readSignature`, `readAllSignatures`, `initSignature`, `updateSignature`, `insertSignature`, `lockSignature`, `holdSignatureLock`, `signatureLocation` | Target authors implement these |
| `SqlControlAdapter.bootstrapSignMarkerQueries` | same, 225 | `./family/control` | 7 | `bootstrapSignSignatureQueries` | **flag**: awkward repetition. PostgreSQL's returns `[]`; SQLite's and MySQL's go away in slice 5 (design section 3). Section 6 |
| `SqlControlFamilyInstance.initMarker`, `.updateMarker` | `9-family/src/core/control-instance.ts` | `./family/control` | | `initSignature`, `updateSignature` | |
| `SqlMigrationRunnerErrorCode` members `'MIGRATION.MARKER_CAS_FAILURE'`, `'MIGRATION.MARKER_ORIGIN_MISMATCH'` | `9-family/src/core/migrations/types.ts` | `./family/control` | | 1.1 | |

#### MongoDB family (`@prisma/orm-family-mongo`)

| Current | Defined in | Published path(s) | Uses | Proposed | Note |
| --- | --- | --- | --- | --- | --- |
| `MarkerOperations` | `packages/2-mongo-family/9-family/src/core/control-adapter.ts` 23 | `./family`, `./family/control-adapter` | 31 | `SignatureOperations` | **flag** (mild): the interface also holds `readDatabaseConfig` and `writeLedgerEntry`, so the name says less than it covers, as it does today |
| `MarkerOperations.readMarker`, `.initMarker`, `.updateMarker`, `.markerLocation` | same | same | | `readSignature`, `initSignature`, `updateSignature`, `signatureLocation` | |
| `MongoControlAdapter.readMarker`, `.readAllMarkers`, `.initMarker`, `.updateMarker`, `.markerLocation` | same, 79 | same | | as above | |
| `MongoRunnerDependencies.markerOps` | same, 59 | same | 33 | `signatureOps` | |
| `MarkerSwapFailure` (kinds `'markerChanged'`, `'policiesMoved'`) | `2-mongo-family/9-family/src/core/marker-policies.ts` 13 | `./family`, `./family/control` | 3 | `SignatureSwapFailure`, kind `'signatureChanged'` | |
| `markerSwapFailure` | same | same | 14 | `signatureSwapFailure` | |

#### Targets

| Current | Defined in | Published in | Uses | Proposed | Note |
| --- | --- | --- | --- | --- | --- |
| `PostgresControlAdapter.readMarker`, `.readAllMarkers`, `.readMarkerDiscriminated`, `.initMarker`, `.updateMarker`, `.insertMarker`, `.lockMarker`, `.markerLocation`, `.bootstrapSignMarkerQueries` | `packages/3-targets/postgres/2-adapter/src/core/control-adapter.ts` | orm-target-postgres `./adapter/control` | | as in the SQL family; `readSignatureDiscriminated` | **flag** on `readSignatureDiscriminated`: slice 2 added a method of that name and slice 3 removed it; the existing record in `orm-target-postgres/api-breaks.json` says it "is gone". The name is free (it never shipped in a release), but that record's reason must be rewritten. `bootstrapSignMarkerQueries` flag as above |
| `SqliteControlAdapter.*Marker*` (same nine members) | `packages/3-targets/sqlite/2-adapter/src/core/control-adapter.ts` | orm-target-sqlite | | same | |
| `MongoControlAdapterImpl.readMarker`, `.readAllMarkers`, `.initMarker`, `.updateMarker`, `.markerLocation` | `packages/3-targets/mongo/2-adapter/src/core/migrations/mongo-control-adapter.ts` | orm-target-mongo | | same | |
| `MongoMigrationRunnerErrorCode` members | `mongo/1-target/src/core/mongo-target-errors.ts` | orm-target-mongo `./target`, `./target/control` | | 1.1 | |
| `MARKER_TABLE_NAME = "_prisma_marker"` | `packages/3-targets/sqlite/1-target/src/core/control-tables.ts`, `packages/3-targets/mysql/1-mysql/1-target/src/core/control-tables.ts` | orm-target-sqlite and orm-target-mysql `./target`, `./target/control-tables` | 23 | `SIGNATURE_TABLE_NAME` | **flag**: its value names the stored table `_prisma_marker`, which must not change in slice 4 (section 2). `SIGNATURE_TABLE_NAME = '_prisma_marker'` misleads; slice 5 replaces the table with `prisma_signatures`. Section 6 |
| `buildSignMarkerBootstrapQueries` | `sqlite/1-target/src/contract-free/control-bootstrap.ts` 49, `mysql/1-mysql/1-target/src/contract-free/control-bootstrap.ts` 45 | orm-target-sqlite and orm-target-mysql `./target`, `./target/contract-free` | 10 | `buildSignSignatureBootstrapQueries` | **flag**: awkward; deleted by slice 5. Section 6 |
| `acquireMarkerLock`, `releaseMarkerLock`, `withMarkerLock`, `MARKER_LOCK_TIMEOUT_SECONDS` | `mysql/1-mysql/1-target/src/core/marker-lock.ts` | orm-target-mysql `./target`, **published path `./target/marker-lock`** | 10 / 11 / 7 / 3 | `acquireSignatureLock`, `releaseSignatureLock`, `withSignatureLock`, `SIGNATURE_LOCK_TIMEOUT_SECONDS` | The lock's stored name `prisma_marker_<hash>` stays (section 2). The published path is a public name too: section 1.8 |

#### Toolchain (`@prisma/orm-toolchain`)

| Current | Defined in | Published path(s) | Uses | Proposed | Note |
| --- | --- | --- | --- | --- | --- |
| `ControlClient.readMarker`, `.readAllMarkers` | `packages/1-framework/3-tooling/cli/src/control-api/` (client) | `./cli/control-api` | 380 / 189 | `readSignature`, `readAllSignatures` | Documented in the CLI README "Control API" table (lines 1664–1677) |
| `DbInitSuccess.marker`, `DbUpdateSuccess.marker` | `cli/src/control-api/types.ts` 491, 553 | `./cli/control-api` | | `signature` | 1.4 |
| `ExecuteDbVerifyOptions.skipMarker` | `cli/src/control-api/operations/db-verify.ts` 70 | `./cli/control-api` | 33 | `skipSignature` | |
| `MigrateShowPlanSuccess.databaseMarkerHashBySpace` | `cli/src/control-api/operations/migrate-show.ts` 86 | `./cli/control-api` | 7 | `databaseSignatureHashBySpace` | |
| `refuseUnknownInvariants({ markerInvariants })` | `cli/src/control-api/operations/invariants.ts` 15 | `./cli/control-api` | 18 | `signatureInvariants` | |
| `ContractMarkerRecordLike` | `packages/1-framework/3-tooling/migration/src/aggregate/marker-types.ts` | `./migration-tools`, `./migration-tools/aggregate` | 48 | `ContractSignatureRecordLike` | |
| `contractHashAtMarker` | same | same | 23 | `contractHashAtSignature` | |
| `MarkerCheckResult` (member property `markerHash`) | `migration/src/aggregate/verifier.ts` | same | 7 | `SignatureCheckResult` | `markerHash` flag (1.2) |
| `MarkerCheckSection` (`orphanMarkers`) | same, 79–104 | same | 4 | `SignatureCheckSection` (`orphanSignatures`) | |
| `VerifierInput.markersBySpaceId`, `VerifierSuccess.markerCheck` | same, 27, 104 | same | 41 / 26 | `signaturesBySpaceId`, `signatureCheck` | |
| `AggregateCurrentDBState.markersBySpaceId` | `migration/src/aggregate/planner-types.ts` 62 | same | | `signaturesBySpaceId` | |
| `ResolveRecordedPathInputs.currentMarker` | `migration/src/aggregate/strategies/resolve-recorded-path.ts` 46 | same | 37 | `currentSignature` | |
| `buildFabricatedMigrationEdge({ currentMarkerStorageHash })` | `migration/src/aggregate/fabricated-migration-edge.ts` 4 | same | 65 | `currentSignatureStorageHash` | |
| `SpaceApplyInput.currentMarkerHash`, `.currentMarkerInvariants`; same on `ComputeExtensionSpaceApplyPathInputs` | `migration/src/concatenate-space-apply-inputs.ts` 27, `compute-extension-space-apply-path.ts` 65 | `./migration-tools` | 12 / 11 | `currentSignatureHash`, `currentSignatureInvariants` | `…SignatureHash` flag (1.2) |
| `SpaceMarkerRecord` | `migration/src/verify-contract-spaces.ts` | `./migration-tools`, `./migration-tools/spaces` | 13 | `SpaceSignatureRecord` | |
| `VerifyContractSpacesInputs.markerRowsBySpace`, `.markerLocation` | same, 117–120 | same | 17 / 121 | `signatureRowsBySpace`, `signatureLocation` | |
| `SpaceVerifierViolation` kind `'orphanMarker'` (with `markerHash`, `markerInvariants` on other members) | same, 130–150 | same; `value-sets.json` | 19 | `'orphanSignature'` | |
| `InstalledSpacePosition` `unreachable` member's `markerHash` | `migration/src/classify-installed-space-row.ts` 20 | same; `value-sets.json` entry's reason says "a marker is at the head …" | | `signatureHash` (flag) | Reason text changes |

### 1.6 Internal names (not in any `api.txt`)

206 distinct identifiers containing "marker" occur in non-test source under `packages/**/src`; the published ones are above. The internal ones with more than a handful of uses, by package, with the rule applied ("marker" → "signature"):

| Package | Identifiers (uses in non-test source) |
| --- | --- |
| `1-framework/3-tooling/cli` | `liveMarker` (30), `existingMarker` (37), `currentMarker` (20), `markerRows` (18), `skipMarker` (14), `isLiveMarkerRef` (13), `appMarker` (13), `markerContext` (12), `includeMarkers` (8), `noMarkerText` (7), `markerOnly` (7), `MarkerOutsideGraph`/`MarkerOutsideGraphOutcome` (5/3) with outcome kind `'marker-outside-graph'`, `markerDiverged` (6), `markerAtDestination` (6), `liveMarkerUse` (6), `LiveMarker` (4), `requireDatabaseForLiveMarkerUse` (5), `NO_MARKER` (`plan-arguments.ts` 158), `MARKER_READ_TIMEOUT_MS` (`db/update.ts` 701), `fallbackMarkerBlocks` (`db/migration-blocks.ts`), `markerFindingError`, `markerFindingDiagnostic`, `markerDriftDiagnostic`, `markerConflictDiagnostic`, `markerNotInHistoryFinding`, `markerMissingFinding`, `orphanMarkerError`, `mapMarkerCheckFailures`, `ensureMarkerChecked`, `ensureMarkerCompatibility`, `checkMarker`, `signSpaceMarker`, `recordPoliciesInAppMarker`, `writeMarkers`, `fixtureMarker` (testing client), `errorNoApplicationMarker` |
| `1-framework/3-tooling/migration` | `LIVE_MARKER_REF = '@db'` (`refs/contract-ref.ts` 14), `isLiveMarkerRef`, `runContractSpaceVerifierMarkerCheck`, `detectOrphanMarkers`, `markerMatchesDestination`, `markerAlreadyAtDestination` |
| `2-sql-family/5-runtime` | `verifyMarkerPromise`, `verifyMarkerOption`, `describeMarkerReadError` |
| `2-sql-family/9-family` | `upsertMarker`, `upsertMarkerRow`, `insertMarkerRow`, `compareAndSwapMarkerRow`, `markerInsertParams`, `writeMarkerAndLedger`, `ContractMarkerRowSchema`, `markerRowDecodeWhy` |
| `2-mongo-family/9-family` | `markerSwapFailure` file `marker-policies.ts` |
| `3-targets/postgres` | `MARKER_LOCK_KEY` (value `'prisma_8.contract.marker'`, stays), `MARKER_LOCK_SQL`, `PostgresMarkerLower`, `PostgresMarkerDriver`, `PostgresMarkerWriteDriver`, `MarkerDriver`, `decodePostgresMarkerRow`, `RELEASE_CANDIDATE_MARKER_TABLE` (value `'marker'`, stays; see 2.1), internal export path `@internal/target-postgres/marker-lock` |
| `3-targets/sqlite` | `SQLITE_MARKER_TABLE`, `decodeSqliteMarkerRow`, `SqliteMarkerWriteDriver`, `createMarkerTable`, table object `marker` in `2-adapter/src/core/marker-ledger.ts` |
| `3-targets/mysql` | `MarkerQuery`, `MARKER_COLUMNS`, `MARKER_INSERT`, `decodeMysqlMarkerRow`, `readMarkerResult`, `readMarkerRows`, internal path `@internal/target-mysql/marker-lock` |
| `3-targets/mongo` | `MONGO_MARKER_COLLECTION` (value `_prisma_migrations`), `MARKER_LEDGER_COLLECTION`, `MarkerLedgerDocShape`, `markerLedgerCollection`, `MongoMarkerDocSchema`, `parseMongoMarkerDoc`, `parseMongoMarkerDocSafely` |

Plus the bare words `marker` (876 uses), `markers` (103) and `Marker` (26) as local names, parameters, property keys and comments. These need a reading each: some are JSON keys (1.4), some name the release candidates' PostgreSQL table, some are another meaning (section 2.2).

### 1.7 Value sets in `packages/9-public/value-sets.json`

| Entry | Line | Change |
| --- | --- | --- |
| `@prisma/orm-family-sql` `MarkerReadResult`, reason "Fixed by its meaning: the marker row is present, absent, or its table is missing." | 533–535 | type → `SignatureReadResult`, reason reworded |
| `@prisma/orm-family-sql` `VerifyMarkerOption` (`input`) | 641 | type → `VerifySignatureOption` (or whatever section 6 settles) |
| `@prisma/orm-toolchain` `InstalledSpacePosition`, reason "a marker is at the head of …" | 1066–1069 | reason reworded |
| `MarkerSwapFailure`, `MarkerCheckResult`, `SpaceVerifierViolation` | not listed | open sets (they carry `'%future added value'`), so `api:sets` needs no entry |
| Lines 145, 337 ("A type-level marker of the query builder's state") | | another meaning; unchanged |

### 1.8 File and directory names

Published or user-visible:

| Current | Kind | Proposed | Note |
| --- | --- | --- | --- |
| `@prisma/orm-target-mysql/target/marker-lock` (`packages/9-public/@prisma/orm-target-mysql/package.json` 73, `src-gen/target__marker-lock.ts`) | published import path | `./target/signature-lock` | A path is a public name ("every path a Prisma package publishes is kept until 9.0"). Needs an `api-breaks.json` record of `test: "path"` whose reason names the new path (`api:break-reasons` checks that) |
| `packages/1-framework/3-tooling/cli/recordings/{ascii,svgs}/drift-{invalid,missing,stale}-marker/` (32 files, ~1,000 occurrences) and `recordings/config.ts` (27) | generated CLI recordings | `drift-*-signature` | Regenerated by `.github/workflows/record-cli.yml` from `config.ts`; edit `config.ts`, let the workflow regenerate. Already stale (they show `PN-RUN-3001`) |
| `docs/architecture docs/adrs/ADR 021 - Contract Signature Storage.md`, `ADR 042 - Contract Signature Evolution.md`, `ADR 333 - The runtime's signature check only warns.md` | ADR file names; 28 links point at them | Section 6 | |
| `upgrade-instructions/pending/runtime-marker-check-only-warns/` | pending fragment folder (unreleased) | Section 6 | |

Internal source files (rename with their contents): `framework-components/src/control/marker-destination.ts`; `cli/src/control-api/operations/marker-check-failures.ts`; `cli/src/utils/marker-mismatch.ts`; `migration/src/aggregate/marker-types.ts`; `2-mongo-family/9-family/src/core/marker-policies.ts`; `mongo/2-adapter/src/core/marker-ledger.ts`, `marker-ledger-collection.ts`; `mysql/1-mysql/1-target/src/core/marker-lock.ts`, `src/exports/marker-lock.ts` (and its `tsdown.config.ts` entry); `mysql/1-mysql/2-adapter/src/core/marker-read.ts`, `migrations/marker-ledger.ts`; `postgres/1-target/src/core/migrations/marker-lock.ts`, `src/exports/marker-lock.ts` (and `tsdown.config.ts`); `postgres/2-adapter/src/core/marker-ledger.ts`; `sqlite/2-adapter/src/core/marker-ledger.ts`. About 25 test files carry "marker" in their names (for example `cli/test/orm/db-sign.marker-changed.test.ts`, `2-sql-family/5-runtime/test/marker-verification.test.ts`, `test/integration/test/marker-read-errors.e2e.test.ts`); renaming them is optional.

Not renamed: `2-mongo-family/5-query-builders/query-builder/src/markers.ts` (phantom capability markers), `scripts/public-api/fixtures/compat/{marker-dep,marker-forward,shape-marker}` (the compat checker's "shared marker"), `test/integration/test/upgrade-instructions/platform-paths-an-extension-uses/fixtures/renamed/marker.ts` (a fixture of the last release's names), `upgrade-instructions/releases/**/marker-*` (history).

## 2. Names that must not change

### 2.1 Names stored in databases or files, or read by earlier releases

| Name | Where | Reason |
| --- | --- | --- |
| `_prisma_marker` (SQLite and MySQL table) | `sqlite/1-target/src/core/control-tables.ts`, `sqlite/1-target/src/contract-free/control-bootstrap.ts` 38, `sqlite/2-adapter/src/core/{control-adapter,marker-ledger}.ts`, `mysql/1-mysql/1-target/src/core/control-tables.ts` (12 uses in source) | Existing databases hold it and earlier releases read it. Slice 5 moves its rows to `prisma_signatures`; until then the value stays |
| `prisma_marker_<hash>` (MySQL `GET_LOCK` name) | `mysql/1-mysql/1-target/src/core/marker-lock.ts` 8 | An earlier release still running during a deploy must take the same lock (ADR 338, line 29) |
| `prisma_8.contract.marker` (PostgreSQL advisory lock key) | `postgres/1-target/src/core/migrations/marker-lock.ts` 4 (`MARKER_LOCK_KEY`) | Same reason (ADR 338) |
| `prisma_contract.marker` (the release candidates' PostgreSQL table) | `postgres/1-target/src/core/prisma-tables.ts` 8 (`RELEASE_CANDIDATE_MARKER_TABLE = 'marker'`), the Prisma space's first migration | The first migration finds and moves it, so the name is what release candidates wrote |
| The Prisma space's first migration: `packages/3-targets/postgres/1-target/migrations/20261126T1200_create_prisma_tables/{migration.ts,ops.json}` (77 occurrences in `ops.json`), op ids `_prisma.move-marker`, `_prisma.check-columns.marker`, `_prisma.check-release-candidate-columns.marker` | | They name the release candidates' table. `ops.json` is hashed into the migration's hash; the migration has shipped in dev builds (`v8.0.1-dev.10` and later contain it), so databases may record that hash |
| MongoDB `_prisma_migrations` and its document fields | `mongo/2-adapter/src/core/marker-ledger{,-collection}.ts` | Stored. The fields (`space`, `storageHash`, `profileHash`, `invariants`, …) contain no "marker". Slice 5 moves the collection |
| Error-reference text and messages that quote stored names, such as `Table "prisma_contract"."marker" has column note` (error reference 2097), `CREATE TABLE <table> AS SELECT … FROM "prisma_contract"."marker"` | error reference 2070, 2091–2097; first migration's messages | They name the stored table |
| History: `docs/releases/**` (11 files, 48), `upgrade-instructions/releases/**` (42 files, 207), `skills/prisma-8/upgrading/**` (31 files, 392), `CHANGELOG.md` | | They describe what earlier releases shipped. `record-upgrade-instructions` says historical guides may be corrected but a rename is not a correction |
| Names that pending upgrade scripts map from the last release: `platform-paths-an-extension-uses` (`ContractMarkerRow`, `parseContractMarkerRow`, `MARKER_LOCK_KEY`, `isLiveMarkerRef`, `LIVE_MARKER_REF`, `@prisma/orm-target-postgres/target/marker-lock`) and `facade-paths-an-application-uses` (`target/marker-lock`), with their fixtures under `test/integration/test/upgrade-instructions/*/fixtures/` | | They are the old names a user's code holds; the script must still find them. Their destinations may need the new names (section 6) |
| `packages/9-public/@prisma/orm-target-postgres/api-breaks.json` reasons naming `markerLocation`, `readMarker`, `readAllMarkers`, `marker-lock` | | Records of earlier breaks against `8.0.0-rc.25`. They are rewritten only where a renamed export's record is replaced (section 4) |

### 2.2 "Marker" meaning something else

| Use | Where | Evidence |
| --- | --- | --- |
| `$prismaConfig` config marker: `CONFIG.VERSION_MARKER_MISSING`, `errorConfigVersionMarkerMissing`, `engineMarker` | `errors/src/control.ts` 192–202, `config-loader/src/load.ts` 302, `cli/src/commands/init/prisma7-detect.ts` | Marks a config as Prisma 8's |
| `// use prisma-8` PSL marker: `PRISMA_8_MARKER` | `psl-printer/src/ast-to-print-document.ts` 22, CLI README 580 | |
| PSL parser: `OptionalMarker = SignatureOptionalArgument` (not exported, orm-framework), `stripDocCommentMarker`, `withoutMarker` | `psl-parser/src/attribute-spec/types.ts` 376, `syntax/ast-helpers.ts` 43–56; language server `marker: SyntaxToken` (`semantic-tokens.ts` 392–665) | Note: PSL already uses "signature" for attribute and function signatures (`ArgumentSignature`, `DefaultFunctionSignature`, `SignatureHelp`) |
| Type brands: `SQL_EXPRESSION_MARKER`, `SubqueryMarker`, `RowReturningStatementMarker` | `2-sql-family/1-core/contract/src/sql-expression.ts` 125, `relational-core/src/functions.ts` 35, `expression.ts` 368 (published in orm-family-sql) | Unique-symbol brands |
| Mongo pipeline phantom markers: `UpdateEnabled`, `FindAndModifyEnabled`, `LeadingMatch` | `2-mongo-family/5-query-builders/query-builder/src/markers.ts`, README "Marker gating", ADR 201, `docs/reference/Mongo Pipeline Builder.md`, subsystem doc 10 | |
| Migration graph overlay markers: `contract` and `db` labels on a graph node; `CONTRACT_MARKER_NAME`, `DB_MARKER_NAME`, `MigrationListStylerWithMarkers`, `styleMarkerName`, `plainMarkers`, `hasMarkersFormatter`, `exampleMarkers`, legend text "reserved markers — also typeable as --from/--to tokens" | `cli/src/utils/formatters/migration-graph-labels.ts` 38–43, 416–424, `migration-list-styler.ts`; `docs/reference/Migration Graph Visual Language.md` (4), `migration-graph-rendering.md` (2) | A visual label. The `db` label shows where the database's signature points, so a reader may connect the two; section 6 |
| PostgreSQL row-level-security enablement marker (`@@rls`) | `postgres/1-target/src/core/postgres-rls-enablement.ts`, `postgres/9-facade/src/contract/rls.ts`, `postgres/1-target/test/migrations/rls-enablement-planner.test.ts` ("the contract marker vs …") | A blind replace of "contract marker" would corrupt this test's wording |
| `autoincrement()` "is a Prisma marker for a sequence-backed scalar column" | `contract-psl/src/psl-field-resolution.ts` 439, error reference 1140 | |
| `ts_headline` option `MARKER` regex | `postgres/1-target/src/core/full-text-options.ts` 103 | |
| Public-API tooling: "shared marker" stage, `TYPE_ONLY_MARKER`, `TSC_MARKER`, local `marker` strings | `scripts/public-api/{compat,compat-declarations,api-lines,api-examples,internal-names,signature-levels,flatten}.mjs`, fixtures `scripts/public-api/fixtures/compat/*marker*` | |
| Test fixture field `collectionMethodsTestMarker` | `3-extensions/sql-orm-client/test/fixtures/collection-methods/generated/contract.*`, `test/integration/test/sql-orm-client/fixtures/…` | A model field name |
| Map markers in a demo | `examples/prisma-8-postgis-demo/app/components/map.tsx` (6), `globals.css` | |
| `api-changes.mjs` `MARKER = '<!-- api-changes -->'` | `.github/workflows/scripts/api-changes.mjs` | HTML comment marker |

## 3. User-visible text

### 3.1 Messages in source

Lines of non-comment source that hold "marker" as a word inside a string, per package. A lower bound: a message split over lines is counted once or missed.

| Package | Lines | Examples |
| --- | --- | --- |
| `1-framework/3-tooling/cli` | ~142 | `db verify` help "Check whether the database marker and live schema match your contract" and "Use `--marker-only` for marker-only verification" (`orm/db/verify.ts` 414–449); "Database marker matches contract" (644); "Another process changed the marker and changed it back while db sign was writing it" (`orm/db/sign.ts` 316); "The database has no marker" (`control-api/operations/plan-arguments.ts` 158, `utils/cli-errors.ts` 1026); "Failed to read live DB marker" (`migrate-show.ts` 292); `init` output "records the signing marker" (`commands/init/output.ts` 159); `migrate --advance-ref` help "to the post-apply marker" (`orm/migrate.ts` 440) |
| `1-framework/1-core/errors` | 7 | "No database signature (marker) found"; "Contract hash does not match database marker"; "Marker row is corrupt or incompatible"; "Database error while reading contract marker" (`execution.ts`) |
| `1-framework/3-tooling/migration` | 6 | orphan and drift remediations (`verify-contract-spaces.ts`, `aggregate/verifier.ts`) |
| `2-sql-family/5-runtime/src` | 8 | "Contract marker not found in database", "Contract marker hash does not match runtime contract" (`sql-runtime.ts` 1630–1670) |
| `2-sql-family/9-family/src` | 7 | |
| `3-targets/mysql/1-mysql` | 9 | "Another process held the migration marker lock", "Missing contract marker: expected origin storage hash" (`1-target/src/core/{marker-lock,migrations/runner}.ts`), "recorded in the application space's marker" (`2-adapter/.../marker-ledger.ts` 144) |
| `3-targets/postgres/1-target` | 6 | runner origin messages, "Marker was modified by another process during migration execution." (`runner.ts` 936–1035). The first migration's ~25 messages name the release candidates' table and stay (2.1) |
| `3-targets/mongo/1-target` | 5 | as PostgreSQL's runner |
| `3-targets/sqlite/{1-target,2-adapter}` | 4 + 3 | runner messages; `databaseConfigLocation = "the application space's marker in _prisma_marker"` |
| `3-targets/mongo/2-adapter` | 2 | `databaseConfigLocation`, "Invalid marker doc on _prisma_migrations" |
| `3-targets/postgres/2-adapter` | 2 | |
| `2-mongo-family/9-family/src` | 1 | "Marker missing" (`control-instance.ts` 354) |
| `3-targets/postgres/9-facade/src/init/init-readme.md` | 1 | "signs the marker" (generated into user projects by `init`) |

`databaseConfigLocation` on SQLite, MySQL and MongoDB is a phrase built from the stored table name ("the application space's marker in `_prisma_marker`"); it must keep the table name and change the noun.

### 3.2 Documentation, skill and examples

| Place | Files | Occurrences | Notes |
| --- | --- | --- | --- |
| `docs/glossary.md` | 1 | 9 | Entry "Marker" (line 274) and its anchor `#marker`, linked 4 times from the glossary itself; "Ledger", "Database configuration", "Change policy", "Drift" and "db verify" entries use it. No "Signature" entry exists |
| `docs/reference/error-reference.md` | 1 | 63 | Eleven code headings (1.1), the `CONTRACT` namespace description (line 21), payload fields (1.2) |
| other `docs/reference/*` | 8 | 14 | `Migration Graph Visual Language.md` and `migration-graph-rendering.md` are the overlay sense (2.2); `extensions-glossary.md` 1, `capabilities.md` 1, `framework-gaps.md` 1, `typescript-patterns.md` 1, `cli-e2e-test-patterns.md` 1 |
| subsystem docs `docs/architecture docs/subsystems/` | 8 | 132 | `7. Migration System.md` 66, `4. Runtime & Middleware Framework.md` 22, `1. Data Contract.md` 15, `10. MongoDB Family.md` 12, `5. Adapters & Targets.md` 8, `3. Query Lanes.md` 4, `8. CI Integration.md` 3, `9. No-Emit Workflow.md` 2 |
| ADRs | 86 | 707 | Most: ADR 123 (69), 021 (39), 122 (30), 042 (27), 333 (21), 198 (21), 208 (20), 212 (19), 201 (19, phantom-marker sense), 190 (16), 320 (15). `ADR-INDEX.md` 11 |
| other docs | 15 | ~110 | `docs/design/10-domains/migration/README.md` 29, `Architecture Overview.md` 14, `design/04-inspirations/migrations/established-conventions.md` 13 (its verdict "adopt 'marker' and 'ledger' as user-facing terms", which this slice reverses), `ADR-INDEX.md` 11, `CLI Style Guide.md` 9, `commands/SUMMARY.md` 7, `design/10-domains/migration/user-journeys.md` 7, `patterns/adapter-spi.md` 7, `Telemetry.md` 4 |
| CLI README `packages/1-framework/3-tooling/cli/README.md` | 1 | 70 | Flag, JSON samples, control API table, `PN-RUN-3001` text (already stale) |
| other package READMEs | `2-sql-family/5-runtime/README.md`, `3-extensions/supabase/README.md` (4: `verifyMarker`, the four `CONTRACT.MARKER_*` warnings), `pgvector/README.md` (1), `2-mongo-family/5-query-builders/query-builder/README.md` (overlay-free, phantom sense) | | |
| shipped skill `skills/prisma-8` (outside `upgrading/`) | 9 | 103 | `references/migrations.md` 39, `migration-review.md` 20, `migration-model.md` 12, `debug.md` 11, `quickstart.md` 11, `SKILL.md` 4, `contract.md` 3, `runtime.md` 2, `feedback.md` 1. (The brief's `skills-contrib/` holds only repository skills: 2 files, 4 unrelated mentions) |
| examples | 14 | 58 | READMEs: `prisma-8-demo` 3, `prisma7-adoption` 6, `prisma-8-demo-mysql` 1, `prisma-8-demo-mariadb` 1; tests: `multi-extension-monorepo/test/e2e.integration.test.ts` 19, `retail-store/test/migration-chain.test.ts` 5, `prisma-8-demo/test/utils/control-client.ts` 5, `prisma7-adoption/test/*` 4 (assert `markerHash` in `db migrate --json`); `prisma-8-demo/scripts/seed.ts` 1; `prisma-8-postgis-demo` 7 (map sense) |
| pending upgrade fragments `upgrade-instructions/pending/` | 18 | 237 | Unreleased; they ship in the same release as this slice if it lands first: `contract-hash-inputs/app` 19 ("in its marker", "has no marker"), `prisma-tables-in-prisma-schema` 22 + 12, `database-config-read/extension` 16, `runtime-marker-check-only-warns/app` 11, `prisma-signatures-and-config/app` 8; the two scripts with 18 each are old-name maps (2.1) |
| `recordings/` | 37 | ~1,025 | 1.8 |

## 4. Mechanisms that must be fed

**Removed error codes.** `pnpm api:compat:error-codes` (`scripts/public-api/error-codes.mjs`, CI job "Find error codes in the last release's published code that are not in this build's", `.github/workflows/ci.yml` 194) collects every dotted code written as a string literal in each package's built `dist` (`codesInBuiltText` in `scripts/list-error-codes.mjs`), for the last release (`8.0.0-rc.25`, from the registry tarballs) and for this build. A code in the release's code and not in the build's fails unless `packages/9-public/removed-error-codes.json` records it as `{ "code", "lastRelease", "replacedBy", "reason" }` (`scripts/public-api/records.mjs` 14–17, 104). That file does not exist yet; this slice creates it. `replacedBy` must itself appear in the build's code, or the record is a problem. A record for a code still present also fails. Each record changed must be named by its code in the pull request's `## API changes` section (`.github/workflows/scripts/api-changes.mjs` 284). No previous rename used the file: it was added by prisma/orm#31245 and is empty in history. All eleven codes of 1.1 are literals in rc.25's `dist` (a code only compared, or only exported by a never-called factory, still counts), so each needs a record, including `CONFIG.FAMILY_READ_MARKER_REQUIRED` and `CONTRACT.MARKER_REQUIRED` whether renamed or removed (`replacedBy: null` if removed). The run needs `pnpm build` and network; take its printed `to record it:` lines from CI.

**Error reference.** `pnpm check:error-reference` (`list-error-codes.mjs --verify docs/reference/error-reference.md`) fails when a code in source has no entry. Rename the eleven headings. The docs site builds its error-reference page by running the same script against a checkout of this repository (`--root`), and `docsUrlFor(code)` links to an anchor per code, so old anchors stop resolving once the docs site rebuilds.

**API lists and break records.** `pnpm api:update` (`scripts/public-api/api.mjs update`) regenerates every `api.txt` from built declarations; `pnpm api:check` (CI) fails when a committed one differs. Both need `pnpm build`. `pnpm api:compat` (CI, needs build and network) reports each renamed export as a break against `8.0.0-rc.25` and prints a record `{ "path", "export", "test", "kind", "lastRelease", "fingerprint", "reason" }` per break; copy them into each package's `api-breaks.json` (`docs/Public API Compatibility.md` 217–226: "Before release 8.0 a rename is a break you record"). The fingerprint covers the export's lines and the types it uses, so a record stops applying when either changes again; existing records whose fingerprints the rename changes must be re-recorded (`projects/prismas-own-tables/tools/fix-fingerprints.py` and `merge-api-breaks.py` from slices 1–3 automate this from a CI log). Expect records in orm-framework, orm-family-sql, orm-family-mongo, orm-target-postgres, orm-target-sqlite, orm-target-mysql, orm-target-mongo and orm-toolchain, plus every facade that forwards them. A removed path (`./target/marker-lock`) is `test: "path"`, and `pnpm api:break-reasons` checks that its reason names the new path and each renamed name. Every changed `api.txt` line and record must be named in the description's `## API changes` section (a package name on a line with a reason covers all its changes).

**Value sets.** `pnpm api:sets` (`scripts/public-api/value-sets.mjs`, CI) reads the committed `api.txt` files: a renamed declared set (`MarkerReadResult`, `VerifyMarkerOption`) fails until its entry in `value-sets.json` names the new type. No build needed.

**Other `api.txt` checks with no build.** `pnpm api:internal-names` and `pnpm api:signature-levels` read committed `api.txt`; renames do not affect them. `api:internal-names` is a model for a check that keeps "marker" out of published names afterwards (section 6).

**Upgrade instructions.** `pnpm check:upgrade-coverage --mode pr --prev <base> --head <head>` (`scripts/check-upgrade-coverage.mjs`) requires a fragment for each audience whose directories the pull request changes: `examples/` (app) and `packages/3-extensions/` or a target facade `packages/3-targets/*/9-facade/` (extension). This slice changes all of them (`verifyMarker` in Supabase and the facades' tests and docs), so it writes `upgrade-instructions/pending/<name>/app/instructions.md` and `…/extension/instructions.md`. Format: `skills-contrib/record-upgrade-instructions/SKILL.md`: YAML `changes[]` with `id`, `summary`, `detection` (`glob`, `matches` regexes tested against the whole file with no flags), and `script` relative to `instructions.md`; the script is TypeScript Node runs directly (Node 24 type stripping, no `tsx`), takes a project root, walks it skipping `node_modules`, `dist`, `build` and dot folders, prints each changed file, and is idempotent. A model with a rename map: `upgrade-instructions/pending/platform-paths-an-extension-uses/extension/scripts/platform-paths-an-extension-uses/platform-paths-an-extension-uses.ts` (an import-aware rename of names, including `isPrismaInternalError` → `isPrismaInvariantError` as identifier and string literal, lines 1434–1842). Its tests live in `test/integration/test/upgrade-instructions/<fragment-name>/` with a `SCRIPT_PATHS` constant and `fixtures/`. The script should rewrite: `verifyMarker` option keys; the eleven code strings; `--marker-only` in scripts, `package.json` and CI files; imports and uses of the renamed exports for extension authors; the published path `@prisma/orm-target-mysql/target/marker-lock`. Reading `.marker`/`.markerHash` from `--json` output in a user's script cannot be found reliably; the prose says to search for it. Validation by execution (the skill's section of that name) applies.

**Lint ratchets.** `pnpm lint:ratchets` (`scripts/lint-ratchets.mjs`) counts `no-bare-cast` and `no-bare-throw` sites against the merge base and `no-family-vocabulary` sites against `scripts/framework-vocabulary-thresholds.json`. A rename adds no cast or throw; moving a file keeps its line counts. Nothing there names "marker". `pnpm lint:agent` skips it, so run it once before pushing (it runs Biome over the repository: a heavy command, under the machine's lock).

**Fixtures and snapshots that pin the names.**

- `packages/3-targets/postgres/9-facade/test/init/__snapshots__/init-contribution.test.ts.snap` (the generated `init-readme.md` text) and `packages/3-targets/mysql/3-live-tests/test/__snapshots__/rendered-statements.test.ts.snap`.
- CLI test fixtures `cli/test/orm/fixtures/{migrate-show-project,status-database}.ts`, `cli/src/control-api/testing/fixture-client.ts` (a testing client in `src`), `test/integration/test/fixtures/cli/*`.
- Journey tests that assert output text, codes and JSON fields: 179 files under `test/integration` (1,114 occurrences), 7 under `test/e2e` (20).
- `examples/last-release-errors.json`: records type errors of the last release's example apps against this build (`pnpm api:compat:examples`). At `v8.0.0-rc.25` the apps use no renamed type; they assert `markerHash` in `db migrate --json` only at run time (`examples/prisma7-adoption/test/{handover,upgrade-ignore}.test.ts`), which the type check does not see. So no record is expected; confirm from CI.
- `pnpm fixtures:check` re-emits fixture contracts; nothing in a contract names the marker, so no change is expected.
- `pnpm lint:doc-links` checks links: the glossary anchor `#marker` and links to the three ADR files if they are renamed.
- CLI recordings regenerate through `.github/workflows/record-cli.yml`.

## 5. Size and order of work

### 5.1 Size per area

Files and occurrences of "marker" in any case, all senses (section 2 is inside these numbers).

| Area | Files | Occurrences | Of which non-test source | Of which tests |
| --- | --- | --- | --- | --- |
| `packages/1-framework` | 281 | 4,203 (1,025 in recordings) | 98 files, 1,319 | 138 files, 1,725 |
| `packages/2-sql-family` | 75 | 954 | 25, 275 | 48, 641 |
| `packages/2-mongo-family` | 26 | 228 | 15, 140 | 9, 81 |
| `packages/3-targets` | 215 | 2,532 | 59, 792 | 140, 1,502 |
| `packages/3-extensions` | 30 | 122 | 3, 8 | 25, 102 |
| `packages/9-public` | 25 | 720 | generated `api.txt` (256 lines) and `api-breaks.json` | |
| `test/integration` | 179 | 1,114 | | all |
| `test/e2e` | 7 | 20 | | all |
| `docs` (live) | ~119 | ~1,270 | ADRs 707 | |
| `docs/releases` (history) | 11 | 48 | not changed | |
| `examples` | 14 | 58 | | |
| `upgrade-instructions/pending` | 18 | 237 | | |
| `skills/prisma-8` (live) | 9 | 103 | | |
| `skills-contrib` | 2 | 4 | unrelated | |
| `scripts` | 20 | 68 | mostly unrelated (2.2) | |

That matches the plan's estimate of about 200 source files and 500 test files.

### 5.2 What a codemod can do, and what needs reading

- **Compound identifiers: a guarded text replace from a fixed table.** A language-service rename (ts-morph `findRenameLocations`) does not work across packages here: each package resolves another's `@internal/*` import to its built `dist/*.d.mts`, so a rename stops at the package boundary. Instead, write the old → new table of sections 1.5 and 1.6 (about 200 entries, each a distinct compound such as `ContractMarkerRecord`, `readAllMarkers`, `markerLocation`) and replace each with word boundaries (`\bContractMarkerRecord\b`) in `.ts`, `.mts`, `.mjs`, `.md` and `.json` files under `packages/`, `test/`, `examples/`, `docs/`, `skills/prisma-8/` and `upgrade-instructions/pending/`, excluding the paths of section 2.1, the pending scripts' old-name maps and their fixtures, `api.txt` (regenerated) and `api-breaks.json` (re-recorded). Leave out the identifiers of section 2.2 by not listing them. `scripts/codemods/platform-internal-names.mjs` is the repository's model for such a codemod. Run it per name group and type-check after.
- **Error codes: an exact string replace** of the eleven codes, with the same exclusions. Safe because each code is unique text.
- **File renames: `git mv`** of the files in 1.8, then the same replace on the import specifiers (`./marker-ledger` → `./signature-ledger`, `@internal/target-mysql/marker-lock`, the `tsdown.config.ts` entries and the facade's `package.json`/`src-gen` export).
- **Needs a person reading each occurrence:** the bare words `marker`, `markers`, `Marker` (about 1,000 in source, more in tests): local variables can follow mechanically, but property keys that reach JSON output (1.4), strings that name the stored `marker` table (2.1), and the overlay and RLS senses (2.2) cannot be told apart by text. Every message and help text (3.1), which becomes "contract signature" in sentences, not a word swap ("the marker" → "the contract signature", "marker row" → "signature row"?). Every doc, ADR, glossary entry, skill page and pending fragment (3.2). Test expectations of message text follow the messages.

### 5.3 Splitting the work

Each dispatch must leave the repository type-checking, which needs `pnpm build` after exported types change (one build per dispatch, under the machine's lock). Since a renamed export breaks every consumer at once, split by kind of change, not by layer:

1. **Names (codemod).** The table of compound identifiers, the eleven error codes and their constants, the JSON output keys and `meta` fields (1.2, 1.4), the CLI flag and mode, the `verifyMarker` option (once section 6 settles its name), the log scope, the value-set kinds, file renames and the published MySQL path. Update tests only where they name these. Then `pnpm build` and `pnpm api:update`; add `removed-error-codes.json`, `value-sets.json` changes and the API-break records from CI's report. Type-checks and the touched packages' tests pass, but messages still say "marker".
2. **Words (reading).** Every message, help text and `fix`/`why` in source (3.1), with the test expectations that quote them; the generated `init-readme.md`; `recordings/config.ts`. Then the docs: glossary entry "Contract signature" replacing "Marker", error reference, CLI README, other READMEs, subsystem docs, ADRs in place, design docs, the shipped skill, examples' READMEs, and the pending fragments' prose. A doc change that teaches is reviewed by fresh agents (`doc-review` skill).
3. **Upgrade instructions.** The app and extension fragments with their codemod script and its integration tests, validated by execution against `examples/` and `packages/3-extensions/`. Can run in parallel with step 2 once step 1 fixes the names.

The query aliases `__prisma_…` → `prisma_…` that ride along (plan, slice 4) are separate and small: 66 occurrences in 16 files (`3-extensions/sql-orm-client/src` 4 files, its tests 8, `1-framework/0-foundation/contract`, `sqlite/2-adapter`, `mysql/3-live-tests`, one integration snapshot, ADR 338). They fit step 1.

## 6. Open points

Things the design does not settle, each with the options:

1. **The name of `verifyMarker`.** The rule and the plan give `verifySignature`, which every JavaScript developer reads as checking a cryptographic signature; on `supabase()`, beside `jwtSecret` and `jwksUrl`, `verifySignature: false` reads as turning off JWT verification. Options: `verifySignature` as planned; `verifyContractSignature` (matches the prose term "contract signature"); `checkContractSignature`. `VerifyMarkerOption` follows.
2. **"Signature hash".** `markerHash` (error `meta`, `db migrate --json`, `InstalledSpacePosition`, `MarkerCheckResult`), `currentMarkerHash`, `databaseMarkerHashBySpace`, `MarkerHashes` become "signature hash", which reads as a hash of a signature. Options: accept it; `signedHash` / `signedStorageHash` (the hash the database is signed with); `signatureStorageHash` throughout, matching `signatureStorageHash` in 1.2.
3. **`SpaceSignature` already exists** and means the outcome of signing a space. After the rename it competes with "signature" as the record, and `SpaceMarkerConflict` → `SpaceSignatureConflict` reads as one of its members. Options: keep `SpaceSignature` and accept the overlap; rename the outcome (for example `SpaceSigningOutcome`, `SpaceSignResult`) in the same break.
4. **Two codes that do nothing.** `CONTRACT.MARKER_REQUIRED` (factory never called) and `CONFIG.FAMILY_READ_MARKER_REQUIRED` (documented as reserved, never raised), with their published factories `errorMarkerRequired` and `errorFamilyReadMarkerSqlRequired`. Options: rename both, keeping reserved codes for all of Prisma 8; remove both, recorded with `replacedBy: null`, and correct the error reference, which says the first is raised.
5. **`MIGRATION.MARKER_MISMATCH` beside `CONTRACT.MARKER_MISMATCH`.** The rule keeps two codes that differ only in namespace and mean different things. Options: rename both by the rule; give the migration one a name that says what it is, by analogy with `MIGRATION.MARKER_NOT_IN_HISTORY` (for example `MIGRATION.SIGNATURE_NOT_IN_GRAPH`).
6. **Names slice 5 deletes or re-values.** `bootstrapSignMarkerQueries` (PostgreSQL returns `[]`), `buildSignMarkerBootstrapQueries`, and `MARKER_TABLE_NAME = '_prisma_marker'` on SQLite and MySQL are public. Slice 5 removes the bootstrap and replaces the tables, but slice 5 may end as standalone tickets for Early Access targets, and then these names ship in 8.0.0 with "marker". Options: rename now (`bootstrapSignSignatureQueries` is awkward, and `SIGNATURE_TABLE_NAME = '_prisma_marker'` misleads; alternatives are `bootstrapSignQueries` and `RELEASE_CANDIDATE_SIGNATURE_TABLE`-style names that say the table is the old one); stop publishing them now (they are bootstrap internals the runner calls, and the design removes them); or make slice 5's removal a requirement before 8.0.0. The plan's "Done means" ("No 'marker' remains where a user or a tool can see it") needs one of these.
7. **The CLI flag `--marker-only`.** Options: rename with no alias, as the repository's no-backward-compatibility rule says, and tell release-candidate users through the upgrade script (CI files and `package.json` scripts); keep `--marker-only` as a hidden alias until 9.0, which then becomes a name kept for all of Prisma 8.
8. **ADR file names.** ADR 021 "Contract Marker Storage", 042 "Contract Marker Evolution" and 333 "The runtime's signature check only warns" carry the word in their titles; 28 links point at them. The design says those records are updated in place. Options: rename the files and fix the links (`lint:doc-links` checks them); keep the file names as historical identifiers and update only the text.
9. **Pending fragments that ship in the same release.** `runtime-marker-check-only-warns`, `database-config-read`, `prisma-tables-in-prisma-schema`, `prisma-signatures-and-config` and `contract-hash-inputs` are not released yet and teach the old names and the word "marker". If slice 4 lands before the release, a user reading the assembled guide meets names that no longer exist. Options: rewrite their prose and names in this slice (they are unreleased, so this is not a history edit); leave them and rely on the release preparer, who "resolves ordering, overlap and duplicate IDs" (`upgrade-instructions/README.md` step 3), with a note. Related: `platform-paths-an-extension-uses` moves `ContractMarkerRow` and `parseContractMarkerRow` to `@prisma/orm-family-sql/family/verify`; with this slice those names are also renamed, so either that script maps straight to the new names or the release guide orders this slice's script after it.
10. **The graph overlay word "marker".** The `contract` and `db` labels in `migration status`/`migrate --show` graphs are called "markers" in the legend ("reserved markers — also typeable as --from/--to tokens") and in two reference docs. It is another meaning and could stay, but the `db` label points at the database's contract signature, so a user may read "db marker" as the old term. Options: leave it; call the labels "labels" or "overlays" in the user-visible legend only.
11. **Consumers outside this repository.** Prisma CLI (`prisma/prisma-cli`), Composer and Console may pass `--marker-only`, read `marker`/`markerHash` from `--json`, or match `CONTRACT.MARKER_*` codes. This research stayed inside the worktree and did not check them. The spec should require a search of those repositories before the release that ships the rename, and order releases as the cross-repository release chain requires.
12. **A check that keeps the word out.** Nothing stops "marker" from coming back in a published name after this slice. Options: none; extend `api:internal-names` (which bans "internal" in published names) or copy `scripts/lint-legacy-name.mjs` (which bans the old product name with listed allowances) to ban "marker" in published names, messages and docs outside the senses of section 2.2.

What the code shows the design or plan has wrong or incomplete:

- **There are eleven codes, not ten.** `CONFIG.FAMILY_READ_MARKER_REQUIRED` was not counted, and the plan's "Records for renamed codes" names only `CONTRACT.MARKER_*`; the five `MIGRATION.MARKER_*` codes need records too. The record file `packages/9-public/removed-error-codes.json` does not exist yet.
- **The JSON output has more than "the `marker` object".** Also `markerHash` at the top of `db migrate --json`, `perSpace[].marker`, `marker` in `db update --json`, the `'orphanMarker'` violation kind and `'markerChanged'` reason inside error envelopes, and the runtime log's `scope: 'marker-verification'`.
- **A published import path is affected:** `@prisma/orm-target-mysql/target/marker-lock`.
- **The error reference says `CONTRACT.MARKER_REQUIRED` is raised by commands; no code raises it.**
- **The skill is `skills/prisma-8`, not `skills-contrib/`;** its live pages have 103 occurrences in 9 files, fewer than the research's 230 lines (which counted `upgrading/` history).
- **The design's statement that every name changes cannot hold for the stored names until slice 5:** `_prisma_marker`, `MARKER_TABLE_NAME`'s value and the MongoDB collection stay in slice 4, and the public constants and bootstrap methods that name them need a decision (open point 6).
