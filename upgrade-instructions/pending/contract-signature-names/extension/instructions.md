---
changes:
  - id: contract-signature-flag
    summary: |
      `prisma db verify --marker-only` is now `prisma db verify --signature-only`; the old flag is refused. Run this guide's colocated script: it changes the flag in `package.json` scripts, CI workflow files, shell scripts, Markdown and code, on each line that also says `verify`.
    detection:
      glob: "**/*"
      matches:
        - 'verify[^\n]*--marker-only(?![\w-])'
    script: ./scripts/contract-signature-names/contract-signature-names.ts
  - id: contract-signature-error-codes
    summary: |
      Nine error codes say SIGNATURE where they said MARKER, such as `CONTRACT.MARKER_MISSING`, now `CONTRACT.SIGNATURE_MISSING`. `CONTRACT.MARKER_REQUIRED` and `CONFIG.FAMILY_READ_MARKER_REQUIRED`, which no command raised, are gone. The script renames the nine wherever they are written; remove code that matches the two removed ones.
    detection:
      glob: "**/*"
      matches:
        - '(?<![\w.])(?:CONTRACT|MIGRATION)\.MARKER_[A-Z_]+'
        - 'CONFIG\.FAMILY_READ_MARKER_REQUIRED'
    script: ./scripts/contract-signature-names/contract-signature-names.ts
  - id: contract-signature-json-fields
    summary: |
      In `--json` output the field `marker` is now `signature` (in `db verify`, `db init`, `db update` and each `perSpace` entry of `db init`, `db update` and `db migrate`), `markerHash` of `db migrate` is `signatureHash`, the `db verify` mode `marker-only` is `signature-only`, and the error values `orphanMarker` and `markerChanged` are `orphanSignature` and `signatureChanged`. The script renames them where it can tell they are Prisma's; the guide says how to find the rest.
    detection:
      glob: "**/*"
      matches:
        - '--json[\s\S]*\.marker(?:Hash)?(?![\w$])'
        - '\bdb\s+(?:verify|init|update|migrate)\b[^\n]*--json[^\n]*\.marker'
        - "['\"`](?:orphanMarker|markerChanged|marker-only)['\"`]"
    script: ./scripts/contract-signature-names/contract-signature-names.ts
  - id: contract-signature-published-names
    summary: |
      Every name the platform packages published with Marker in it says Signature, such as `ContractMarkerRecord`, now `ContractSignatureRecord`, and the adapter methods `readMarker`, `readAllMarkers`, `initMarker` and `updateMarker`, now `readSignature`, `readAllSignatures`, `initSignature` and `updateSignature`; the outcome of signing a space, `SpaceSignature`, is `SpaceSignOutcome`. The path `@prisma/orm-target-mysql/target/marker-lock` is `@prisma/orm-target-mysql/target/signature-lock`. The script renames them in each file that imports from an `@prisma/orm-*` package.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '@prisma/orm-[\s\S]*(?<![\w$])(?:buildSignMarkerBootstrapQueries|MARKER_LOCK_TIMEOUT_SECONDS|withMarkerReadErrorHandling|bootstrapSignMarkerQueries|VERIFY_CODE_MARKER_MISSING|databaseMarkerHashBySpace|ContractMarkerRecordLike|currentMarkerStorageHash|currentMarkerInvariants|readMarkerDiscriminated|SpaceMarkerHashConflict|parseContractMarkerRow|rethrowMarkerReadError|errorMarkerReadFailed|errorMarkerRowCorrupt|ContractMarkerRecord|contractHashAtMarker|parseMarkerRowSafely|SpaceMarkerConflict|errorMarkerMissing|MarkerCheckSection|VerifyMarkerOption|acquireMarkerLock|ContractMarkerRow|currentMarkerHash|MarkerCheckResult|MarkerDestination|MarkerSwapFailure|markerRowsBySpace|markerSwapFailure|releaseMarkerLock|SpaceMarkerRecord|MarkerOperations|MarkerReadResult|markerInvariants|markersBySpaceId|sameMarkerHashes|holdMarkerLock|markerLocation|readAllMarkers|SpaceSignature|withMarkerLock|currentMarker|markerChanged|orphanMarkers|insertMarker|MarkerHashes|MarkerInsert|MarkerReader|markerReader|orphanMarker|updateMarker|verifyMarker|markerCheck|markerDrift|initMarker|lockMarker|markerHash|readMarker|skipMarker|markerOps)(?![\w$])'
        - '@prisma/orm-target-mysql/target/marker-lock'
    script: ./scripts/contract-signature-names/contract-signature-names.ts
