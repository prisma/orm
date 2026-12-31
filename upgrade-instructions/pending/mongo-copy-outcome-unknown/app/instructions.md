---
changes:
  - id: mongo-copy-outcome-unknown
    summary: |
      On MongoDB, a migration can now fail with the code `MIGRATION.COPY_OUTCOME_UNKNOWN`, when the connection drops during a copy that a new run could write twice. Before, the code was `MIGRATION.EXECUTION_FAILED`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,sh,yml,yaml}"
      matches:
        - 'MIGRATION\.EXECUTION_FAILED'
---

## `mongo-copy-outcome-unknown`

This applies only to a project on MongoDB, and there to code or a script that reads the error code of `db migrate` and compares it with `MIGRATION.EXECUTION_FAILED`.

A `dataTransform` can copy documents with an aggregate that ends in `$out` or `$merge`. When the runner doesn't learn whether such a copy finished, for example because its connection dropped, the failure has the new code. An error that has a code of its own, such as one of the driver's, keeps it. The move that `migration plan` prints into a collection that is not time-series fails with `MIGRATION.EXECUTION_FAILED`, because it can run again safely.

**Don't run a MongoDB migration again automatically after a failure, whatever its code.** With the new code, the copy may have finished or may still be running, and the next run can write the documents a second time. With `MIGRATION.EXECUTION_FAILED` and other codes, too, a copy can have finished before the operation that failed. The message then says so.

- Code that retries after `MIGRATION.EXECUTION_FAILED`: take the retry out.
- Code that only reports the failure: add the new code to it.

```ts
// Before
if (error.code === 'MIGRATION.EXECUTION_FAILED') report(error);

// After
if (error.code === 'MIGRATION.EXECUTION_FAILED' || error.code === 'MIGRATION.COPY_OUTCOME_UNKNOWN') report(error);
```

The steps that come before the next run are in the [error reference](https://www.prisma.io/docs/orm/reference/error-reference#MIGRATION.COPY_OUTCOME_UNKNOWN).
