---
changes:
  - id: mysql-recorded-migrations
    summary: |
      On MySQL and MariaDB, the next `prisma db migrate` can delete rows if a run with a Prisma 8 release before this change, such as 8.0.1 or 8.0.2, ever failed or was interrupted on the database, or on any database it was copied from, directly or through another copy. Ask the user about each database before you run `prisma db migrate`, `prisma db init`, `prisma db update` or `prisma db sign` there, and let no deploy run them until then. If that never happened, deploys can go on. If, after the last run that failed, a later run on this database finished without an error and applied every migration that any failed run was going to apply, and since the first failed run nobody ran `prisma db init`, `prisma db update` or `prisma db sign` there, and the database hasn't been restored from a backup or overwritten with a copy since that later run, deploys can go on, too, but let the user check the rows and keep the backups from before the first failed run. In every other case, and if nobody knows, run none of the four there, and let no deploy run them. Keep the backup from before the first failed run, and ask for help in a new issue.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-(mysql|mariadb)"\s*:'
---

## `mysql-recorded-migrations`

**Ask the user about each MySQL and MariaDB database: did a run of `prisma db migrate` with a Prisma 8 release before this change, such as 8.0.1 or 8.0.2, ever fail or get interrupted on it, or on any database it was copied from, directly or through another copy?** Don't run `prisma db migrate`, `prisma db init`, `prisma db update` or `prisma db sign` there before this is answered, and let no deploy do so.

1. **It never happened:** the database isn't concerned, and deploys can go on.
2. **It happened, but after the last run that failed, a later run on this database finished without an error, and it applied every migration that any failed run was going to apply; since the first failed run nobody ran `prisma db init`, `prisma db update` or `prisma db sign` there; and the database hasn't been restored from a backup or overwritten with a copy since that later run:** deploys can go on, too. Let the user check the rows, because the later run may have deleted some, and keep the backups from before the first failed run until then.
3. **In every other case, and if nobody knows:** run none of the four commands there, and let no deploy run them. Keep the backup from before the first failed run, and ask for help in a [new issue](https://github.com/prisma/orm/issues/new/choose).

The reason is that these releases recorded migrations only when all pending ones had run, so after a failure the next run repeats those that had already finished, also with the new release. For example, the first migration dropped table `a`, the second renamed `b` to `a`, and the third failed. The next run drops `a` again, with the rows that were in `b`.
