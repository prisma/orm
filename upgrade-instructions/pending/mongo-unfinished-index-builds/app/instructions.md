---
changes:
  - id: mongo-missing-indexes
    summary: |
      For every project with a MongoDB database that Prisma 8.0.1 or a release candidate has changed, also when every deploy succeeded: check each database once with `prisma db verify`, before you emit the contract again or plan a migration. 8.0.1 could record a database as up to date although an index was missing, a unique one for example, and `prisma db migrate` doesn't notice it as long as no migration is pending.
    detection:
      glob: "**/prisma.config.{ts,mts,js,mjs}"
      matches:
        - '@prisma/orm-mongo'
  - id: mongo-collstats-right
    summary: |
      Only for MongoDB, and only when Prisma's commands run as a database user with a custom role: every command that reads the schema, such as `prisma db verify` and `prisma db migrate`, now needs the `collStats` right. The built-in roles `read`, `readWrite`, `dbAdmin`, `dbOwner` and `root` include it.
    detection:
      glob: "**/prisma.config.{ts,mts,js,mjs}"
      matches:
        - '@prisma/orm-mongo'
  - id: mongo-precheck-failed-check
    summary: |
      On MongoDB, `MIGRATION.PRECHECK_FAILED` no longer has `failedCheck` in its `meta` when the index to create exists under another name. `index` and `collection` are there instead.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bfailedCheck\b'
---

## `mongo-missing-indexes`

MongoDB lists an index from the moment its build starts, and removes it if the build fails, for example because two documents hold the same value of a unique index. 8.0.1 took a listed index as finished. So after an interrupted command, or two deploys at the same time, it could record the database as up to date, and the index was gone a moment later. The deploy logs don't show it. While a unique index is missing, nothing refuses repeated values.

Below, "8.0.1" stands for that release (`8.0.1-ea.0` for the MongoDB packages) and the release candidates before it.

**When.** Do this after you have installed the new release, and before you run `prisma contract emit` or plan a migration. `prisma db verify` compares the database with the emitted contract, so it needs the one 8.0.1 emitted. Other entries of this upgrade change the contract, such as `mongo-text-and-2d-index-collation`: follow them after this check. Don't run the check with 8.0.1 itself: it doesn't see that an index is still being built.

If a `prisma db migrate` of 8.0.1 stopped on a database, and no run has finished the migration that stopped since, follow `mongo-recorded-migrations` in this upgrade for that database first. Its last step sends you here. Then do this check, go back to that step, and run no `prisma db migrate` before it says so.

### Check each database

Run this for every database of the project, production above all. It changes nothing:

```sh
prisma db verify --db <url>
```

While an index is missing, don't follow the advice the commands print: `prisma db update` changes more than the index, changing the contract source to describe the database would give up the unique rule, and `prisma db migrate` stops.

- **It says that the signature and schema match.** This database is fine, unless "Schema warnings" lists a missing index, which happens on an `observed` collection. Then repair that index as below.
- **`missing: users/index:email_1`.** Run `db.users.getIndexes()` in `mongosh` first. If it doesn't list `email_1`, the index is missing on the collection `users`: repair it as below. Until then, let no deploy run `prisma db migrate` on this database: a pending migration would stop with `MIGRATION.SCHEMA_VERIFY_FAILED` after its operations have run.
- **`missing: users/index:email_1`, but `db.users.getIndexes()` lists `email_1`.** The index isn't missing. It differs from the contract, and the command usually prints `extra: users/index:email_1` as well. Don't repair it here, and don't change any documents. Compare what `getIndexes()` prints with the `createIndex` operation in the `ops.json` of the migration that creates the index, or with the contract. If only the collation differs, finish this check for the other indexes, then follow `mongo-default-collation-indexes` in this upgrade. An index without a collation has its collection's default one, which `db.getCollectionInfos({ name: 'users' })[0].options.collation` shows, and `getIndexes()` prints no collation for a `simple` index. If anything else differs, tell the user: that doesn't come from this mistake.
- **It says that MongoDB is still building an index.** Wait and run it again.
- **It says that an index is missing on a shard.** Repair it in the same way, connected to `mongos`.
- **`CONTRACT.SIGNATURE_MISMATCH`.** The database is at another contract, for example because a migration is pending, and the command has not looked at the indexes. Run `prisma db verify --schema-only --db <url>`, which also lists what pending migrations still have to change, and `prisma migration status --db <url>`.

  - An index is missing only if a migration that the database has finished creates it, and no later one that it has finished drops it. The database has finished every migration up to the contract it is at, which the second command shows, also one without the mark `applied`. In a project without migrations, every index that it lists is missing, except one that came into the contract after the last `prisma db update` on this database.
  - The first command doesn't compare an index that a pending migration drops, nor any index of a collection that a pending migration renames. For these, run the `$collStats` query in step 4 of `mongo-recorded-migrations` in this upgrade on the collection, under the name it has now. It also shows an index that is still being built. Compare its answer with the `createIndex` operations of the migrations that the database has finished. After you repair such an index, run the query again: step 5 of the repair can't show it.