---

# The contract marker is now the contract signature

Each database records, per contract space, which contract it was last signed with: the contract's hashes, when it was signed, and the invariants it holds. Prisma called this record the contract marker; it is now the contract signature, after `db sign`, the command that writes it. Every name the platform packages published with the old word now says signature.

If you do nothing:

- An extension or target that imports a renamed name, such as `ContractMarkerRecord` or `MarkerDestination`, no longer type-checks, and an import of `@prisma/orm-target-mysql/target/marker-lock` fails to resolve.
- A target that implements `SqlControlAdapter` or `MongoControlAdapter` no longer implements them: the methods are now `readSignature`, `readAllSignatures`, `initSignature`, `updateSignature` and the others below, and the property `markerLocation` is `signatureLocation`.
- Code that matches an error code such as `CONTRACT.MARKER_MISSING` stops matching, and a runner that returns `MIGRATION.MARKER_ORIGIN_MISMATCH` or `MIGRATION.MARKER_CAS_FAILURE` no longer type-checks against `SqlMigrationRunnerErrorCode` or `MongoMigrationRunnerErrorCode`.
- A CI step or script that runs `prisma db verify --marker-only` fails.

Nothing in the database changes: no table, column, row, lock name or grant is renamed, so no SQL and no new grant is needed. On SQLite and MySQL the table is still named `_prisma_marker`, and a target's own tables keep their names.

## `contract-signature-flag`, `contract-signature-error-codes`, `contract-signature-json-fields`, `contract-signature-published-names`

### What changed

The flag, the codes and the `--json` fields change as for an application: `db verify --marker-only` is `--signature-only`; the nine codes `CONTRACT.MARKER_*` and `MIGRATION.MARKER_*` say `SIGNATURE`; `CONTRACT.MARKER_REQUIRED` and `CONFIG.FAMILY_READ_MARKER_REQUIRED` and their factories `errorMarkerRequired` and `errorFamilyReadMarkerSqlRequired` are gone; the `--json` fields `marker` and `markerHash` are `signature` and `signatureHash`; the error values `orphanMarker` and `markerChanged` are `orphanSignature` and `signatureChanged`.

The published path `@prisma/orm-target-mysql/target/marker-lock` is `@prisma/orm-target-mysql/target/signature-lock`. Each published name below is renamed:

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
| `errorMarkerMissing` | `errorSignatureMissing` |
| `errorMarkerReadFailed` | `errorSignatureReadFailed` |
| `errorMarkerRowCorrupt` | `errorSignatureRowCorrupt` |
| `holdMarkerLock` | `holdSignatureLock` |
| `initMarker` | `initSignature` |
| `insertMarker` | `insertSignature` |
| `lockMarker` | `lockSignature` |
| `MARKER_LOCK_TIMEOUT_SECONDS` | `SIGNATURE_LOCK_TIMEOUT_SECONDS` |
| `markerChanged` | `signatureChanged` |
| `markerCheck` | `signatureCheck` |
| `MarkerCheckResult` | `SignatureCheckResult` |
| `MarkerCheckSection` | `SignatureCheckSection` |
| `MarkerDestination` | `SignatureDestination` |
| `markerDrift` | `signatureDrift` |
| `markerHash` | `signatureHash` |
| `MarkerHashes` | `SignatureHashes` |
| `MarkerInsert` | `SignatureInsert` |
| `markerInvariants` | `signatureInvariants` |
| `markerLocation` | `signatureLocation` |
| `MarkerOperations` | `SignatureOperations` |
| `markerOps` | `signatureOps` |
| `MarkerReader` | `SignatureReader` |
| `markerReader` | `signatureReader` |
| `MarkerReadResult` | `SignatureReadResult` |
| `markerRowsBySpace` | `signatureRowsBySpace` |
| `markersBySpaceId` | `signaturesBySpaceId` |
| `MarkerSwapFailure` | `SignatureSwapFailure` |
| `markerSwapFailure` | `signatureSwapFailure` |
| `orphanMarker` | `orphanSignature` |
| `orphanMarkers` | `orphanSignatures` |
| `parseContractMarkerRow` | `parseContractSignatureRow` |
| `parseMarkerRowSafely` | `parseSignatureRowSafely` |
| `readAllMarkers` | `readAllSignatures` |
| `readMarker` | `readSignature` |
| `readMarkerDiscriminated` | `readSignatureDiscriminated` |
| `releaseMarkerLock` | `releaseSignatureLock` |
| `rethrowMarkerReadError` | `rethrowSignatureReadError` |
| `sameMarkerHashes` | `sameSignatureHashes` |
| `skipMarker` | `skipSignature` |
| `SpaceMarkerConflict` | `SpaceSignatureConflict` |
| `SpaceMarkerHashConflict` | `SpaceSignatureHashConflict` |
| `SpaceMarkerRecord` | `SpaceSignatureRecord` |
| `SpaceSignature` | `SpaceSignOutcome` |
| `updateMarker` | `updateSignature` |
| `VERIFY_CODE_MARKER_MISSING` | `VERIFY_CODE_SIGNATURE_MISSING` |
| `withMarkerLock` | `withSignatureLock` |
| `withMarkerReadErrorHandling` | `withSignatureReadErrorHandling` |

