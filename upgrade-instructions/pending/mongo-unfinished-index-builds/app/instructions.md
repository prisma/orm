---
changes:
  - id: mongo-index-build-rights
    summary: |
      Only for MongoDB, and only when a database user has a custom role: Prisma now needs the `collStats` right for every command that reads the schema, such as `prisma db verify`, and the `createIndex` right for `prisma db migrate`, also for an index that already exists. The built-in roles `readWrite`, `dbAdmin` and `dbOwner` include both.
    detection:
      glob: "**/prisma.config.{ts,mts,js,mjs}"
      matches:
        - '@prisma/orm-mongo'
---

## `mongo-index-build-rights`

This applies only to MongoDB, and only when Prisma's commands run as a database user with a **custom role**. With the built-in role `readWrite`, `dbAdmin`, `dbOwner` or `root`, there is nothing to do. The role `read` is enough for `prisma db verify`.

MongoDB lists an index from the moment its build starts, and the build can still fail. Prisma now checks that an index is finished before it counts it as there. For that the user needs two rights on the application's database:

- `collStats`, for `prisma db verify`, `db sign`, `db schema`, `db init`, `db update` and `db migrate`. Without it they stop with `CONTRACT.INDEX_BUILDS_READ_FAILED`.
- `createIndex`, for `prisma db migrate`, `db init` and `db update`. A migration used to skip an index that already existed without sending a command. It now sends `createIndexes`, which changes nothing when the index is finished. Without the right it stops with `MIGRATION.EXECUTION_FAILED`.

**1. Check the rights** on every database Prisma's commands run against, production above all, because a restricted role is most likely there. Connect with `mongosh` to each as the user that runs the commands there, with the application's database in the URL, and run:

```js
const { authInfo } = db.runCommand({ connectionStatus: 1, showPrivileges: true });
({
  users: authInfo.authenticatedUsers,
  roles: authInfo.authenticatedUserRoles,
  rights: Object.fromEntries(['collStats', 'createIndex'].map((right) => [
    right,
    authInfo.authenticatedUserPrivileges
      .filter(({ actions }) => actions.includes(right))
      .map(({ resource }) => resource),
  ])),
});
```

- `users` is empty: you are not signed in. If the server runs without access control, there is nothing to do. Otherwise connect as the user that runs the commands.
- Both rights list the application's database with an empty `collection`, as in `{ db: 'shop', collection: '' }`, or a resource that covers every database, `{ db: '', collection: '' }`: there is nothing to do.
- A right is missing, or is listed only for single collections, as in `{ db: 'shop', collection: 'users' }`: add it as in step 2. Prisma reads every collection of the database.

**2. Add what is missing.** `roles` names the role and, as `db`, the database it was created in. An administrator has to change it, because the user that runs the commands usually can't. Ask before anyone changes a role on a database people use. On a server you run yourself, with a role `migrator` that was created in `admin` and an application database `shop` (replace all three):

```js
db.getSiblingDB('admin').grantPrivilegesToRole('migrator', [
  { resource: { db: 'shop', collection: '' }, actions: ['collStats', 'createIndex'] },
]);
```

On MongoDB Atlas, change the custom role in the Atlas interface, its command-line tool or its API instead. Atlas undoes changes that are made another way.

Then run step 1 again, as the user that runs the commands.

**If you can't reach a database,** you can still finish and commit the upgrade. Write in your report: which databases are unchecked, that a user with a custom role needs `collStats` and `createIndex` there, that this has to be settled before the next Prisma command runs against them, and steps 1 and 2.
