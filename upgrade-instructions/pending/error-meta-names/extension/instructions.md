---
changes:
  - id: error-meta-one-name-per-concept
    summary: |
      Wherever an error code is raised, its `meta` now names each thing the same way, as the commands' results do: a contract space is `spaceId`, a ref is `ref: { name }` (or `{ name, hash }`), a database signature is `signature: { storageHash, profileHash? }`, a migration is `dirName`, and a contract hash on its own is `storageHash`. Some sites of a code still add fields or carry another documented payload. Code that reads the `meta` of these errors must read the new names.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap,json,sh,bash,yml,yaml}"
      matches:
        - 'SIGNATURE_READ_FAILED|SIGNATURE_ROW_CORRUPT|CONCURRENT_CHANGE|CONTRACT_SPACE_VIOLATION|INVALID_OPERATION_ENTRY|PRINT_UNSUPPORTED|INSTALLED_SPACE_UNREACHABLE|SIGNATURE_ORIGIN_MISMATCH|INVALID_REF_NAME|UNKNOWN_REF\b|NO_INVARIANT_PATH|UNKNOWN_INVARIANT|REF_NOT_RESOLVABLE|BUNDLE_NOT_FOUND_FOR_GRAPH_NODE|REF_NOT_WRITTEN|REF_TARGET_EMPTY|HASH_NOT_IN_GRAPH|REF_SET_BUNDLE_NOT_FOUND|REF_SET_EMPTY_SENTINEL|SAME_SOURCE_AND_TARGET|DATA_PROTECTION_FORBIDS|(?<!CONTRACT_)SNAPSHOT_MISSING|STATEMENT_ORIGIN_UNKNOWN'
        - '\bmeta\??\.(?:space|refName|signatureHash|resolvedHash|signatureStorageHash|signatureProfileHash|explicitLabel|identifier|viaRef|migration|hash|name)\b'
        - '\bmeta\??\.?\[\s*[''"`](?:space|refName|signatureHash|resolvedHash|signatureStorageHash|signatureProfileHash|explicitLabel|identifier|viaRef|migration|hash|name)[''"`]\s*\]'
        - '\bmeta:\s*(?:\{[^{}]*?,|\{)\s*(?:space|refName|signatureHash|resolvedHash|signatureStorageHash|signatureProfileHash|explicitLabel|identifier|viaRef|migration|hash|name)\s*[:,}]'
        - '\boperations\??(?:\[[^\]]*\])\??\.migration\b'
        - '\b(?:op|operation)\??\.migration\b'
        - '\{[^{}]*\b(?:space|refName|signatureHash|resolvedHash|signatureStorageHash|signatureProfileHash|explicitLabel|identifier|viaRef|migration|hash|name)\b[^{}]*\}\s*=\s*[\w$.?]*\bmeta\b'
---

## `error-meta-one-name-per-concept`

An extension meets these codes two ways: its tests assert the `meta` of errors Prisma raises for it, such as `MIGRATION.CONTRACT_SPACE_VIOLATION` when its contract takes a name reserved for Prisma, and its own code may raise one of these codes. Where it raises one, write the new keys, so the code keeps one shape. For every file matched by `detection` that builds or reads the `meta`, by property, by bracket (`meta['refName']`) or by destructuring (`const { refName } = error.meta`), of one of the error codes below, from a caught error, a command's `--json` envelope, or an error the extension builds, rename the keys as the table says. A key not listed keeps its name. Detection also matches `meta.name`, `meta.hash` and `meta.migration`, which many other codes use for other things: rename one only where it belongs to a code in the table, and leave every other code's keys as they are.

| Code | Before | Now |
| --- | --- | --- |
| `CONTRACT.SIGNATURE_READ_FAILED` | `space` | `spaceId` |
| `CONTRACT.SIGNATURE_ROW_CORRUPT` | `space`; from MySQL's compare-and-swap update of a signature, `detail` and no space | `spaceId` only, from every read path. MySQL's update no longer gives `detail`: what was wrong with the row is in the error's `why` |
| `MIGRATION.CONCURRENT_CHANGE` | `space` | `spaceId` |
| `MIGRATION.CONTRACT_SPACE_VIOLATION`, raised by a migration runner | `space` | `spaceId` |
| `MIGRATION.INVALID_OPERATION_ENTRY` | `migration`, `space` | `dirName`, `spaceId` |
| `CONTRACT.PRINT_UNSUPPORTED`, for a relation into another contract space | `space` | `spaceId` |
| `MIGRATION.INSTALLED_SPACE_UNREACHABLE` | `signatureHash` | `signature.storageHash` |
| `MIGRATION.SIGNATURE_ORIGIN_MISMATCH` | `signatureStorageHash`, `signatureProfileHash` | `signature.storageHash`, `signature.profileHash` |
| `MIGRATION.INVALID_REF_NAME` | `refName` | `ref.name` |
| `MIGRATION.UNKNOWN_REF` | `refName` | `ref.name` |
| `MIGRATION.NO_INVARIANT_PATH` | `refName` | `ref.name` |
| `MIGRATION.UNKNOWN_INVARIANT` | `refName` | `ref.name` |
| `MIGRATION.REF_NOT_RESOLVABLE` | `refName`, `identifier` | `ref.name`; `identifier`, which always held the same name, is gone |
| `MIGRATION.BUNDLE_NOT_FOUND_FOR_GRAPH_NODE` | `hash`, `explicitLabel` | `storageHash`, `ref.name` |
| `MIGRATION.REF_NOT_WRITTEN` | `name`, `hash` | `ref.name`, `ref.hash` |
| `MIGRATION.REF_TARGET_EMPTY` | `name` | `ref.name` |
| `MIGRATION.HASH_NOT_IN_GRAPH` | `resolvedHash`, or `hash` where a command resolved a hash outside `migration plan`, `migration new` and `migration ref set` | `storageHash` |
| `MIGRATION.REF_SET_BUNDLE_NOT_FOUND` | `hash` | `storageHash` |
| `MIGRATION.REF_SET_EMPTY_SENTINEL` | `hash` | `storageHash` |
| `MIGRATION.SAME_SOURCE_AND_TARGET` | `hash` | `storageHash` |
| `MIGRATION.DATA_PROTECTION_FORBIDS` | `operations[].migration` | `operations[].dirName` |
| `MIGRATION.SNAPSHOT_MISSING` | `identifier` and `viaRef` | `ref.name` when a ref could not be resolved, `storageHash` when a hash could not; `viaRef` is gone, since which key is present says which case it is. From `db sign`, which had no `meta`: `input` and `storageHash` |
| `MIGRATION.STATEMENT_ORIGIN_UNKNOWN` | `hash`, `null` when the database had no signature | `storageHash`, left out when the database has no signature |

`ref` is an object, so a key that was a string becomes a nested read: `meta.refName` is `meta.ref.name`, and `meta.ref` is left out where the key was left out before, for example on `MIGRATION.NO_INVARIANT_PATH` raised for a target rather than a ref.