The client option `verifyMarker` is now `verifyContractSignature`, and its type `VerifyMarkerOption` is `VerifyContractSignatureOption`. The option turns on or off the check the client makes, on its first use of the database, of the database's contract signature against the contract the application carries. It is not named `verifySignature`, because beside options such as `jwtSecret` on `supabase()` that would read as checking a cryptographic signature. An extension that builds a client, or passes the option through, renames it; the script does so in each file that imports from an `@prisma/orm-*` package.

### Run the script

Commit your work first. Then run the script that sits beside this guide in the `prisma-8` skill, with the folder to work on; `.` is the working directory, which is also the default. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/extension/upgrades/<this upgrade>/scripts/contract-signature-names/contract-signature-names.ts .
```

It is the same script as the application guide's. In a code file that imports from an `@prisma/orm-*` package it renames each name in the table wherever it appears in the file: imports, types, the methods a target implements, and calls. It also renames the path, the flag, the codes, the two error values and the `--json` fields, as the application guide says, prints each file it changed, and a second run changes nothing.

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

### Change by hand what the script cannot

- **The two removed codes and factories.** Remove code that calls `errorMarkerRequired` or `errorFamilyReadMarkerSqlRequired`, or matches their codes.
- **A name in a file with no Prisma import.** The script renames names only in a file that imports from an `@prisma/orm-*` package, so it does not touch a project's own `readMarker` or `markerHash` elsewhere. A file that implements a Prisma interface without importing from Prisma, for example through a type imported from another of your files, is left as it was; the type check names each such member. This search lists the old names left:

  ```sh
  grep -rnwE --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build 'ContractMarkerRecord|ContractMarkerRecordLike|ContractMarkerRow|MARKER_LOCK_TIMEOUT_SECONDS|MarkerCheckResult|MarkerCheckSection|MarkerDestination|MarkerHashes|MarkerInsert|MarkerOperations|MarkerReadResult|MarkerReader|MarkerSwapFailure|SpaceMarkerConflict|SpaceMarkerHashConflict|SpaceMarkerRecord|SpaceSignature|VERIFY_CODE_MARKER_MISSING|acquireMarkerLock|bootstrapSignMarkerQueries|buildSignMarkerBootstrapQueries|contractHashAtMarker|currentMarker|currentMarkerHash|currentMarkerInvariants|currentMarkerStorageHash|databaseMarkerHashBySpace|errorMarkerMissing|errorMarkerReadFailed|errorMarkerRowCorrupt|holdMarkerLock|initMarker|insertMarker|lockMarker|markerChanged|markerCheck|markerDrift|markerHash|markerInvariants|markerLocation|markerOps|markerReader|markerRowsBySpace|markerSwapFailure|markersBySpaceId|orphanMarker|orphanMarkers|parseContractMarkerRow|parseMarkerRowSafely|readAllMarkers|readMarker|readMarkerDiscriminated|releaseMarkerLock|rethrowMarkerReadError|sameMarkerHashes|skipMarker|updateMarker|withMarkerLock|withMarkerReadErrorHandling' .
  ```

- **A name of your own that the script renamed.** In a file that imports from Prisma, a name of your own that equals one in the table, such as a local `markerHash`, is renamed too. Review the script's changes.
- **Your target's own table and messages.** A target that stores signatures in a table of its own keeps its table name; rename only what the code calls it, if you want the code to match. Messages your target writes that say "marker" are yours to reword.
