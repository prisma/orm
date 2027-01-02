---
changes:
  - id: mongo-recorded-migrations
    summary: |
      On MongoDB, a run of `prisma db migrate` with 8.0.1 that was interrupted while several migrations were pending has left no record of those that had finished. The next run repeats them, also with the new release, and can delete documents. If the last run on a database didn't finish, don't run `prisma db migrate` there again before you have followed this note.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-mongo"\s*:'
---

## `mongo-recorded-migrations`

**Ask the user for each MongoDB database: did the last run of `prisma db migrate` finish without an error?**

**If it did, deploys can go on,** and most databases are done here. Two things can still matter:

- If an earlier run was interrupted, the later one may have repeated migrations and deleted documents. Let the user check the documents, and keep the backups from before the interruption until then.
- If the last run had a `--to` that ends earlier than an interrupted run was going, it doesn't count. Go on as if it hadn't finished.

**If it didn't finish,** find out whether two or more migrations were pending in any run since the last one that finished. If there was never more than one, nothing can be repeated, and deploys can go on. Otherwise let no deploy run `prisma db migrate` on this database.

The reason is that 8.0.1, and the release candidates before it, signed the database only when all pending migrations had run, and the signature says where the next run starts. So the next run repeats the migrations that had already finished, also with the new release. For example, the first migration dropped collection `a`, the second renamed `b` to `a`, and the third failed. The next run drops `a` again, with the documents that were in `b`. `prisma db update` and `prisma db sign` are no way out: each can delete documents there or skip a change.

The way out is a backup from **before the first** interrupted run. **Before you restore anything, stop and ask for help in a [new issue](https://github.com/prisma/orm/issues/new/choose)** if one of these is true:

- Nobody can say for sure how the runs ended or how many migrations were pending.
- There is no such backup, or too much has been written since.
- `prisma db update` or `prisma db sign` has run on the database since the interruption.
- The interrupted database was signed before, and the backup doesn't have the signature. It was signed if one of these finds a document in `mongosh`: `db.getCollection('prisma_signatures').findOne({ _id: 'app' })` or `db.getCollection('_prisma_migrations').findOne({ _id: 'app' })`, where release candidates kept the signature. The backup has to contain at least one of these two collections then. Without it, the restored database would start at the first migration.

Otherwise restore the database:

1. Stop the application. Restore the backup into a new, empty database, together with Prisma's own collections, as far as the backup has them: `_prisma_migrations` and all whose names begin with `prisma_`. Use `mongorestore --bypassDocumentValidation`, and check that it reports no failed document. What was written after the backup is lost.
2. In the restored database, correct what interrupted the run, such as a repeated value in a field that gets a unique index.
3. Run `prisma db migrate --db <url of the restored database>` with the new release, with the same `--to` as the deploys if they have one. Without `--db`, it runs on the database in the configuration, which is still the interrupted one. Let the user check the documents. Then point the application and the deploys to the restored database, and keep the old one for a while.
