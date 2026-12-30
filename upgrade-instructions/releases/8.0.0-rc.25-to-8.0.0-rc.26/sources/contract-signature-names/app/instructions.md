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
      The names Prisma's packages published with Marker in them say Signature, such as `readMarker`, now `readSignature`, and the client option `verifyMarker`, now `verifyContractSignature`; a type that stands alone in an import says `ContractSignature`, such as `MarkerReadResult`, now `ContractSignatureReadResult`; the outcome of signing a space, `SpaceSignature`, is `SpaceSignOutcome`. The path `@prisma/orm-target-mysql/target/marker-lock` is `@prisma/orm-target-mysql/target/signature-lock`. The script renames a name where a file imports it from an `@prisma/orm-*` package, and a renamed option or method where such a file passes, calls or declares it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\w$])(?:buildSignMarkerBootstrapQueries|MARKER_LOCK_TIMEOUT_SECONDS|withMarkerReadErrorHandling|VERIFY_CODE_MARKER_MISSING|VERIFY_CODE_HASH_MISMATCH|ContractMarkerRecordLike|SpaceMarkerHashConflict|parseContractMarkerRow|rethrowMarkerReadError|errorMarkerReadFailed|errorMarkerRowCorrupt|ContractMarkerRecord|contractHashAtMarker|parseMarkerRowSafely|SpaceMarkerConflict|MarkerCheckSection|VerifyMarkerOption|errorMarkerMissing|ContractMarkerRow|MarkerCheckResult|MarkerDestination|MarkerSwapFailure|SpaceMarkerRecord|acquireMarkerLock|errorHashMismatch|markerSwapFailure|releaseMarkerLock|MarkerOperations|MarkerReadResult|sameMarkerHashes|SpaceSignature|withMarkerLock|MarkerHashes|MarkerInsert|MarkerReader)(?![\w$])[^;]*?\bfrom\s*[''"]@prisma/orm-'
        - '@prisma/orm-[\s\S]*(?:\.\s*(?:bootstrapSignMarkerQueries|databaseMarkerHashBySpace|currentMarkerStorageHash|currentMarkerInvariants|readMarkerDiscriminated|currentMarkerHash|markerRowsBySpace|markerInvariants|markersBySpaceId|holdMarkerLock|markerLocation|readAllMarkers|currentMarker|orphanMarkers|insertMarker|markerReader|updateMarker|verifyMarker|markerCheck|markerDrift|initMarker|lockMarker|markerHash|readMarker|skipMarker|markerOps)(?![\w$])|(?:(?<!\$)\{|[,;])\s*(?:(?:readonly|async|public|private|protected|static|override)\s+)*(?:bootstrapSignMarkerQueries|databaseMarkerHashBySpace|currentMarkerStorageHash|currentMarkerInvariants|readMarkerDiscriminated|currentMarkerHash|markerRowsBySpace|markerInvariants|markersBySpaceId|holdMarkerLock|markerLocation|readAllMarkers|currentMarker|orphanMarkers|insertMarker|markerReader|updateMarker|verifyMarker|markerCheck|markerDrift|initMarker|lockMarker|markerHash|readMarker|skipMarker|markerOps)\s*\??\s*[:(]|\breadonly\s+(?:bootstrapSignMarkerQueries|databaseMarkerHashBySpace|currentMarkerStorageHash|currentMarkerInvariants|readMarkerDiscriminated|currentMarkerHash|markerRowsBySpace|markerInvariants|markersBySpaceId|holdMarkerLock|markerLocation|readAllMarkers|currentMarker|orphanMarkers|insertMarker|markerReader|updateMarker|verifyMarker|markerCheck|markerDrift|initMarker|lockMarker|markerHash|readMarker|skipMarker|markerOps)\s*=)'
        - '@prisma/orm-target-mysql/target/marker-lock'
    script: ./scripts/contract-signature-names/contract-signature-names.ts
---

# The contract marker is now the contract signature

