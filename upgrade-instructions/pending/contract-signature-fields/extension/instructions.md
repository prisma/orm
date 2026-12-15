---
changes:
  - id: contract-signature-fields-removed
    summary: |
      `ContractSignatureRecord`, from `@prisma/orm-framework/contract` and `@prisma/orm-framework/contract/types`, loses `contractJson`, `canonicalVersion`, `appTag` and `meta`; it has only `storageHash`, `profileHash`, `updatedAt` and `invariants`. No target fills the four fields any more. `DATABASE_POLICIES_META_KEY` is removed from `@prisma/orm-framework/components` and `@prisma/orm-framework/components/control`. `parseContractSignatureRow` from `@prisma/orm-family-sql/family/verify` no longer reads the columns `contract_json`, `canonical_version`, `app_tag` and `meta`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(ContractSignatureRecord|DATABASE_POLICIES_META_KEY|parseContractSignatureRow|readSignature|readAllSignatures)\b'
---

# A contract signature has only its hashes, invariants and time

## `contract-signature-fields-removed`

Search extension code and tests, outside `node_modules` and build output, for `contractJson`, `canonicalVersion`, `appTag` and `meta` where they are fields of a `ContractSignatureRecord`: objects typed as one, objects returned from a control adapter's or a family's `readSignature` or `readAllSignatures`, and objects a test double returns from them.

- Where code builds a `ContractSignatureRecord`, remove the four fields.
- Where code reads `contractJson`, `canonicalVersion` or `appTag` of a signature, remove the read: no target fills it.
- Where code reads `meta` of a signature, or `DATABASE_POLICIES_META_KEY`, to find the database's policies, read them from the database's config instead: a family's `readDatabaseConfig({ driver })`, or a SQL or MongoDB control adapter's `readDatabaseConfig(driver)`, returns `{ policies }`. A test double that kept policies under a signature's `meta` returns them from `readDatabaseConfig` instead.
- Where code reads `meta` of a signature for anything else, remove the read: no target fills it.

For example, a test double that kept the policies on the application's signature:

```ts
// before
readSignature: async () => ({
  storageHash, profileHash, contractJson: null, canonicalVersion: null,
  updatedAt, appTag: null, meta: { policies: { change: ['migrate'] } }, invariants: [],
}),

// after
readSignature: async () => ({ storageHash, profileHash, updatedAt, invariants: [] }),
readDatabaseConfig: async () => ({ policies: { change: ['migrate'] } }),
```
