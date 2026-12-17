---
changes:
  - id: ledger-read-failed-code
    summary: |
      A failed read of the ledger of applied migrations (`prisma.ledger` on PostgreSQL, `prisma_ledger` elsewhere) now fails with its own code, `CONTRACT.LEDGER_READ_FAILED`, and the summary "Could not read the ledger of applied migrations". It failed with `CONTRACT.SIGNATURE_READ_FAILED` before. Its `meta.spaceId` is left out for a read of every space's ledger, where it was `"*"`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,sh,bash,yml,yaml}"
      matches:
        - 'CONTRACT\.SIGNATURE_READ_FAILED'
---

## `ledger-read-failed-code`

For every file matched by `detection`, find code that handles `CONTRACT.SIGNATURE_READ_FAILED` from a command or call that reads the ledger: `prisma migration status`, `prisma migration log`, `prisma db migrate`, or the control client's `readLedger`. Make it also handle `CONTRACT.LEDGER_READ_FAILED`, which these now raise when the ledger cannot be read. A read of the contract signature still raises `CONTRACT.SIGNATURE_READ_FAILED`, so keep that case.

Where the code compares `meta.spaceId` with `"*"` for this error, test that `meta.spaceId` is absent instead.
