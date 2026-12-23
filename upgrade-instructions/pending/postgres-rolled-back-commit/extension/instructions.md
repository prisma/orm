---
changes:
  - id: caught-statement-failure-rejects-with-transaction
    summary: |
      On PostgreSQL and Supabase, `withTransaction(...)` and the `transaction(...)` of an activity handle reject with `RUNTIME.TRANSACTION_COMMIT_FAILED` when PostgreSQL refused a statement sent on the transaction and the callback caught the error and returned. They used to resolve, although PostgreSQL had rolled the transaction back and saved nothing. `commit()` on a transaction you opened yourself rejects with `DRIVER.TRANSACTION_ROLLED_BACK`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '\b(?:withTransaction|transaction|beginTransaction)\s*[(<]'
---

## `caught-statement-failure-rejects-with-transaction`

Look in each transaction callback, and in the functions it passes the transaction to, for a statement whose error is caught without being thrown again. Let the error through, or run that statement in a nested `tx.transaction(...)` and catch its error outside that call. On a transaction you opened yourself, open a savepoint (`await tx.transaction()` on a runtime transaction, `await tx.savepoint(name)` on a driver transaction), send the statement on it, then call the savepoint's `commit()` when the statement succeeds or its `rollback()` when it fails.
