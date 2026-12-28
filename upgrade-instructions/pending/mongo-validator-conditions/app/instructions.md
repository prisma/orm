---
changes:
  - id: mongo-validator-conditions
    summary: |
      Prisma now sees every condition in the validator of a MongoDB collection, also one that somebody added by hand beside Prisma's `$jsonSchema` or in its place. `prisma db verify` reports it and `--strict` fails on it, `prisma db update` prints it when it removes it, and `prisma db migrate` stops instead of removing it. 8.0.1 passed over such conditions, so look for them in each database before the next deploy.
    detection:
      glob: "**/*.{prisma,ts}"
      matches:
        - '@prisma/orm-mongo'
---

## `mongo-validator-conditions`

This applies to a project that uses MongoDB. Below, "8.0.1" stands for that release (`8.0.1-ea.0` for the MongoDB packages) and the release candidates before it.

MongoDB checks each written document against the validator of its collection. Prisma sets a validator with one condition, a `$jsonSchema`. Somebody may have added a condition of their own by hand, such as an `$expr`. 8.0.1 reported a match for such a validator, although the database then refuses writes the contract allows. And a migration that changed the validator removed the condition without a message, so where such a migration has run, for example on staging, a missing condition doesn't prove that there was none.

### Look for conditions before the next deploy

Ask the user which databases the project has, and run this for each:

```sh
prisma db verify --schema-only --db <url>
```

Without `--schema-only`, a database that has migrations pending stops at its contract signature, and its schema isn't looked at. That is the database at which the next deploy would stop. `prisma db migrate --dry-run` doesn't look at validators, so it can exit `0` there and doesn't announce the stop. The output of `prisma db verify` also lists what the pending migrations will change; look only for validators.

`users/validator:$expr` names a collection and a condition. An extra `users/validator` is a validator on a collection for which the contract has none. A collection that is in no contract is listed only by its name, without its validator, so when one of the project's migrations sets a validator there, look at it with `prisma db schema`, as below. If there is neither, there is nothing to do for that database. In a pipeline that runs `prisma db verify --strict`, such a condition now fails the run.

Otherwise ask the user what the condition is for, and whether it is written down anywhere else. Keep a copy of each condition. This command changes nothing and works for every database, also with migrations pending:

```sh
prisma db schema --db <url>
```

Under the collection's `validator` it prints a line for each condition, such as `condition {"$expr":{"$ne":["$name","root"]}}`, with the validation level and action above them. The part in braces is what `mongosh` takes. Copy it from this output and not from `--json`, which writes an ObjectId or a date as a plain string. To put a condition back beside whatever the validator then has, paste it after the last three dots. It replaces a condition of the same name, such as an `$expr` that a migration set:

```js
db.runCommand({
  collMod: 'users',
  validator: { ...db.getCollectionInfos({ name: 'users' })[0].options.validator, ...{"$expr":{"$ne":["$name","root"]}} },
});
```

`mongosh` leaves out the option `x` of a regular expression when it reads the present validator, so put back every condition that has one, not only the one that is missing. Don't copy a validator with `EJSON.stringify` to read it back with `EJSON.parse`: that turns `{ $regex: '^a', $ne: 'admin' }` into a regular expression and drops the `$ne`. `prisma db verify` may also report that the collection's `$jsonSchema` differs. A change of the model that this database hasn't got yet is the usual cause, and needs nothing. Otherwise somebody changed it by hand: keep a copy of what this prints in `mongosh`, which keeps ObjectIds and dates: `EJSON.stringify(db.getCollectionInfos({ name: 'users' })[0].options.validator.$jsonSchema, null, 2, { relaxed: false })`.

Then choose one of these with the user:

