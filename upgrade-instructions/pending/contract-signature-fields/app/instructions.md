---
changes:
  - id: contract-signature-fields-removed
    summary: |
      A contract signature, as a control client's `readSignature()` or `readAllSignatures()` returns it, no longer has `contractJson`, `canonicalVersion`, `appTag` or `meta`; it has only `storageHash`, `profileHash`, `updatedAt` and `invariants`. No target fills the four fields any more. Read the database's policies with the control client's `readDatabaseConfig()`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\b(readSignature|readAllSignatures|ContractSignatureRecord)\b'
---

# A contract signature has only its hashes, invariants and time

## `contract-signature-fields-removed`

Search the project, outside `node_modules` and build output, for code that reads `contractJson`, `canonicalVersion`, `appTag` or `meta` of a contract signature returned by a control client's `readSignature()` or `readAllSignatures()`, or of a value typed `ContractSignatureRecord`.

- Remove a read of `contractJson`, `canonicalVersion` or `appTag`: no target fills it.
- Where code reads the database's policies from `meta`, read them with the control client's `readDatabaseConfig()`, which returns `{ policies }`.
- Remove any other read of `meta`: no target fills it.
