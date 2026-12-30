---
changes:
  - id: contract-signature-fields-removed
    summary: |
      A contract signature, as a control client's `readSignature()` or `readAllSignatures()` returns it, no longer has `contractJson`, `canonicalVersion`, `appTag` or `meta`; it has only `storageHash`, `profileHash`, `updatedAt` and `invariants`. No target fills the four fields any more. Read the database's policies with the control client's `readDatabaseConfig()`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(readSignature|readAllSignatures|ContractSignatureRecord)\b'
---

# A contract signature has only its hashes, invariants and time

## `contract-signature-fields-removed`

Search the project, outside `node_modules` and build output, for code that reads `contractJson`, `canonicalVersion`, `appTag` or `meta` of a contract signature returned by a control client's `readSignature()` or `readAllSignatures()`, or of a value typed `ContractSignatureRecord`.

- Remove a read of `contractJson`, `canonicalVersion` or `appTag`: no target fills it.
- Where code reads the database's policies from `meta`, read them with the control client's `readDatabaseConfig()`, which returns `{ policies }` as the database stores them. To read them as `DatabasePolicies`, with every setting filled, pass that record to `databasePoliciesOf(config)` from `@prisma/orm-framework/components/control`; it returns a result that is not ok when the stored policies cannot be read.
- Remove any other read of `meta`: no target fills it.

For example:

```ts
// before
const signature = await client.readSignature();
const policies = signature?.meta['policies'];

// after
import { databasePoliciesOf } from '@prisma/orm-framework/components/control';

const read = databasePoliciesOf(await client.readDatabaseConfig());
if (!read.ok) throw new Error(read.failure.why);
const policies = read.value;
```
