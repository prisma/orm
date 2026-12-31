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

MongoDB lists an index while it still reads the documents to fill it, and removes it again if one doesn't fit, for example because two documents hold the same value of a unique index. 8.0.1 took every listed index as finished. So if a `prisma db migrate` was interrupted meanwhile, the next one could record the database as up to date, and the index disappeared a moment later. The new release waits for the index, but doesn't repair such a database.

Check every database after you have installed the new release and before you run `prisma contract emit` or plan a migration. **Tell the user first that nobody should deploy to a database, or run `prisma db migrate` or `db update` on it, before step 3 is done.** Otherwise a run can stop after its operations have run, and the next one repeats some of them.

**If you can't tell for sure whether an index is missing, or whether a run has stopped before, change nothing, and ask the user with what you have found.**

### 1. Check

This changes nothing:

```sh
prisma db verify --db <url>
```

For `mongosh`, here and below, name the application's database in the URL, such as `mongodb://…/shop`, or you are in the database `test`.

- **The signature and the schema match:** this database is fine, unless "Schema warnings" lists an index, such as `users/index:email_1`. If `db.users.getIndexes()` in `mongosh` doesn't show it, it is missing: go on with step 2.
- **`missing: users/index:email_1`:** if `db.users.getIndexes()` doesn't show `email_1`, the index is missing: go on with step 2. If it does, it only differs from the contract: don't repair it here. If its `collation` differs, follow `mongo-default-collation-indexes` in this upgrade, and otherwise tell the user.
- **MongoDB is still creating an index:** run the command again later.
- **A shard, one of the servers of a cluster, lacks an index:** go on with step 2, connected to `mongos`, the cluster's router.
- **`CONTRACT.INDEX_STATE_READ_FAILED`:** follow `mongo-collstats-permission` below, then come back.
- **`CONTRACT.SIGNATURE_MISMATCH`:** the database was last brought to another contract than the project's, usually because a migration is pending. Add `--schema-only` to see every difference. An index is surely missing only if `prisma migration status --db <url>` marks a migration that creates it as `applied`, and none that drops it. Any other can belong to a pending migration, and creating it could do harm: ask the user.
- **`CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`:** only a release candidate has changed this database, and `db verify` can't read it yet. Ask the user, with the indexes of the contract that `getIndexes()` doesn't show.
- **Any other difference** doesn't come from this mistake. Tell the user.

Don't follow the general advice that the command prints: it changes more than the index, or gives it up.

### 2. Create the index

1. **Get the command.** `prisma db update --dry-run --db <url>` changes nothing and prints it under "Operation preview":

   ```js
   db.getCollection("users").createIndex({ "email": 1 }, { unique: true, name: "email_1" })
   ```

   Take only the line of the missing index. If the command is refused or doesn't print it, write the line from the `createIndex` operation in the migration's `ops.json`, with all of its options and the collection's present name.
2. **Ask the user before you run it on a database that people use.** It can take hours and slow the database down, and a unique index refuses writes that repeat a value from then on. **With `expireAfterSeconds`, MongoDB deletes every document older than that as soon as the index is there,** so tell the user how many these are.
3. **Run it in `mongosh`.** If it fails with `DuplicateKey`, documents repeat a value of the unique index. The error names the value. For an index on one field that holds no lists, and without other options, this shows every repeated value. A missing field counts as `null`:

   ```js
   db.users.aggregate(
     [{ $group: { _id: { $ifNull: ['$email', null] }, count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }],
     { allowDiskUse: true },
   );
   ```

   For any other index, go by the error, one value at a time. Let the user decide which documents to change, and how: never do it on your own. Then run the command again. If new repeated values keep coming in, the application has to stop writing to the collection meanwhile.
4. If it fails for another reason, such as a missing permission, show the user the error. A command that failed has changed no document.

### 3. Check again

Run the command of step 1 again. The index must no longer be reported.

**`prisma db migrate` can run again only if you know that no earlier run has stopped in the migrations that are pending.** The logs of the deploys show it, or the user knows. After such a stop, the next run repeats their operations, except those whose `postcheck` in `ops.json` shows that they are done. A `dropCollection` has none and can then delete documents, so ask the user first.

**If you can't reach a database,** finish the upgrade, and write in your report that it is unchecked, with these steps and the last commit that has the contract of 8.0.1, which the check needs.

## `mongo-collstats-permission`

To see whether an index is finished, Prisma now reads the statistics of its collection. For that, the user of the database needs the permission `collStats` on the whole database. MongoDB's own roles, such as `readWrite`, include it; a role that somebody has defined can lack it. The running application isn't affected.

**1. Check** each database, with the user in the URL that runs Prisma's commands there. This changes nothing:

```sh
prisma db verify --schema-only --db <url>
```

If it stops with `CONTRACT.INDEX_STATE_READ_FAILED`, the permission is missing. If it reports the schema, with or without differences, there is nothing to do, also on a server without access control, unless the user's role has permissions for single collections: then go on with step 2, because the next migration can need another collection. A database that has no index yet can't show it: there, the first `prisma db migrate` stops with this error before its first operation.

**2. Add it.** Ask the user first. An administrator has to do it. For a role `migrator` that was created in the database `admin`, and the application's database `shop`:

```js
db.getSiblingDB('admin').grantPrivilegesToRole('migrator', [
  { resource: { db: 'shop', collection: '' }, actions: ['collStats'] },
]);
```

On MongoDB Atlas, do it with the tools of Atlas, which undoes other changes. Then check again.
