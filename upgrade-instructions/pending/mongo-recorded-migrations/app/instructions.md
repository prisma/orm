---
changes:
  - id: mongo-recorded-migrations
    summary: |
      On MongoDB, the next `prisma db migrate` can delete documents if a run with 8.0.1 or a release candidate ever failed or was interrupted on the database, or on the one it was copied from. Ask the user about each database before you run `prisma db migrate`, `prisma db update` or `prisma db sign` there. If that never happened, it isn't concerned. If a later run of `prisma db migrate` finished and nothing is pending now, this note says whether deploys can go on. In every other case, and if nobody knows, run none of the three, keep the backup from before that run, and ask for help in a new issue.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-mongo"\s*:'
---

## `mongo-recorded-migrations`

**Ask the user about each MongoDB database: did a run of `prisma db migrate` with 8.0.1 or a release candidate ever fail or get interrupted on it, or on the database it was copied from?** Don't run `prisma db migrate`, `prisma db update` or `prisma db sign` there before this is answered, and let no deploy do so.

1. **It never happened:** the database isn't concerned, and deploys can go on.
2. **It happened, but all of this is true now:** deploys can go on, too. Let the user check the documents, because the later run may have deleted some, and keep the backups from before the failed run until then.
   - A later run of `prisma db migrate` finished without an error. It had no `--to` that ends at an earlier migration than the failed run was going to.
   - `prisma migration status` shows nothing pending.
   - Since the failure, no migration was reverted, deleted or replaced in the project, and nobody ran `prisma db update` or `prisma db sign` on the database.
3. **In every other case, and if nobody knows:** run none of the three commands there. Keep the backup from before the failed run, and ask for help in a [new issue](https://github.com/prisma/orm/issues/new/choose).

The reason is that these releases recorded migrations only when all pending ones had run, so after a failure the next run repeats those that had already finished, also with the new release. For example, the first migration dropped collection `a`, the second renamed `b` to `a`, and the third failed. The next run drops `a` again, with the documents that were in `b`.
