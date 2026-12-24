---
changes:
  - id: mongo-collstats-right
    summary: |
      Only for MongoDB, and only when Prisma's commands run as a database user with a custom role: every command that reads the schema, such as `prisma db verify` and `prisma db migrate`, now needs the `collStats` right. The built-in roles `read`, `readWrite`, `dbAdmin`, `dbOwner` and `root` include it.
    detection:
      glob: "**/prisma.config.{ts,mts,js,mjs}"
      matches:
        - '@prisma/orm-mongo'
---

## `mongo-collstats-right`

This applies only to MongoDB, and only when Prisma's commands run as a database user with a **custom role**. With a built-in role such as `read`, `readWrite`, `dbAdmin`, `dbOwner` or `root`, there is nothing to do. If you don't know the role, step 1 shows it. The running application is not affected, only Prisma's commands.

MongoDB lists an index from the moment its build starts, and the build can still fail. Prisma now checks that an index is finished before it treats it as existing. For that the user needs the `collStats` right on the application's database. Without it `prisma db verify`, `db sign`, `db schema`, `db init`, `db update` and `db migrate` stop with `CONTRACT.INDEX_BUILDS_READ_FAILED`. `db migrate` stops before it applies any of your migrations.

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
