---
changes:
  - id: mongo-prisma-collections-behind
    summary: |
      On MongoDB, `prisma db verify` reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` and exits with 4 on a database that 8.0.1 set up, until a command that changes the database has run once with the new release.
    detection:
      glob: "**/prisma.config.{ts,mts,js,mjs}"
      matches:
        - '@prisma/orm-mongo'
---

## `mongo-prisma-collections-behind`

This applies to a project on MongoDB whose databases were set up by 8.0.1 (`8.0.1-ea.0` for the MongoDB packages) or an earlier release.

The new release adds an optional field to the validator of `prisma_signatures`, one of the collections Prisma keeps for itself. The first `prisma db migrate`, `prisma db update` or `prisma db init` with the new release does that before anything else, and so does `prisma db sign`. Until then, `prisma db verify` exits with 4 and says `The records Prisma keeps for itself in this database are behind the installed release of Prisma`. Nothing is wrong with the database, and the application runs.

This concerns every team whose pipeline runs `prisma db verify` before the deploy, or as a check of its own. Look for such a job:

- **It runs after the command that changes the database:** there is nothing to do.
- **It runs before that command, or alone:** run the command the project uses, `prisma db migrate` or `prisma db update`, once on each database with the new release. The job passes from then on. Ask the user before you run it on a shared database, because it also applies what is pending. If the project uses `prisma db migrate`, first follow `mongo-recorded-migrations`, which asks whether a run of 8.0.1 ever stopped on that database.

8.0.1 still works on a database that the new release has brought up to date, with one exception: when a `prisma db migrate` of the new release has stopped in the middle of a migration, never run `prisma db migrate` of 8.0.1 there until the new release has finished it. The new release writes down which operations have finished, and 8.0.1 ignores that. It runs them again, which can change data twice or delete documents, and no message says so. This matters when a team rolls back a failed deploy: roll back the application, but don't let the old release run `prisma db migrate`.
