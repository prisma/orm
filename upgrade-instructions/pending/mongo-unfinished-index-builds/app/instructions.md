---
changes:
  - id: mongo-create-index-right
    summary: |
      On MongoDB, `prisma db migrate` sends `createIndexes` also for an index that already exists, to wait for a build that has not ended. The database user needs the `createIndex` right even when somebody else builds the indexes beforehand.
    detection:
      glob: "**/migrations/**/ops.json"
      matches:
        - '"kind":\s*"createIndex"'
---

## `mongo-create-index-right`

This applies only to MongoDB, and only when the database user that runs `prisma db migrate` may not create indexes. That is rare: the built-in roles `readWrite`, `dbAdmin`, `dbOwner` and `root` include the right, so it needs a custom role without it.

A migration that creates an index used to skip it without a command when the database already had it. It now sends `createIndexes` for that index. This changes nothing when the index is finished, and waits when MongoDB is still building it. A user who may not create indexes gets MongoDB's error `not authorized`, and the command stops. `prisma db init` and `prisma db update` send the command only for an index that is missing or still being built, and for the indexes of an extension's migrations.

**Check whether the user has the right.** Run this in `mongosh`, connected as the user that runs `prisma db migrate`:

```js
db.runCommand({ connectionStatus: 1, showPrivileges: true }).authInfo.authenticatedUserPrivileges
  .filter(({ actions }) => actions.includes('createIndex'))
  .map(({ resource }) => resource)
```

If the list has the application's database, as in `{ db: 'shop', collection: '' }`, or a resource that covers every database, as in `{ db: '', collection: '' }`, there is nothing to do. If you can't connect to the database, tell the person you work for which right is needed, and give them this check and the command below.

**If the right is missing,** an administrator of the database has to add it, because the user that runs migrations usually can't change roles. Ask before anyone changes a role on a database people use. For a role `migrator` that was created in the database `admin`, and an application that uses the database `shop`:

```js
db.getSiblingDB('admin').grantPrivilegesToRole('migrator', [
  { resource: { db: 'shop', collection: '' }, actions: ['createIndex'] },
]);
```

Then run the check again: the list now has the application's database.
