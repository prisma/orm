---
changes:
  - id: required-capabilities-as-list
    summary: |
      A contract stores its required capabilities as a sorted list of keys, such as `["conn.interactiveTransactions", "db.returning"]`, not as maps grouped by prefix. Stored contracts and migration snapshots are rewritten by the `contract-hash-inputs` script. Code that read `requiredCapabilities.db.returning` checks `requiredCapabilities.includes('db.returning')`. `postgresRequiredCapabilities` is removed: the source options take the list the author writes.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - 'requiredCapabilities\??\.(db|conn)\b'
        - 'postgresRequiredCapabilities'
---

# A contract stores its required capabilities as a list of keys

## `required-capabilities-as-list`

`contract.json` stores the capabilities a contract requires as the sorted list of keys its author writes:

| Before | After |
| --- | --- |
| `"requiredCapabilities": { "db": { "returning": true }, "conn": { "interactiveTransactions": true } }` | `"requiredCapabilities": ["conn.interactiveTransactions", "db.returning"]` |

1. Run the `contract-hash-inputs` upgrade script. It rewrites `contract.json`, `contract.d.ts` and every migration snapshot to the list, and computes each profile hash again. It reads a release candidate's `capabilities` field and the grouped form a dev build wrote, and leaves a contract already in the list form unchanged.
2. In each file the detection matches:
   - Replace a read of one capability, `X.requiredCapabilities.db.returning` or `X.requiredCapabilities.db?.returning`, with `X.requiredCapabilities.includes('db.returning')`. Do the same for `conn.` keys.
   - Replace `prismaContract(path, { requiredCapabilities: postgresRequiredCapabilities([...]) })` with `prismaContract(path, { requiredCapabilities: [...] })`, passing the list directly, and remove the `postgresRequiredCapabilities` import. Do the same for `prisma7Contract`.
3. Sign each database again with `prisma db sign`, because every profile hash changes.
