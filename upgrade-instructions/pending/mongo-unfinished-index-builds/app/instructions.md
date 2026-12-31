---
changes:
  - id: mongo-missing-indexes
    summary: |
      For every project with a MongoDB database that Prisma 8.0.1 or a release candidate has changed, also when every deploy succeeded: check each database once with `prisma db verify`, before you emit the contract again or plan a migration. 8.0.1 could record a database as up to date although an index was missing, a unique one for example.
    detection:
      glob: "**/prisma.config.{ts,mts,js,mjs}"
      matches:
        - '@prisma/orm-mongo'
  - id: mongo-collstats-permission
    summary: |
      Only for MongoDB, and only when Prisma's commands run as a database user with a custom role: every command that reads the schema, such as `prisma db verify` and `prisma db migrate`, now needs the permission `collStats`. The built-in roles `read`, `readWrite`, `dbAdmin`, `dbOwner` and `root` include it.
    detection:
      glob: "**/prisma.config.{ts,mts,js,mjs}"
      matches:
        - '@prisma/orm-mongo'
---

## `mongo-missing-indexes`

MongoDB lists an index while it still reads the documents to fill it, and removes the index again if one doesn't fit, for example because two documents hold the same value of a unique index. 8.0.1 took every listed index as finished. So if a `prisma db migrate` was interrupted while MongoDB created an index, the next one could record the database as up to date, and the index disappeared a moment later. No log shows it, and without a unique index nothing refuses repeated values. The new release waits until an index is finished, but it doesn't repair a database that 8.0.1 left like this.

Check every database of the project, production above all, after you have installed the new release and before you run `prisma contract emit` or plan a migration: the check compares the database with the contract that 8.0.1 emitted.

### 1. Check

This changes nothing:

```sh
prisma db verify --db <url>
```

- **The signature and the schema match:** this database is fine, unless a missing index stands under "Schema warnings". Then go on with step 2.
- **`missing: users/index:email_1`:** look at `db.users.getIndexes()` in `mongosh`. If `email_1` isn't there, the index is missing: go on with step 2. If it is there, it only differs from the contract. Don't repair it here. If the difference is its collation, follow `mongo-default-collation-indexes` in this upgrade. Otherwise tell the user.
- **MongoDB is still creating an index:** run the command again later.
- **A shard lacks an index:** go on with step 2, connected to `mongos`, the router of the cluster.
- **`CONTRACT.INDEX_STATE_READ_FAILED`:** follow `mongo-collstats-permission` below, then come back.
- **`CONTRACT.SIGNATURE_MISMATCH`:** the database is at another contract, for example because a migration is pending. Run `prisma db verify --schema-only --db <url>`, which also lists what the pending migrations change. Only an index that a migration creates which this database has finished, and that no later one drops, is missing.
- **Any other difference** doesn't come from this mistake. Tell the user.

While an index is missing, don't follow the general advice that the command prints. `prisma db update` changes more than the index, a change of the contract would give up the unique rule, and a pending `prisma db migrate` would stop after its operations have run. So let no deploy run on this database before step 3.

### 2. Create the index

1. **Get the command.** `prisma db update --dry-run --db <url>` changes nothing and prints it under "Operation preview":

   ```js
   db.getCollection("users").createIndex({ "email": 1 }, { unique: true, name: "email_1" })
   ```

   Take only the line of the missing index. If it isn't printed, write it from the `createIndex` operation in the `ops.json` of the migration that creates the index, with all of its options.
2. **Run it in `mongosh`.** If it succeeds, go on with step 3.
3. **If it fails with `DuplicateKey`,** documents hold the same value of the unique index. The error names the value, and no document has changed. A document without the field counts as holding `null`. For an index on one field without a collation or other options, this lists every repeated value with its documents:

   ```js
   db.users.aggregate(
     [
       { $group: { _id: { $ifNull: ['$email', null] }, documents: { $push: '$_id' }, count: { $sum: 1 } } },
       { $match: { count: { $gt: 1 } } },
     ],
     { allowDiskUse: true },
   );
   ```

   For any other index, go by the error, one value at a time.
4. **Let the user decide** which documents to change, and how. Show them the whole documents. Never delete or change one on your own. Then go back to 2. If new repeated values keep coming in, the application has to stop writing to the collection until the index is there.

### 3. Check again

Run the command of step 1 again. The index must no longer be reported. Differences that come only from a pending migration are right, and `prisma db migrate` can now run.

If a `prisma db migrate` has stopped on this database before, look at its migration first: the next run repeats every operation without a check, such as a `dropCollection` or a data transform without `check`. If that would delete or change data, ask the user before you run it.

**If you can't reach a database,** you can still finish the upgrade. Write in your report which databases are unchecked, and give the user these steps.

## `mongo-collstats-permission`

With a built-in role, there is nothing to do. The running application isn't affected either, only Prisma's commands.

To see whether an index is finished, Prisma now reads the statistics of its collection. For that, the user of the database needs the permission `collStats` on the whole database. Without it, `prisma db verify`, `db sign`, `db schema`, `db init`, `db update` and `db migrate` stop with `CONTRACT.INDEX_STATE_READ_FAILED`. `prisma db migrate --dry-run` doesn't notice it.

**1. Check** each database, production above all. Connect with `mongosh` as the user that runs Prisma's commands there, with the application's database in the URL, and run:

```js
db.runCommand({ connectionStatus: 1, showPrivileges: true }).authInfo.authenticatedUserPrivileges
  .filter(({ actions }) => actions.includes('collStats'))
  .map(({ resource }) => resource);
```

If the list has the application's database with an empty `collection`, such as `{ db: 'shop', collection: '' }`, or `{ db: '', collection: '' }`, there is nothing to do. Single collections aren't enough. If the server runs without access control, the list is empty, and there is nothing to do either.

**2. Add it.** Ask the user before anybody changes a role on a database that people use. An administrator has to do it. For a custom role `migrator` that was created in `admin`, and the application's database `shop`:

```js
db.getSiblingDB('admin').grantPrivilegesToRole('migrator', [
  { resource: { db: 'shop', collection: '' }, actions: ['collStats'] },
]);
```

On MongoDB Atlas, add the action `collStats` for this database to the custom role with the tools of Atlas, because Atlas undoes changes that are made another way. Then check again.