- **It can go.** `prisma db update` removes the condition and prints the old validator; run it with `--dry-run` first, because it prints when it ends. `prisma db migrate` doesn't remove it: it stops at a migration that sets the validator of that collection, normally before it changes anything. If it can go from every database, give it with its value in the last argument of the first pending operation that sets the validator, `removeConditions: { $expr: { $ne: ['$name', 'root'] } }`. The error prints this, filled in; import the BSON classes it uses from `@prisma/orm-mongo/bson`. A database that holds another `$expr` still stops, so nothing goes that you haven't looked at. Run that `migration.ts` with `node`, and deploy. For this database only, use the two lines for `mongosh` in the error: keep the one that adds the condition again, run the one that removes it, then run `prisma db migrate` again. A condition you add back is enforced with the validation level and action the migration sets, normally `strict` and `error`.
- **It has to stay.** Write it into the validator of every pending migration that sets this collection's validator, in its `migration.ts`, beside the `$jsonSchema` that is there. The error of `prisma db migrate` names them all. `setValidation` takes only a `$jsonSchema`, so replace it with a `collMod` that has the whole validator. If the operation already sets a condition of that name, put both into a `$and` in its place, `$and: [{ $expr: <its own> }, { $expr: <the rule> }]`. If the operation has a `$and` too, make one of the two: in an object with two, only the last counts. The error prints the finished `$and`. Run each file with `node` and deploy. A database that has already applied the migration doesn't run it again. If the condition has to be there too, add it in `mongosh`: `db.runCommand({ collMod: 'users', validator: { ...db.getCollectionInfos({ name: 'users' })[0].options.validator, $expr: <the rule> } })`. That replaces an `$expr` the validator already has; if it has one, set `$and` with both there too, together with the entries of a `$and` that is there. If no such migration is pending, the databases that have the condition need nothing now. A new database, such as one CI builds on each run, doesn't get it until a migration sets it or you add it there each time. `prisma db verify` goes on warning about the condition and `--strict` fails, so a pipeline has to go without `--strict`. Each later migration that changes the validator has to set it again. If one leaves it out, a database that has passed the earlier migration stops, but a new database loses the condition without a message.
- **It has to stay, and Prisma no longer has to manage the collection.** In a contract written in TypeScript, set `controlPolicy: 'external'` on the model, run `prisma contract emit`, and plan a migration. From then on Prisma sets neither the validator nor the indexes of that collection and doesn't create it. `prisma db verify` accepts the condition, and still fails when an index the contract declares is missing. A new database doesn't get the condition by itself. A migration that is already pending still sets the validator, so get that one through first in one of the ways above. Tell the user two more costs:
  - The `$jsonSchema` Prisma set before stays in the database and allows no other fields. A field added to the model later is refused on write, while `prisma db verify --strict` passes. So once the migration is deployed, take it out in each database and keep only the condition. If a condition holds a regular expression with the option `x`, don't use `rule` below: `mongosh` drops the option as it reads the validator. Write the conditions there as `prisma db schema` prints them.

    ```js
    const { $jsonSchema, ...rule } = db.getCollectionInfos({ name: 'users' })[0].options.validator;
    db.runCommand({ collMod: 'users', validator: rule });
    ```

    MongoDB then no longer checks the fields of the documents. To keep the other checks, set `additionalProperties: true` in it, or, for a model with variants, in each entry of its `oneOf`: MongoDB then accepts new fields unchecked and still checks the others.
  - A new index on the collection has to be created by hand in every database. For a new database, run `prisma db migrate --to <the migration that made the collection external>`, create the index, then run `prisma db migrate`.

### Migrations written by hand that set a condition

This concerns a `migration.ts` that calls `collMod` or `setValidation` for a collection to which an earlier migration of the project gave a condition beside `$jsonSchema`, and that leaves the condition out or gives it another value. A new database, which applies both, goes through. A database that already has the condition stops at the later one. If the condition is meant to go, give it, with the value the earlier migration sets, in the last argument of the later operation and run the file with `node`:

```diff
-collMod('users', { validator: { $jsonSchema: schema } }, { checkDocuments: true })
+collMod('users', { validator: { $jsonSchema: schema } }, { checkDocuments: true, removeConditions: { $expr: { $ne: ['$name', 'root'] } } })
```

8.0.1 refuses a migration that has this option, so upgrade everyone who runs migrations, and the deploy, first. The change is safe when another database has applied the migration, because the contract it ends at stays the same. `prisma migration status` then shows the migration on that database as neither applied nor pending.

### Running a `migration.ts` again

Running an unchanged `migration.ts` that calls `collMod` with a `$jsonSchema` again writes another hash once, because its check now covers the whole validator. There is no reason to do that: the files that are there keep working as they are.
