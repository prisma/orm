---
changes:
  - id: mongo-recorded-migrations
    summary: |
      On MongoDB, `prisma db migrate` of 8.0.1 signed the database only when all pending migrations had run. The new release signs after each one. If a run of 8.0.1 was interrupted while several migrations were pending, don't run `prisma db migrate` on that database again, because it repeats the migrations that had finished. Restore a backup from before the first interrupted run, as described.
    detection:
      glob: "**/migration.ts"
      matches:
        - '@prisma/orm-mongo/(?:target/)?migration'
---

## `mongo-recorded-migrations`

`prisma db migrate` of 8.0.1, and of the release candidates before it, signed a MongoDB database only when all pending migrations had run. The signature says where the next run starts. So if a run was interrupted, the next one repeats the migrations that had already finished, also with the new release. For example, the first migration dropped collection `a`, the second renamed `b` to `a`, and the third failed. The next run drops `a` again, with the documents that were in `b`.

**Ask the user for each MongoDB database, before `prisma db migrate` runs there again:** did a run ever end with an error, get killed or lose its connection while two or more migrations were pending? If not, this note doesn't concern the database.

If so, let no deploy run `prisma db migrate` on that database, and restore it:

1. Stop the application. Restore a backup from **before the first** interrupted run into a new, empty database, with Prisma's own collections, whose names begin with `prisma_`, if the backup has them. Use `mongorestore --bypassDocumentValidation`, and check that it reports no failed document. What was written after the backup is lost.
2. Correct what interrupted the run, such as a repeated value in a field that gets a unique index.
3. Run `prisma db migrate` with the new release on the restored database. Then point the application and the deploys to it. Keep the old database until the user has checked the documents.

**Stop and ask for help in a [new issue](https://github.com/prisma/orm/issues/new/choose)** if there is no such backup, if too much has been written since, or if a later run has already finished on the database. Don't try to go on from the interrupted state with `prisma db migrate`, `prisma db update` or `prisma db sign`: each of them can delete documents there or skip a change.
