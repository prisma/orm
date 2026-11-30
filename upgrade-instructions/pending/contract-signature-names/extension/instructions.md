---
changes:
  - id: contract-signature-flag
    summary: |
      `prisma db verify --marker-only` is now `prisma db verify --signature-only`; the old flag is refused. Run this guide's colocated script: it changes the flag wherever it is written as a whole word, in `package.json` scripts, CI workflow files, shell scripts, Markdown and code, including an argument array that spreads the command over several lines.
    detection:
      glob: "**/*"
      matches:
        - '(?<![\w-])--marker-only(?![\w-])'
    script: ./scripts/contract-signature-names/contract-signature-names.ts
  - id: contract-signature-error-codes
    summary: |
      Nine error codes are renamed. Six say SIGNATURE where they said MARKER, such as `CONTRACT.MARKER_MISSING`, now `CONTRACT.SIGNATURE_MISSING`; `MIGRATION.MARKER_MISMATCH` and `MIGRATION.MARKER_NOT_IN_HISTORY`, which reported one condition from two commands, are one code, `MIGRATION.SIGNATURE_NOT_IN_GRAPH`; `MIGRATION.MARKER_CAS_FAILURE` is `MIGRATION.CONCURRENT_CHANGE`. `CONTRACT.MARKER_REQUIRED` and `CONFIG.FAMILY_READ_MARKER_REQUIRED`, which no command raised, are gone. The script renames the nine wherever they are written; remove code that matches the two removed ones.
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
---

# The contract marker is now the contract signature

Each database records, per contract space, which contract it was last signed with: the contract's hashes, when it was signed, and the invariants it holds. Prisma called this record the contract marker; it is now the contract signature, after `db sign`, the command that writes it. Every name the platform packages published with the old word now says signature.

If you do nothing:

- An extension or target that imports a renamed name, such as `ContractMarkerRecord` or `MarkerDestination`, no longer type-checks, and an import of `@prisma/orm-target-mysql/target/marker-lock` fails to resolve.
- A target that implements `SqlControlAdapter` or `MongoControlAdapter` no longer implements them: the methods are now `readSignature`, `readAllSignatures`, `initSignature`, `updateSignature` and the others below, and the property `markerLocation` is `signatureLocation`.
- Code that matches an error code such as `CONTRACT.MARKER_MISSING` stops matching, and a runner that returns `MIGRATION.MARKER_ORIGIN_MISMATCH` or `MIGRATION.MARKER_CAS_FAILURE` (now `MIGRATION.SIGNATURE_ORIGIN_MISMATCH` and `MIGRATION.CONCURRENT_CHANGE`) no longer type-checks against `SqlMigrationRunnerErrorCode` or `MongoMigrationRunnerErrorCode`.
- A `log` that filters the client's warnings by their scope, `marker-verification`, stops matching them: the scope is now `contract-signature-verification`.
- In JavaScript, or a project that does not type-check, `verifyMarker: false` on a client is ignored without an error, and the check the client makes on its first use of the database comes back on.
- A CI step or script that runs `prisma db verify --marker-only` fails.

Nothing in the database changes: no table, column, row, lock name or grant is renamed, so no SQL and no new grant is needed. On SQLite and MySQL the table is still named `_prisma_marker`, and a target's own tables keep their names.

## `contract-signature-flag`, `contract-signature-error-codes`, `contract-signature-json-fields`, `contract-signature-published-names`

### What changed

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

The client option `verifyMarker` is now `verifyContractSignature`, and its type `VerifyMarkerOption` is `VerifyContractSignatureOption`. The option turns on or off the check the client makes, on its first use of the database, of the database's contract signature against the contract the application carries. It is not named `verifySignature`, because beside options such as `jwtSecret` on `supabase()` that would read as checking a cryptographic signature.

### Run the script

Commit your work first. Then run the script that sits beside this guide in the `prisma-8` skill, with the folder to work on; `.` is the working directory, which is also the default. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/extension/upgrades/<this upgrade>/scripts/contract-signature-names/contract-signature-names.ts .
```

It is the same script as the application guide's. In a code file that imports a renamed name from an `@prisma/orm-*` package, it renames that import and the file's uses of it; a name the file re-exports keeps the name the file exports (`export { ContractSignatureRow as ContractMarkerRow }`), so your own users are not broken. In a file that imports from such a package, it renames each renamed member where the file reads it (`.readMarker`), writes it as a key (`markerLocation: …`), or declares it in a class, interface or object (`async readMarker(…) {`, `markerLocation = …`, `readMarker = async (…) => …`), and in a type that names it as a string (`Pick<SqlControlAdapter<'postgres'>, 'readMarker'>`, `SqlControlAdapter<'postgres'>['readMarker']`). A variable, parameter, function or export your code declares keeps its name. It also renames the path, the flag, the codes, the values and the `--json` fields, as the application guide says, prints each file it changed, and a second run changes nothing.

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

### Read the script's changes before you commit them

The script reads your code as text, not as TypeScript, so read its diff, and expect to fix a few lines by hand:

- **Names of your own that match Prisma's.** In a file that imports from an `@prisma/orm-*` package, a name of your own that is in the table of renamed names below is renamed whoever owns it, where it is a member, a key, a property read, or a quoted name after `[` or in `Pick<…>` and `Omit<…>`: your own `{ markerHash: … }`, `pin.currentMarker`, `updateMarker() {}`, `pin['currentMarker']`, `['markerHash', 'lat']` or `Pick<Mine, 'readMarker'>` becomes `signatureHash`, `currentSignature`, `updateSignature`, `pin['currentSignature']`, `['signatureHash', 'lat']` or `Pick<Mine, 'readSignature'>`. In a file that runs `db verify`, `db init`, `db update` or `db migrate` with `--json`, every `.marker`, `marker:` key (in an object, a type literal or an interface, `markerHash?:` included), `'marker'` string and destructured `marker` is renamed, yours included. A variable, parameter, function or export you declare keeps its name, and a destructured field keeps your local name (`const { signature: marker } = …`). Where one of your objects crosses into a file the script did not change, revert the rename, or rename the other file to match.
- **Shapes it misses.** A member destructured under its own name, `const { readMarker, markerLocation } = adapter`, keeps the old names: the script cannot tell your object from Prisma's there, and renaming it would make your own destructuring read `undefined`. TypeScript reports each one; in a JavaScript project nothing does, and the old name reads `undefined` at run time, so read the results of the searches below.
- **Files it can misread.** In `.tsx` and `.jsx`, an apostrophe in JSX text (`<p>Don't …</p>`) and a quote inside a regular expression (`/['"]/`) can make it misjudge where a string ends, and miss or wrongly make a rename after it. Code inside `${…}` in a template literal is not renamed. Read its changes to such files closely, and search them for what is left.

### Change by hand what the script cannot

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

- **Your target's own table and messages.** A target that stores signatures in a table of its own keeps its table name; rename only what the code calls it, if you want the code to match. Messages your target writes that say "marker" are yours to reword.

The searches leave out the `upgrading` folder of the skill copy, whose guides name the old names.
