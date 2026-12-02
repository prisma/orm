---
changes:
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
---

# A contract stores its required capabilities as a list of keys

## `required-capabilities-as-list`

`contract.json` stores the capabilities a contract requires as the sorted list of keys its author writes:

| Before | After |
| --- | --- |
| `"requiredCapabilities": { "db": { "returning": true }, "conn": { "interactiveTransactions": true } }` | `"requiredCapabilities": ["conn.interactiveTransactions", "db.returning"]` |

In each file the detection matches:

- Replace a read of one capability, `X.requiredCapabilities.db.returning` or `X.requiredCapabilities.db?.returning`, with `X.requiredCapabilities.includes('db.returning')`. Do the same for `conn.` keys.
- Code that walks the groups and their flags, such as `Object.entries(X.requiredCapabilities).flatMap(([namespace, flags]) => Object.entries(flags)…)`, iterates `X.requiredCapabilities` directly: each entry is a key such as `db.returning`.
- Replace `prismaContract(path, { requiredCapabilities: postgresRequiredCapabilities([...]) })` with `prismaContract(path, { requiredCapabilities: [...] })`, passing the list directly, and remove the `postgresRequiredCapabilities` import. Do the same for `prisma7Contract`. A type annotation `PostgresRequiredCapabilities` becomes `RequiredCapabilities`, from the same entry.

## `stored-required-capabilities-as-list`

A development build wrote `requiredCapabilities` grouped by prefix, as in the "Before" column above. This release refuses such a `contract.json` or migration snapshot with `CONTRACT.VALIDATION_FAILED`.

There is no step of its own. The `contract-hash-inputs` script of this release rewrites a grouped `requiredCapabilities` to the sorted list, in `contract.json`, `contract.d.ts` and every migration snapshot, and computes the profile hash of the list. A contract already in the list form keeps its profile hash. Run the script, emit the contract and sign each database as the `contract-hash-inputs` instructions say: their last step, "Sign every database in that release's deploy", covers databases created later and databases that are behind.
