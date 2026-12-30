---
changes:
  - id: runtime-signature-check-only-warns
    summary: |
      On its first use of the database, the runtime compares the contract with the database's contract signature. When the signature cannot be read, or its row cannot be decoded, that first call no longer rejects with `CONTRACT.SIGNATURE_READ_FAILED` or `CONTRACT.SIGNATURE_ROW_CORRUPT`. The runtime passes one warning with that code to the `log` option and runs the query. Such a check is not tried again on later calls. When the signature read fails with a connection error, for example because the server does not answer, the call rejects with that error, no warning is logged, and the next call makes the check. Code that caught either code from a query, for example a startup check, no longer sees it there: run `prisma db verify` in the deploy, or read the warnings that `log` receives.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs,cjs}"
      matches:
        - 'CONTRACT\.(?:MARKER_READ_FAILED|SIGNATURE_READ_FAILED)'
        - 'CONTRACT\.(?:MARKER_ROW_CORRUPT|SIGNATURE_ROW_CORRUPT)'
---

# The runtime's contract signature check only warns

## `runtime-signature-check-only-warns`

On its first use of the database, the runtime reads the database's contract signature and compares it with the contract. A mismatch and a missing signature already only warned. Two more cases now only warn:

- the signature cannot be read, logged as `CONTRACT.SIGNATURE_READ_FAILED`;
- the signature row cannot be decoded, logged as `CONTRACT.SIGNATURE_ROW_CORRUPT`.

In both cases the query runs. Before, the call rejected with that code, and every later call read the signature again and rejected again until a read succeeded.

Most applications need no change. Search for the two codes in the application's code. If the application catches one of them from a query, that branch no longer runs. Decide what it was for:

- To stop a deploy when the database does not match the contract, run `prisma db verify` in the deploy. It still exits with an error for every one of these cases.
- To report the problem, pass `log` to the client and read the warnings there:

```ts
const db = postgres({
  contract,
  url,
  log: {
    ...console,
    warn: (entry) => report(entry),
  },
});
```

When the server does not answer or refuses the connection, the first query now rejects with the driver's own connection error, where before it rejected with `CONTRACT.SIGNATURE_READ_FAILED`. When a PostgreSQL or MySQL server answers and refuses the sign-in, or reports that the database does not exist, the runtime logs the `CONTRACT.SIGNATURE_READ_FAILED` warning and the query rejects with the server's own error. Code that matched on the signature code to detect a database it cannot use matches on those errors instead.