- **`CONTRACT.INDEX_BUILDS_READ_FAILED`.** The user lacks a right. Follow `mongo-collstats-right` in this upgrade, then come back.
- **`extra:`** is something the contract doesn't have, such as an index made by hand. Leave it alone.
- **Any other difference** is a change of a pending migration, such as its validator, or doesn't come from this mistake. Tell the user about the second kind.

While you wait for the user's answer about one database, go on with the others.

### Repair a missing index

Create the index in `mongosh`. `prisma db update` would also drop an index that somebody added by hand, for example.

1. **Get the command.** `prisma db update --dry-run --db <url>` changes nothing and prints it under "Operation preview", such as:

   ```js
   db.getCollection("users").createIndex({ "email": 1 }, { unique: true, name: "email_1" })
   ```

   Take only the line of the missing index. If the command is refused, for example with `MIGRATION.CHANGE_POLICY_FORBIDS`, or doesn't print the index, or a migration is pending, write it from the `createIndex` operation in the `ops.json` of the migration that creates the index, or, in a project without migrations, from the index in the emitted `contract.json`. This operation becomes the command above:

   ```json
   { "kind": "createIndex", "collection": "users", "keys": [{ "field": "email", "direction": 1 }], "unique": true, "name": "email_1" }
   ```

   Take over every key and every other option of the operation too, such as `sparse`, `partialFilterExpression` or `collation`. If a migration that the database has finished has renamed the collection since, write its present name, here and in step 2. If the operation has `"valueFormat": "extendedJson"`, write `EJSON.deserialize(<filter>, { relaxed: false })` for its `partialFilterExpression`, in both steps, or a date in it stays an object. Without the option, large whole numbers are rounded.
2. **For a unique index, look for repeated values,** in `mongosh`, with a line for each field of the index:

   ```js
   db.users.aggregate(
     [
       { $group: { _id: { email: { $ifNull: ['$email', null] } }, ids: { $push: '$_id' }, count: { $sum: 1 } } },
       { $match: { count: { $gt: 1 } } },
     ],
     { allowDiskUse: true },
   );
   ```

   Documents without the field count as holding `null`, so two of them repeat a value. Change the query for an index of one of these kinds:

   - **With a `collation`:** put it beside `allowDiskUse`, or the query misses values that differ only in case, for example.
   - **`sparse`:** it leaves out documents without the field. Put `{ $match: { email: { $exists: true } } }` first, or, for several fields, a `$match` for documents that have at least one of them.
   - **With a `partialFilterExpression`:** put `{ $match: <that expression> }` first, because only those documents matter.
   - **On a nested field** such as `address.email`: group `'$address.email'` under a name without a dot.

   If a field holds lists, a unique index refuses two documents whose lists share one element, so put these two stages before `$group`. The first keeps an empty list apart from a missing field, and counts an element once that a document repeats, as the index does:

   ```js
   {
     $set: {
       email: {
         $switch: {
           branches: [
             { case: { $eq: ['$email', []] }, then: [[]] },
             { case: { $isArray: '$email' }, then: { $setUnion: ['$email'] } },
           ],
           default: '$email',
         },
       },
     },
   },
   { $unwind: { path: '$email', preserveNullAndEmptyArrays: true } },
   ```

   For a field inside a list of objects, such as `items.sku`, use these stages instead of the ones above:

   ```js
   {
     $set: {
       sku: {
         $cond: [
           { $and: [{ $isArray: '$items' }, { $ne: ['$items', []] }] },
           { $setUnion: [{ $map: { input: '$items', in: { $ifNull: ['$$this.sku', null] } } }] },
           '$items.sku',
         ],
       },
     },
   },
   { $unwind: { path: '$sku', preserveNullAndEmptyArrays: true } },
   { $group: { _id: { sku: { $ifNull: ['$sku', null] } }, ids: { $push: '$_id' }, count: { $sum: 1 } } },
   { $match: { count: { $gt: 1 } } },
   ```

   For an index on several fields of these objects, such as `items.sku` and `items.size`, unwind the list itself once, with `{ $unwind: { path: '$items', preserveNullAndEmptyArrays: true } }` as the only stage before `$group`, and group `'$items.sku'` and `'$items.size'` together, each with `$ifNull`. Only a group whose `ids` hold more than one different `_id` is then a repeat.
