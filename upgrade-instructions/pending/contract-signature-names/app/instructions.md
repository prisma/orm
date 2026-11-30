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
      The names the control API and the platform packages published with Marker in them say Signature, such as `readMarker`, now `readSignature`, and `skipMarker`, now `skipSignature`; the outcome of signing a space, `SpaceSignature`, is `SpaceSignOutcome`. The path `@prisma/orm-target-mysql/target/marker-lock` is `@prisma/orm-target-mysql/target/signature-lock`. The script renames them in each file that imports from an `@prisma/orm-*` package.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '@prisma/orm-[\s\S]*(?<![\w$])(?:buildSignMarkerBootstrapQueries|MARKER_LOCK_TIMEOUT_SECONDS|withMarkerReadErrorHandling|bootstrapSignMarkerQueries|VERIFY_CODE_MARKER_MISSING|databaseMarkerHashBySpace|ContractMarkerRecordLike|currentMarkerStorageHash|currentMarkerInvariants|readMarkerDiscriminated|SpaceMarkerHashConflict|parseContractMarkerRow|rethrowMarkerReadError|errorMarkerReadFailed|errorMarkerRowCorrupt|ContractMarkerRecord|contractHashAtMarker|parseMarkerRowSafely|SpaceMarkerConflict|errorMarkerMissing|MarkerCheckSection|VerifyMarkerOption|acquireMarkerLock|ContractMarkerRow|currentMarkerHash|MarkerCheckResult|MarkerDestination|MarkerSwapFailure|markerRowsBySpace|markerSwapFailure|releaseMarkerLock|SpaceMarkerRecord|MarkerOperations|MarkerReadResult|markerInvariants|markersBySpaceId|sameMarkerHashes|holdMarkerLock|markerLocation|readAllMarkers|SpaceSignature|withMarkerLock|currentMarker|markerChanged|orphanMarkers|insertMarker|MarkerHashes|MarkerInsert|MarkerReader|markerReader|orphanMarker|updateMarker|verifyMarker|markerCheck|markerDrift|initMarker|lockMarker|markerHash|readMarker|skipMarker|markerOps)(?![\w$])'
        - '@prisma/orm-target-mysql/target/marker-lock'
    script: ./scripts/contract-signature-names/contract-signature-names.ts
---

# The contract marker is now the contract signature

Each database records, per contract space, which contract it was last signed with: the contract's hashes, when it was signed, and the invariants it holds. Prisma called this record the contract marker; it is now the contract signature, after `db sign`, the command that writes it. Every name that carried the old word now says signature.

If you do nothing:

- A CI step or script that runs `prisma db verify --marker-only` fails, because the command no longer knows that flag.
- Code that matches an error code such as `CONTRACT.MARKER_MISSING` or `MIGRATION.MARKER_MISMATCH` stops matching, because Prisma raises `CONTRACT.SIGNATURE_MISSING` and `MIGRATION.SIGNATURE_MISMATCH`. A runtime warning filter on those codes stops filtering.
- Code or a `jq` filter that reads `marker` or `markerHash` from a command's `--json` output reads `undefined` or `null`.
- Code that uses the control API's `readMarker`, `readAllMarkers` or the `skipMarker` option no longer type-checks.

Nothing in the database changes: no table, column, row or grant is renamed, so no SQL and no new grant is needed. On SQLite and MySQL the table is still named `_prisma_marker`.

## `contract-signature-flag`, `contract-signature-error-codes`, `contract-signature-json-fields`, `contract-signature-published-names`

### What changed

