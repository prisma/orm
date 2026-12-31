---
changes:
  - id: mongo-copy-outcome-unknown
    summary: |
      On MongoDB, a migration whose copy loses its connection now fails with the code `MIGRATION.COPY_OUTCOME_UNKNOWN`. Before, the code was `MIGRATION.EXECUTION_FAILED`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,sh,yml,yaml}"
      matches:
        - 'MIGRATION\.EXECUTION_FAILED'
---

## `mongo-copy-outcome-unknown`

This applies only to a project on MongoDB, and there to code or a script that reads the error code of `db migrate` or `db update` and compares it with `MIGRATION.EXECUTION_FAILED`.

A `dataTransform` can copy documents with a raw aggregate that ends in `$out` or `$merge`. When the runner doesn't learn whether such a copy finished, for example because its connection dropped, the failure has the new code. Every other failure keeps its code.

**Don't run the migration again automatically for the new code.** The copy may have finished or may still be running, and the next run can write the documents a second time. If your code retries on `MIGRATION.EXECUTION_FAILED`, leave the new code out of the retry. If it only reports the failure, add the new code to it:

```ts
// Before
if (error.code === 'MIGRATION.EXECUTION_FAILED') report(error);

// After
if (error.code === 'MIGRATION.EXECUTION_FAILED' || error.code === 'MIGRATION.COPY_OUTCOME_UNKNOWN') report(error);
```

The steps that come before the next run are in the [error reference](https://www.prisma.io/docs/orm/reference/error-reference#MIGRATION.COPY_OUTCOME_UNKNOWN).
