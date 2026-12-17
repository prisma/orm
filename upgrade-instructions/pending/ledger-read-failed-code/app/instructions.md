---
changes:
  - id: ledger-read-failed-code
    summary: |
      A read of the ledger of applied migrations (`prisma.ledger` on PostgreSQL, `prisma_ledger` elsewhere) that fails with an error of the database or its driver, such as a refused grant or a failed query, now fails with its own code, `CONTRACT.LEDGER_READ_FAILED`, and the summary "Could not read the ledger of applied migrations". It failed with `CONTRACT.SIGNATURE_READ_FAILED` before. Three kinds of error pass through unchanged and keep their code: a Prisma error with a code of its own, such as `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`; a driver error whose code begins `DRIVER.`; and an internal error Prisma raises when its own code is wrong (`InvariantError`). Any other failure, including an ordinary `TypeError` or a plain driver error with a code such as `ECONNRESET`, gets the new code. Its `meta.spaceId` is left out for a read of every space's ledger, where it was `"*"`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,sh,bash,yml,yaml}"
      matches:
        - 'CONTRACT\.SIGNATURE_READ_FAILED'
---

## `ledger-read-failed-code`

For every file matched by `detection`:

1. Find code that handles `CONTRACT.SIGNATURE_READ_FAILED` from a command or call that reads the ledger: `prisma migration status`, `prisma migration log`, `prisma db migrate`, `prisma db verify`, or the control client's `readLedger`, `migrate` or `dbVerify`. (`db verify` reads the ledger of Prisma's own contract space when it checks where that space is.)
2. Make it also handle `CONTRACT.LEDGER_READ_FAILED`, which these now raise when the read of the ledger fails.
3. Keep the `CONTRACT.SIGNATURE_READ_FAILED` case: a read of the contract signature still raises it.
4. Leave handlers for these three as they are; they pass through unchanged and keep their code:
   - a Prisma error with a code of its own, such as `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`;
   - a driver error whose code begins `DRIVER.`;
   - an internal error Prisma raises when its own code is wrong (`InvariantError`).

   Any other failure, including an ordinary `TypeError` or a plain driver error with a code such as `ECONNRESET`, gets the new code.

For example, a script that reads the `--json` envelope of `prisma migration status`:

```ts
// before
if (envelope.error?.code === 'CONTRACT.SIGNATURE_READ_FAILED') {
  reportUnreadable(envelope.error);
}
// after
if (
  envelope.error?.code === 'CONTRACT.SIGNATURE_READ_FAILED' ||
  envelope.error?.code === 'CONTRACT.LEDGER_READ_FAILED'
) {
  reportUnreadable(envelope.error);
}
```

Where the code compares `meta.spaceId` with `"*"` for this error, test that `meta.spaceId` is absent instead.