Each database records, per contract space, which contract it was last signed with: the contract's hashes, when it was signed, and the invariants it holds. Prisma called this record the contract marker; it is now the contract signature, after `db sign`, the command that writes it. Every name that carried the old word now says signature.

If you do nothing:

- A CI step or script that runs `prisma db verify --marker-only` fails, because the command no longer knows that flag.
- Code that matches an error code such as `CONTRACT.MARKER_MISSING` or `MIGRATION.MARKER_MISMATCH` stops matching, because Prisma raises `CONTRACT.SIGNATURE_MISSING` and `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. A runtime warning filter on those codes stops filtering.
- A `log` that filters or routes the client's warnings by their scope, `marker-verification`, stops matching them: the scope is now `contract-signature-verification`.
- Code or a `jq` filter that reads `marker` or `markerHash` from a command's `--json` output reads `undefined` or `null`.
- Code that uses the control API's `readMarker`, `readAllMarkers` or the `skipMarker` option no longer type-checks.
- In TypeScript, `verifyMarker: false` on a client no longer type-checks. In JavaScript, or a project that does not type-check, it is ignored without an error, and the check the client makes on its first use of the database comes back on.

Nothing in the database changes: no table, column, row or grant is renamed, so no SQL and no new grant is needed. On SQLite and MySQL the table is still named `_prisma_marker`.

## `contract-signature-flag`, `contract-signature-error-codes`, `contract-signature-json-fields`, `contract-signature-published-names`

### What changed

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

### Run the script

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script that sits beside this guide in the `prisma-8` skill, from the folder that holds the skills copy, usually the project root, and give it the folder to work on; `.` is the working directory, which is also the default. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/app/upgrades/<this upgrade>/scripts/contract-signature-names/contract-signature-names.ts .
```

With another copy, replace `.agents` with `.claude`, `.cursor` or `.windsurf`. Run it from that copy, not from `node_modules`, where Node does not strip the types. It walks the folder, skipping `node_modules`, `dist`, `build` and folders whose name starts with a dot other than `.github`, `.circleci`, `.gitlab` and `.buildkite`, prints each file it changed, and a second run changes nothing. It changes:

- `--marker-only` to `--signature-only` wherever it is written as a whole word, in code, `package.json`, shell scripts, YAML, TOML, Markdown, `Makefile`, `Dockerfile` and `justfile`;
- each of the nine renamed codes, wherever it is written;
- in code, the values `'orphanMarker'`, `'markerChanged'` and `'marker-verification'`, written as strings;
- in a code file that imports a renamed name from an `@prisma/orm-*` package, that import and the file's uses of it, and in a file that imports from such a package, a renamed option or method where the file passes or calls it, such as `verifyMarker: false` or `.readMarker(…)`;
- in a code file that runs `db verify`, `db init`, `db update` or `db migrate` with `--json`, the fields `marker` and `markerHash` where the file reads them, writes them as keys, or destructures them (`const { marker } = …`, `const { marker }: T = …`, `({ marker }) => …`), and the mode `'marker-only'`; and in a script or CI file, `.marker` and `.markerHash` on a line that runs one of those commands with `--json`.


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

### Read the script's changes before you commit them

The script reads your code as text, not as TypeScript, so read its diff, and expect to fix a few lines by hand:

