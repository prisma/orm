---
changes:
  - id: mongo-validator-conditions
    summary: |
      Prisma now sees every condition in the validator of a MongoDB collection, also one that somebody added by hand beside Prisma's `$jsonSchema` or in its place. `prisma db verify` reports it and `--strict` fails on it, `prisma db update` prints it when it removes it, and `prisma db migrate` stops before it would remove it. 8.0.1 passed over such conditions, so look for them in each database before the next deploy.
    detection:
      glob: "**/*.{prisma,ts}"
      matches:
        - '@prisma/orm-mongo'
---

## `mongo-validator-conditions`

This applies to a project that uses MongoDB. Below, "8.0.1" stands for that release (`8.0.1-ea.0` for the MongoDB packages) and the release candidates before it.

MongoDB checks each written document against the validator of its collection. Prisma sets a validator with one condition, a `$jsonSchema`. Somebody may have added a condition of their own by hand, such as an `$expr`. 8.0.1 reported a match for such a validator, although the database then refuses writes the contract allows.

### Look for conditions before the next deploy

Ask the user which databases the project has, and run this for each:

```sh
prisma db verify --db <url>
```

A warning such as `users/validator:$expr` names the collection and the condition. A warning `users/validator` is a validator on a collection for which the contract has none. If there is no such line, there is nothing to do for that database. In a pipeline that runs `prisma db verify --strict`, such a condition now fails the run.

Otherwise ask the user what the condition is for, and whether it is written down anywhere else. This prints the whole validator in `mongosh`:

```js
EJSON.stringify(db.getCollectionInfos({ name: 'users' })[0].options.validator);
```

Then choose one of these with the user:

- **It can go.** Keep what the command above printed. `prisma db update` removes the condition and prints the old validator; run it with `--dry-run` first, because it prints when it ends. `prisma db migrate` does not remove it: it stops, before it changes anything, at a migration that sets the validator of that collection. Its error gives two lines for `mongosh`. The first is the validator as it is, and the second removes the condition. Run the second, then `prisma db migrate` again.
- **It has to stay.** A contract cannot hold it. Give the collection another control policy than `managed`, which only a contract written in TypeScript can do. The cost: Prisma then changes nothing in that collection any more, so it no longer sets its own validator or indexes there, and the contract gets another storage hash. Before the deploy that brings the new contract, `prisma db migrate` still stops at a pending migration that sets the validator, so remove the condition for that run and add it again afterwards.

### Migrations written by hand that set a condition

This concerns a `migration.ts` that calls `collMod` or `setValidation` for a collection to which an earlier migration of the project gave a condition beside `$jsonSchema`. If the later one leaves the condition out, or gives it another value, `prisma db migrate` stops there, on a new database too. If the later migration is meant to remove it, and no database has applied that migration, say so in its last argument and run the file with `node`:

```diff
-collMod('users', { validator: { $jsonSchema: schema } }, { checkDocuments: true })
+collMod('users', { validator: { $jsonSchema: schema } }, { checkDocuments: true, removeOtherConditions: true })
```

8.0.1 refuses a migration that has this option, so upgrade everyone who runs migrations, and the deploy, first. If a database has applied the migration already, leave the file as it is, and remove the condition by hand on the databases that have not.

### Running a `migration.ts` again

Running an unchanged `migration.ts` that calls `collMod` with a `$jsonSchema` again writes another hash once, because its check now covers the whole validator. Don't do that for a migration that a database has applied. The files that are there keep working as they are.