3. **If there are any, let the user decide** which documents to change, and how. Show them the whole documents, and name the `_id` of each one that would change and its new value, after you have checked that no other document has that value. Never delete or change one on your own. The `_id`s of two documents made in the same second don't show which is older. The application should stop writing repeated values too, or new ones appear until the index is there.
4. **Create the index** with the command from step 1. If documents still repeat a value, it fails with `DuplicateKey`, names the value and changes no document. Go back to step 2.
5. **Run `prisma db verify --db <url>` again,** or, if a migration is pending, the command with `--schema-only`. The index must no longer be reported. With a pending migration the command still fails, but lists only that migration's changes. That is right, and the full `prisma db verify` passes once `prisma db migrate` has run.
6. **Before `prisma db migrate` runs again,** go through these cases:
   - If step 8 of `mongo-recorded-migrations` sent you here, go back to it now, and don't run `prisma db migrate` yet.
   - If a `prisma db migrate` of the new release has stopped on this database, don't simply run it again: a `dropCollection` whose name the migration uses again, and a data transform that has no `check` or stopped part way, would run a second time and can delete or change data. If the migration that stopped has one of these, first stop the application, make a backup, and do what steps 2 and 8 of `mongo-recorded-migrations` in this upgrade say about them.
   - If an index differs in its collation, follow `mongo-default-collation-indexes` first.

**If you can't reach a database, or have no credentials for it,** you can still finish and commit the upgrade. Write in your report which databases are unchecked, and give the user this section, to follow before `prisma db migrate` runs there again.

## `mongo-precheck-failed-check`

If your code reads `meta.failedCheck` of a `MIGRATION.PRECHECK_FAILED` error, don't expect it when the index to create exists under another name: read `meta.index`, the name of the existing index, and `meta.collection` instead.

## `mongo-collstats-right`

This applies only to MongoDB, and only when Prisma's commands run as a database user with a **custom role**. With a built-in role such as `read`, `readWrite`, `dbAdmin`, `dbOwner` or `root`, there is nothing to do. If you don't know the role, step 1 shows it. The running application is not affected, only Prisma's commands.

MongoDB lists an index from the moment its build starts, and the build can still fail. Prisma now checks that an index is finished before it treats it as existing. For that the user needs the `collStats` right on the application's database. Without it `prisma db verify`, `db sign`, `db schema`, `db init`, `db update` and `db migrate` stop with `CONTRACT.INDEX_BUILDS_READ_FAILED`. `db migrate` stops before it runs any of your migrations.

If the user has the right only for some collections, `db migrate` can stop after the operations of the last migration have run, and it doesn't record that migration. So add the right before the next run. If a run has already stopped like that, don't simply run it again: a `dropCollection` whose name the migration uses again, and a data transform that has no `check` or stopped part way, would run a second time and can delete or change data. If the migration has one of these, first stop the application, make a backup, and do what steps 2 and 8 of `mongo-recorded-migrations` in this upgrade say about them.

**1. Check the right** on every database Prisma's commands run against, production above all, because a restricted role is most likely there. Connect with `mongosh` to each as the user that runs the commands there, with the application's database in the URL, and run:

```js
const { authInfo } = db.runCommand({ connectionStatus: 1, showPrivileges: true });
({
  users: authInfo.authenticatedUsers,
  roles: authInfo.authenticatedUserRoles,
  collStats: authInfo.authenticatedUserPrivileges
    .filter(({ actions }) => actions.includes('collStats'))
    .map(({ resource }) => resource),
});
```

- `users` is empty: you are not signed in. Run `db.getCollectionNames()`. If it answers, the server runs without access control, and there is nothing to do. If it fails, connect as the user that runs the commands.
- `collStats` lists the application's database with an empty `collection`, as in `{ db: 'shop', collection: '' }`, or every database, `{ db: '', collection: '' }`: there is nothing to do.
- It lists neither, or only single collections, as in `{ db: 'shop', collection: 'users' }`: go on with step 2. Prisma reads every collection of the database.

**2. Add the right.** Ask the person you work for before anyone changes a role on a database people use. An administrator of the database has to make the change, because the user that runs the commands usually can't. In the output of step 1, `roles` lists each role with the database it was created in (`db`). Pick the custom role, not a built-in one.

On a server you run yourself, with a role `migrator` that was created in `admin` and an application database `shop` (replace all three):

```js
db.getSiblingDB('admin').grantPrivilegesToRole('migrator', [
  { resource: { db: 'shop', collection: '' }, actions: ['collStats'] },
]);
```

On MongoDB Atlas, add the action `collStats` (`COLL_STATS` in the Atlas API) for the application's database, with no collection named, to the custom role. Use the Atlas interface, its command-line tool or its API. Atlas undoes changes that are made another way.

Then run step 1 again, as the user that runs the commands.

**If you can't reach a database, or have no credentials for it,** you can still finish and commit the upgrade. Write in your report: which databases are unchecked, that a user with a custom role needs `collStats` there before the next of Prisma's commands runs against them, and steps 1 and 2.
