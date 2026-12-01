---
changes:
  - id: required-capabilities-as-list
    summary: |
      A contract's `requiredCapabilities` and a component's `capabilities` are lists of keys, such as `['db.returning']`, not maps grouped by prefix. Code that read `requiredCapabilities.db.returning` checks `requiredCapabilities.includes('db.returning')`. `mergeCapabilityMatrices`, `CapabilityMatrix`, `capabilitiesFromKeys`, `capabilityKeysOf` and `missingCapability` are removed. An extension's stored contracts and snapshots are rewritten by the `contract-hash-inputs` script.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - 'requiredCapabilities\??\.(db|conn)\b'
        - 'mergeCapabilityMatrices|CapabilityMatrix|capabilitiesFromKeys|capabilityKeysOf|missingCapability'
---

# A contract's required capabilities are a list of keys

## `required-capabilities-as-list`

Capabilities are lists of keys everywhere: what a contract requires and what a target, adapter or driver declares it provides.

| Before | After |
| --- | --- |
| `contract.requiredCapabilities.db.returning === true` | `contract.requiredCapabilities.includes('db.returning')` |
| `capabilities: { db: { returning: true } }` on a component descriptor | `capabilities: ['db.returning']` |
| `mergeCapabilityMatrices(...)` | a union of the lists |

1. Run the `contract-hash-inputs` upgrade script on the extension's own contract and migration snapshots. It writes the list and computes each profile hash again.
2. In each file the detection matches, read one capability with `.includes(key)`, declare a component's capabilities as a list of keys, and replace the removed helpers: join lists instead of merging maps, and check a key with `.includes` instead of `missingCapability`.

Extensions still declare no capabilities of their own.
