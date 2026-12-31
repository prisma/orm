---
changes:
  - id: mysql-recorded-migrations
    summary: |
      On MySQL and MariaDB, `prisma db migrate` of 8.0.1 signed the database only when all pending migrations had run. The new release signs after each one. If a run of 8.0.1 was interrupted while several migrations were pending, don't run `prisma db migrate` on that database again, because it repeats the migrations that had finished. Restore a backup from before the first interrupted run, as described.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-(mysql|mariadb)"\s*:'
---

## `mysql-recorded-migrations`

`prisma db migrate` of 8.0.1, and of the release candidates before it, signed a MySQL or MariaDB database only when all pending migrations had run. The signature says where the next run starts. So if a run was interrupted, the next one repeats the migrations that had already finished, also with the new release. For example, the first migration dropped table `a`, the second renamed `b` to `a`, and the third failed. The next run drops `a` again, with the rows that were in `b`.

**Ask the user for each MySQL and MariaDB database, before `prisma db migrate` runs there again:** did a run ever end with an error, get killed or lose its connection while two or more migrations were pending? If not, this note doesn't concern the database.

If so, let no deploy run `prisma db migrate` on that database, and restore it:

1. Stop the application. Restore a backup from **before the first** interrupted run on a **new, empty database server** of the same kind and version. Don't use the old server, not even with a new database: a dump can contain the name of its database, and then overwrites the interrupted one, which has the only copy of what was written since the backup. For a dump, first run `SHOW CREATE DATABASE <name>` on the old server and run the statement that it prints on the new one. Then load the dump into that database, and check that it ends without an error.
2. Run `SELECT * FROM prisma_signatures WHERE space = 'app'` on both servers. An error that the table doesn't exist counts as no row. If only the interrupted database has a row, and the restored one has no table `_prisma_marker` either, stop and ask for help.
3. In the restored database, correct what interrupted the run, such as a repeated value in a column that gets a unique constraint.
4. Run `prisma db migrate --db <url of the database on the new server>` with the new release, with the same `--to` as the deploys if they have one. Without `--db`, it runs on the database in the configuration, which is still the interrupted one. Let the user check the rows. Then point the application and the deploys to the new server, and keep the old one for a while. What was written after the backup is only there.

**Stop and ask for help in a [new issue](https://github.com/prisma/orm/issues/new/choose)** if there is no such backup, if too much has been written since, or if a later run has already finished on the database. Don't try to go on from the interrupted state with `prisma db migrate`, `prisma db update` or `prisma db sign`: each of them can delete rows there or skip a change.
