---
changes:
  - id: mongo-collection-created-meanwhile
    summary: |
      On MongoDB, `db init` and `db update` now fail with `MIGRATION.CONCURRENT_CHANGE` instead of `MIGRATION.PRECHECK_FAILED` when another program has created a collection after the command had read the database, and before it created the collection itself. A script that looks for the old code has to look for the new one, too.
    detection:
      glob: "{**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx,sh,yml,yaml},.github/workflows/*.{yml,yaml},.gitlab-ci.yml,.circleci/*.{yml,yaml},.buildkite/*.{yml,yaml}}"
      matches:
        - 'MIGRATION\.PRECHECK_FAILED'
---

## `mongo-collection-created-meanwhile`

This applies only to a MongoDB project with a script, a CI job or other code that runs `prisma db init` or `prisma db update` and compares the error's `code` with `MIGRATION.PRECHECK_FAILED`. If it only checks the exit code, nothing changes.

One case has another code now: the command planned to create a collection, and another program created it first. It is `MIGRATION.CONCURRENT_CHANGE`, with `reason: 'collectionExists'` in `meta`. The step is to run the command again. If your code handles this case, such as by a second attempt, compare with the new code and this `reason` there. Other reasons of the same code need more than another run:

```ts
// Before
if (error.code === 'MIGRATION.PRECHECK_FAILED') runAgain();

// After
if (error.code === 'MIGRATION.CONCURRENT_CHANGE' && error.meta?.reason === 'collectionExists') runAgain();
```

Keep the comparison with `MIGRATION.PRECHECK_FAILED` where it stands for other failed checks, which still have it.
