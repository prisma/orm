---
changes:
  - id: mongo-recorded-migrations
    summary: |
      On MongoDB, `prisma db migrate` of 8.0.1 signed the database only when all pending migrations had run. The new release signs after each one. If a run of 8.0.1 was interrupted while several migrations were pending, don't run `prisma db migrate` on that database again, because it repeats the migrations that had finished. Restore a backup from before the first interrupted run, as described.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-mongo"\s*:'
---

## `mongo-recorded-migrations`

`prisma db migrate` of 8.0.1, and of the release candidates before it, signed a MongoDB database only when all pending migrations had run. The signature says where the next run starts. So if a run was interrupted, the next one repeats the migrations that had already finished, also with the new release. For example, the first migration dropped collection `a`, the second renamed `b` to `a`, and the third failed. The next run drops `a` again, with the documents that were in `b`.

**Ask the user for each MongoDB database, before `prisma db migrate` runs there again:** did a run ever end with an error, get killed or lose its connection while two or more migrations were pending? If not, this note doesn't concern the database. If nobody knows, run `prisma migration status --db <url>`, with the same `--to` as the deploys if they have one. If it shows two or more pending migrations, or if a migration was deleted or the `--to` of the deploys was changed since 8.0.1 last ran there, stop and ask for help as below. Otherwise the database isn't concerned.

If a run was interrupted like that, let no deploy run `prisma db migrate` on that database. Don't try to go on from the interrupted state with `prisma db migrate`, `prisma db update` or `prisma db sign`: each of them can delete documents there or skip a change.

**Stop and ask for help in a [new issue](https://github.com/prisma/orm/issues/new/choose),** before you restore anything, if one of these is true:

- There is no backup from **before the first** interrupted run, or too much has been written since.
- A later run has already finished on the database.
- The backup lacks Prisma's own collections, whose names begin with `prisma_`, but `db.prisma_signatures.findOne({ _id: 'app' })` in `mongosh` finds a document in the interrupted database.

Otherwise restore the database:

1. Stop the application. Restore the backup into a new, empty database, with Prisma's own collections if it has them. Use `mongorestore --bypassDocumentValidation`, and check that it reports no failed document. What was written after the backup is lost.
2. In the restored database, correct what interrupted the run, such as a repeated value in a field that gets a unique index.
3. Run `prisma db migrate --db <url of the restored database>` with the new release, with the same `--to` as the deploys if they have one. Without `--db`, it runs on the database in the configuration, which is still the interrupted one. Let the user check the documents. Then point the application and the deploys to the restored database, and keep the old one for a while.
