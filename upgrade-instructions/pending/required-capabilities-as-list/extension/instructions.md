---
changes:
  - id: required-capabilities-as-list
    summary: |
      A contract's `requiredCapabilities` and a component's `capabilities` are lists of keys, such as `['db.returning']`, not maps grouped by prefix. Code that read `requiredCapabilities.db.returning` checks `requiredCapabilities.includes('db.returning')`, and a target, adapter or driver declares `capabilities: ['db.returning']`; one that still declares the grouped form is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID`. Removed: `mergeCapabilityMatrices` and `CapabilityMatrix` (`@prisma/orm-framework/components`, replaced by `unionCapabilityKeys`), `isCapabilityKey`, `CapabilityKey`, `capabilitiesFromKeys`, `CapabilitiesFromKeys`, `capabilityKeysOf` and `CapabilityKeysOf` (`@prisma/orm-family-sql/contract-ts/contract-builder`), `isCapabilityProvider` (`@prisma/orm-family-sql/contract`), `missingCapability` and `CapabilityRequirement` (`@prisma/orm-family-sql/relational-core`), and `postgresRequiredCapabilities` and `PostgresRequiredCapabilities` (`@prisma/orm-postgres/config`). Changed: `DatabaseCapabilities` and `ConnectionCapabilities` are lists of keys, `InteractiveTransactionsCapability` is the key `'conn.interactiveTransactions'`, and `GatedMethod`'s second type argument is a key such as `'db.distinctOn'`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - 'requiredCapabilities\??\.(db|conn)\b'
        - '\b(mergeCapabilityMatrices|CapabilityMatrix|isCapabilityKey|CapabilityKey|capabilitiesFromKeys|CapabilitiesFromKeys|capabilityKeysOf|CapabilityKeysOf|isCapabilityProvider|missingCapability|CapabilityRequirement|[Pp]ostgresRequiredCapabilities)\b'
        - '\b(DatabaseCapabilities|ConnectionCapabilities|InteractiveTransactionsCapability)\b'
        - '\bGatedMethod\s*<[^>]*\{\s*[''"]?(db|conn)\b'
        - '\bcapabilities[''"]?\s*:\s*\{\s*[''"]?(db|conn)\b'
---

# A contract's required capabilities are a list of keys

## `required-capabilities-as-list`

Capabilities are lists of keys everywhere: what a contract requires and what a target, adapter or driver declares it provides.

| Before | After |
| --- | --- |
| `contract.requiredCapabilities.db.returning === true` | `contract.requiredCapabilities.includes('db.returning')` |
| `capabilities: { db: { returning: true } }` on a target, adapter or driver descriptor | `capabilities: ['db.returning']` |
| `mergeCapabilityMatrices(base, components)` | `unionCapabilityKeys(...lists)` from `@prisma/orm-framework/components` |
| `missingCapability(capabilities, { db: { returning: true } })` | `!capabilities.includes('db.returning')` |
| `capabilitiesFromKeys(keys)`, `capabilityKeysOf(matrix)` | the list of keys itself |
| `isCapabilityKey(key)`, `isCapabilityProvider(prefix)` | nothing: any string is a key; only signing (`db.`) and the client's connection check (`conn.`) select keys by prefix |
| `GatedMethod<Capabilities, { db: { distinctOn: true } }, Method>` | `GatedMethod<Capabilities, 'db.distinctOn', Method>` |
| `DatabaseCapabilities`, `ConnectionCapabilities` as grouped interfaces | lists of keys: `readonly DatabaseCapabilityKey[]`, `readonly ConnectionCapabilityKey[]` |
| `postgresRequiredCapabilities([...])`, `PostgresRequiredCapabilities` | the list itself, typed `RequiredCapabilities` |

In each file the detection matches, make the change its row describes. A target, adapter or driver that still declares the grouped form is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID` when a contract is emitted or built and when a client is created, naming the component.

Extensions still declare no capabilities of their own.

The extension's own stored contracts and migration snapshots are rewritten by the `contract-hash-inputs` script of this release, as its instructions say; this change has no step of its own for them.