| Before | Now |
| --- | --- |
| `db verify --marker-only` | `db verify --signature-only` |
| `CONTRACT.MARKER_MISSING`, `CONTRACT.MARKER_MISMATCH`, `CONTRACT.MARKER_READ_FAILED`, `CONTRACT.MARKER_ROW_CORRUPT` | `CONTRACT.SIGNATURE_MISSING`, `CONTRACT.SIGNATURE_MISMATCH`, `CONTRACT.SIGNATURE_READ_FAILED`, `CONTRACT.SIGNATURE_ROW_CORRUPT` |
| `MIGRATION.MARKER_CAS_FAILURE`, `MIGRATION.MARKER_LOCK_TIMEOUT`, `MIGRATION.MARKER_MISMATCH`, `MIGRATION.MARKER_NOT_IN_HISTORY`, `MIGRATION.MARKER_ORIGIN_MISMATCH` | the same with `SIGNATURE` in place of `MARKER` |
| `CONTRACT.MARKER_REQUIRED`, `CONFIG.FAMILY_READ_MARKER_REQUIRED` | gone: no command raised them |
| `--json` field `marker` (`db verify`, `db init`, `db update`, and each `perSpace` entry of `db init`, `db update` and `db migrate`) | `signature` |
| `--json` field `markerHash` (`db migrate`) | `signatureHash` |
| `--json` mode `marker-only` (`db verify`) | `signature-only` |
| error value `orphanMarker` (a contract space violation's `kind`), `markerChanged` (the `reason` of `MIGRATION.SIGNATURE_CAS_FAILURE`) | `orphanSignature`, `signatureChanged` |
| control API: `readMarker`, `readAllMarkers`, the `db verify` option `skipMarker` | `readSignature`, `readAllSignatures`, `skipSignature` |

The client option `verifyMarker` is now `verifyContractSignature`. It turns on or off the check the client makes, on its first use of the database, of the database's contract signature against the contract the application carries; `false` turns it off, as `verifyMarker: false` did. It is not named `verifySignature`, because beside options such as `jwtSecret` on `supabase()` that would read as checking a cryptographic signature. The script renames the option in a file that imports from an `@prisma/orm-*` package, for example `postgres({ contract, url, verifyMarker: false })`.

### Run the script

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script that sits beside this guide in the `prisma-8` skill, from the folder that holds the skills copy, usually the project root, and give it the folder to work on; `.` is the working directory, which is also the default. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/app/upgrades/<this upgrade>/scripts/contract-signature-names/contract-signature-names.ts .
```

With another copy, replace `.agents` with `.claude`, `.cursor` or `.windsurf`. Run it from that copy, not from `node_modules`, where Node does not strip the types. It walks the folder, skipping `node_modules`, `dist`, `build` and folders whose name starts with a dot other than `.github`, `.circleci`, `.gitlab` and `.buildkite`, prints each file it changed, and a second run changes nothing. It changes:

- `--marker-only` to `--signature-only` on each line that also says `verify`, in code, `package.json`, shell scripts, YAML, TOML, Markdown, `Makefile`, `Dockerfile` and `justfile`;
- each of the nine renamed codes, wherever it is written;
- the values `orphanMarker` and `markerChanged`, which only Prisma's errors carry;
- in a code file that imports from an `@prisma/orm-*` package, each renamed name that package published;
- in a code file that runs `db verify`, `db init`, `db update` or `db migrate` with `--json`, the fields `marker` and `markerHash` and the mode `'marker-only'`; and in a script or CI file, `.marker` and `.markerHash` on a line that runs one of those commands with `--json`.

```ts
// before
const { stdout } = await execa('prisma', ['db', 'verify', '--marker-only', '--json']);
if (error.code === 'CONTRACT.MARKER_MISSING') return signFirst();
return JSON.parse(stdout).marker?.storageHash;

// after the script
const { stdout } = await execa('prisma', ['db', 'verify', '--signature-only', '--json']);
if (error.code === 'CONTRACT.SIGNATURE_MISSING') return signFirst();
return JSON.parse(stdout).signature?.storageHash;
```

### Change by hand what the script cannot

- **The two removed codes.** Code that matches `CONTRACT.MARKER_REQUIRED` or `CONFIG.FAMILY_READ_MARKER_REQUIRED` handles something no command raises: remove that branch.
- **`--json` output read away from the command.** The script renames `marker` and `markerHash` only in a file that also runs the command. Output saved to a file and read elsewhere, or passed between CI steps, is not renamed. Find the readers with this search, and change each one that reads Prisma's output:

  ```sh
  grep -rnE --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build '\.marker(Hash)?\b|\[.marker(Hash)?.\]' .
  ```

- **A word the script cannot tell is Prisma's.** A file that runs one of the commands with `--json` and also reads a `.marker` of its own has both renamed; review the script's changes to such files.
