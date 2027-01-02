---
changes:
  - id: mongo-validator-conditions
    summary: |
      Prisma now sees a rule that somebody added by hand to the validator of a MongoDB collection, such as an `$expr`. `prisma db verify` warns about it and fails with `--strict`, and `prisma db migrate` stops before it would remove it. 8.0.1 removed it without a message when it changed the validator. `prisma db update` now removes it each time from a collection that Prisma manages, also when nothing else differs. Look for such rules in each database before the next deploy.
    detection:
      glob: "**/*.{prisma,ts}"
      matches:
        - '@prisma/orm-mongo'
---

## `mongo-validator-conditions`

This applies to a project that uses MongoDB.

### Look for rules before the next deploy

Ask the user which databases the project has, and run this for each. It changes nothing:

```sh
prisma db schema --db <url>
```

A rule is printed under the collection's `validator`, for example as `condition {"$expr":{"$ne":["$name","root"]}}`. If there is none, there is nothing to do for that database. `prisma db migrate --dry-run` doesn't look for such rules.

If there is one, save the part in braces, which is what `mongosh` takes, and ask the user what the rule is for. Then:

- **It may go.** The next `prisma db migrate` that changes this validator stops, and prints a line for `mongosh` that removes the rule from this database. Run the line and start the command again. In a collection that Prisma manages, `prisma db update` removes the rule itself and prints how to put it back.
- **It has to stay.** Write it into the validator of each pending migration that changes this validator, in its `migration.ts`, beside the `$jsonSchema` that is there. `setValidation` takes only a `$jsonSchema`, so replace it with `collMod`. Run each file with `node`. Each later migration that changes the validator has to set the rule again.

If a pipeline runs `prisma db verify --strict`, it now fails on a database that keeps such a rule, also if a `migration.ts` sets it, because a contract can't hold it. Without `--strict` it warns.

### Don't run `db update` on a database that has to keep a rule

In 8.0.1, `prisma db update` left the rule alone as long as the `$jsonSchema` was right. Now it removes the rule on its next run from a collection that Prisma manages, because it makes the database match the contract, and prints a warning with a line that puts it back. If a script runs it against a database with a rule that has to stay, take it out and use `prisma db migrate`. `prisma db init` leaves the rule alone. In a collection whose control policy is `tolerated`, `observed` or `external`, `prisma db update` leaves it alone, too.

### Migrations that set a rule and later drop it

If an earlier migration of the project sets such a rule with `collMod`, and a later one sets the validator without it, a new database goes through both. A database that has only the earlier one stops at the later one. Run the printed line that removes the rule there, and start the command again.

### Don't run an old `migration.ts` again

Running an unchanged `migration.ts` that calls `collMod` with a `$jsonSchema` writes another hash, because its check now covers the whole validator. The files that are there keep working as they are.
