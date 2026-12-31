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

MongoDB lists an index while it still reads the documents to fill it, and removes it again if one doesn't fit, for example because two documents repeat a value of a unique index. 8.0.1 took every listed index as finished. So if a `prisma db migrate` was interrupted meanwhile, the next one could record the database as up to date, and the index disappeared a moment later. The new release waits for the index, so a `prisma db migrate` that is repeated after an interruption now takes as long as MongoDB needs for it, as the first run does. Check that the time limit of the job that runs it allows for that. It doesn't repair a database that has lost an index.

Check every database after you have installed the new release and before you run `prisma contract emit` or plan a migration. **Tell the user first that nobody should deploy to a database, or run `prisma db migrate` or `db update` on it, before step 3 is done.** Otherwise a run can stop after its operations have run, and the next one repeats some of them.

### 1. Check

This changes nothing:

```sh
prisma db verify --db <url>
```

- **The signature and the schema match,** without "Schema warnings": this database is fine.
- **`missing: users/index:email_1`:** run `db.users.getIndexes()` in `mongosh`, connected to the application's database. If it doesn't show `email_1`, the index is missing: go on with step 2. If it does, it only differs from the contract.
- **MongoDB is still creating an index:** run the command again later.
- **`CONTRACT.INDEX_STATE_READ_FAILED`:** follow `mongo-collstats-permission` below, then come back.
- **Anything else,** also an index that only differs: change nothing, and show the user what the command has printed.

Don't follow the general advice that the command prints: it changes more than the index, or gives it up.

### 2. Let the user decide

Show the user the missing index and the command that creates it. `prisma migration plan` finds nothing to do here, because the contract is unchanged. `prisma db update --dry-run --db <url>` changes nothing and prints the command under "Operation preview":

```js
db.getCollection("users").createIndex({ "email": 1 }, { unique: true, name: "email_1" })
```

If it is refused or doesn't print the index, show the user the index as the contract has it. Tell them what the decision depends on:

- Creating an index can take hours on a large collection.
- A unique index refuses repeated values, and can't be created while documents repeat one. Then the command fails, names the value, which is `null` for a missing field, and changes no document. The user decides what happens to these documents.
- **An index with `expireAfterSeconds` deletes every document older than that as soon as it is there.**

Create the index only if the user says so.

### 3. Check again

Run the command of step 1 again. The index must no longer be reported.

**`prisma db migrate` can run again only if you know that no earlier run has stopped in the migrations that are pending, or if the user has decided it.** The logs of the deploys show it, or the user knows. After such a stop, the next run repeats their operations, except those whose `postcheck` in `ops.json` shows that they are done. A `dropCollection` has none and can then delete documents.

**If you can't check a database, or the user hasn't decided yet,** finish the upgrade, and write that in your report, with these steps and the last commit that has the contract of 8.0.1, which the check needs.

## `mongo-collstats-permission`

To see whether an index is finished, Prisma now reads the statistics of its collection. For that, the user of the database needs the permission `collStats` on the whole database. MongoDB's own roles, such as `readWrite`, include it; a role that somebody has defined can lack it. The running application isn't affected.

**1. Check** each database, with the user in the URL that runs Prisma's commands there. This changes nothing:

```sh
prisma db verify --schema-only --db <url>
```

If it stops with `CONTRACT.INDEX_STATE_READ_FAILED`, the permission is missing. If it reports the schema, with or without differences, there is nothing to do, also on a server without access control, unless the user's role has permissions for single collections: then go on with step 2, because the next migration can need another collection. A database that has no index yet can't show it: there, the first `prisma db migrate` stops with this error before its first operation on your collections.

**2. Add it.** Ask the user first. An administrator has to do it. For a role `migrator` that was created in the database `admin`, and the application's database `shop`:

```js
db.getSiblingDB('admin').grantPrivilegesToRole('migrator', [
  { resource: { db: 'shop', collection: '' }, actions: ['collStats'] },
]);
```

On MongoDB Atlas, do it with the tools of Atlas, which undoes other changes. Then check again.
