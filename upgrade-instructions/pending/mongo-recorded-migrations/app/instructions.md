---
changes:
  - id: mongo-recorded-migrations
    summary: |
      On MongoDB, the next `prisma db migrate` can delete documents if 8.0.1 or a release candidate began a migration on the database and never finished it. A migration is finished only when a run that included it, or what replaced it, ended without an error. Ask the user about each database, and run no `prisma db migrate`, `prisma db update` or `prisma db sign` there before this is answered. If there is such a migration, or nobody knows, follow this note first. If a run failed and a later one finished its migrations, let the user check the documents, and keep the backups.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-mongo"\s*:'
---

## `mongo-recorded-migrations`

**Ask the user about each MongoDB database: is there a migration that `prisma db migrate` of 8.0.1 or a release candidate began there and never finished?** Until this is answered, don't run `prisma db migrate`, `prisma db update` or `prisma db sign` there.

A migration is finished only when a run that included it, or the migrations that replaced it, ended without an error. A run that says "Already up to date" after the project was reverted has finished nothing. A run that couldn't connect has begun nothing. If the database is a copy, the question is also about the original before it was copied. Whatever `prisma migration status` lists as pending with the full project isn't finished, but it doesn't show what was begun.

- **No:** deploys can go on. But if a run failed and a later one finished its migrations, the later one may have deleted documents. Let the user check them, and keep the backups from before the failed run until then.
- **Only one, and Prisma planned it and nobody changed it by hand:** deploys can go on, too.
- **Any other, or nobody knows:** no deploy may run there. Read on.

The reason is that these releases signed the database only when all pending migrations had run, and the signature says where the next run starts. For example, the first migration dropped collection `a`, the second renamed `b` to `a`, and the third failed. The next run, also with the new release, drops `a` again, with the documents that were in `b`.

The way out is a backup from before the first run that began one of these migrations. **Before you restore anything, stop and ask for help in a [new issue](https://github.com/prisma/orm/issues/new/choose)** if one of these is true:

- Nobody knows which migrations were begun, or how the runs ended.
- There is no such backup, or too much has been written since.
- `prisma db update` or `prisma db sign` has run on the database since that run. Each can delete documents there or skip a change.
- The interrupted database was signed before, and the backup doesn't have the signature. In `mongosh`, `db.getCollection('prisma_signatures').findOne({ _id: 'app' })` finds the signature, or the same with `_prisma_migrations` if a release candidate wrote it. Without it, the restored database would start at the first migration.

Otherwise restore the database:

1. Stop the application. Restore the backup into a new, empty database, including `_prisma_migrations` and all collections whose names begin with `prisma_`, if the backup has them. Use `mongorestore --bypassDocumentValidation`, and check that it reports no failed document. What was written after the backup is lost.
2. In the restored database, correct what made the run fail, such as a repeated value in a field that gets a unique index.
3. Run `prisma db migrate --db <url of the restored database>` with the new release, and with the `--to` of the deploys if they have one. Without `--db`, it would run on the interrupted database. Let the user check the documents. Then point the application and the deploys to the restored database, and keep the old one for a while.