- **Names of your own that match Prisma's.** In a file that imports from an `@prisma/orm-*` package, a name of your own that is in the table of renamed names below is renamed whoever owns it, where it is a member, a key, a property read, or a quoted name after `[` or in `Pick<…>` and `Omit<…>`: your own `{ markerHash: … }`, `pin.currentMarker`, `updateMarker() {}`, `pin['currentMarker']`, `['markerHash', 'lat']` or `Pick<Mine, 'readMarker'>` becomes `signatureHash`, `currentSignature`, `updateSignature`, `pin['currentSignature']`, `['signatureHash', 'lat']` or `Pick<Mine, 'readSignature'>`. In a file that runs `db verify`, `db init`, `db update` or `db migrate` with `--json`, every `.marker`, `marker:` key (in an object, a type literal or an interface, `markerHash?:` included), `'marker'` string and destructured `marker` is renamed, yours included. A variable, parameter, function or export you declare keeps its name, and a destructured field keeps your local name (`const { signature: marker } = …`). Where one of your objects crosses into a file the script did not change, revert the rename, or rename the other file to match.
- **Shapes it misses.** A member destructured under its own name, `const { readMarker, markerLocation } = adapter`, keeps the old names: the script cannot tell your object from Prisma's there, and renaming it would make your own destructuring read `undefined`. TypeScript reports each one; in a JavaScript project nothing does, and the old name reads `undefined` at run time, so read the results of the searches below.
- **Files it can misread.** In `.tsx` and `.jsx`, an apostrophe in JSX text (`<p>Don't …</p>`) and a quote inside a regular expression (`/['"]/`) can make it misjudge where a string ends, and miss or wrongly make a rename after it. Code inside `${…}` in a template literal is not renamed. Read its changes to such files closely, and search them for what is left.

### Change by hand what the script cannot

- **Two codes that are now one.** Code that handled `MIGRATION.MARKER_MISMATCH` and `MIGRATION.MARKER_NOT_IN_HISTORY` apart now has two branches for `MIGRATION.SIGNATURE_NOT_IN_GRAPH`, and only the first is reached: merge them, telling `db migrate`'s error from `migration status`'s warning by the command that raised it.
- **The two removed codes.** Code that matches `CONTRACT.MARKER_REQUIRED` or `CONFIG.FAMILY_READ_MARKER_REQUIRED` handles something no command raises: remove that branch.
- **`--json` output read away from the command.** The script renames `marker` and `markerHash` only in a file that also runs the command. Output saved to a file and read elsewhere, or passed between CI steps, is not renamed. Find the readers with this search, and change each one that reads Prisma's output:

  ```sh
  grep -rnE --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir=upgrading '\.marker(Hash)?\b|\[.marker(Hash)?.\]|\{[^}]*\bmarker(Hash)?\b[^}]*\}[[:space:]]*[=:)]' .
  ```

- **An option or name in a file with no Prisma import.** Options built in a separate object, or a file that uses a Prisma name without importing it from an `@prisma/orm-*` package, keep the old names. This search lists the old names left; change each one that is Prisma's:

  ```sh
  grep -rnwE --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir=upgrading 'ContractMarkerRecord|ContractMarkerRecordLike|ContractMarkerRow|MARKER_LOCK_TIMEOUT_SECONDS|MarkerCheckResult|MarkerCheckSection|MarkerDestination|MarkerHashes|MarkerInsert|MarkerOperations|MarkerReadResult|MarkerReader|MarkerSwapFailure|SpaceMarkerConflict|SpaceMarkerHashConflict|SpaceMarkerRecord|SpaceSignature|VERIFY_CODE_HASH_MISMATCH|VERIFY_CODE_MARKER_MISSING|VerifyMarkerOption|acquireMarkerLock|bootstrapSignMarkerQueries|buildSignMarkerBootstrapQueries|contractHashAtMarker|currentMarker|currentMarkerHash|currentMarkerInvariants|currentMarkerStorageHash|databaseMarkerHashBySpace|errorHashMismatch|errorMarkerMissing|errorMarkerReadFailed|errorMarkerRowCorrupt|holdMarkerLock|initMarker|insertMarker|lockMarker|markerCheck|markerDrift|markerHash|markerInvariants|markerLocation|markerOps|markerReader|markerRowsBySpace|markerSwapFailure|markersBySpaceId|orphanMarkers|parseContractMarkerRow|parseMarkerRowSafely|readAllMarkers|readMarker|readMarkerDiscriminated|releaseMarkerLock|rethrowMarkerReadError|sameMarkerHashes|skipMarker|updateMarker|verifyMarker|withMarkerLock|withMarkerReadErrorHandling' .
  ```

The searches leave out the `upgrading` folder of the skill copy, whose guides name the old names.
