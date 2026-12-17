---
changes:
  - id: ledger-read-failed-code
    summary: |
      A failed read of the ledger of applied migrations has its own code, `CONTRACT.LEDGER_READ_FAILED`. A target's control adapter wraps its `readLedger` in `withLedgerReadErrorHandling` from `@prisma/orm-framework/errors/execution`, not in `withSignatureReadErrorHandling`, so a read that fails with an error of the database or its driver says it could not read the ledger rather than the contract signature. Three kinds of error pass through `withLedgerReadErrorHandling` unchanged: a `CliStructuredError`, an error whose code begins `DRIVER.`, and an `InvariantError`. Any other error, including a plain one with a code such as `ECONNRESET`, becomes `CONTRACT.LEDGER_READ_FAILED`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"
      matches:
        - 'readLedger[\s\S]*withSignatureReadErrorHandling|withSignatureReadErrorHandling[\s\S]*readLedger'
---

## `ledger-read-failed-code`

For every file matched by `detection` that implements `readLedger` on a control adapter, find the call to `withSignatureReadErrorHandling` that wraps the ledger read. Replace it with `withLedgerReadErrorHandling`, imported from `@prisma/orm-framework/errors/execution`, and give it the space and where the ledger is kept:

```ts
// before
return withSignatureReadErrorHandling(() => readLedgerRows(driver, space), {
  space: space ?? '*',
  signatureLocation: LEDGER_TABLE,
});
// after
return withLedgerReadErrorHandling(() => readLedgerRows(driver, space), {
  space,
  ledgerLocation: LEDGER_TABLE,
});
```

Pass `space` as the method received it: `undefined` for a read of every space's ledger, not `'*'`. Leave the wrapper on `readSignature` and `readAllSignatures` as it is. Where the adapter raises its own error for a ledger read the role may not make, build it with `errorLedgerReadFailed({ why, space, ledgerLocation, fix })` from the same entry point.
