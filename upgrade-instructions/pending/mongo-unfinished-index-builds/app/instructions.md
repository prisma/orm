---
changes:
  - id: mongo-create-index-right
    summary: |
      On MongoDB, `prisma db migrate`, `prisma db init` and `prisma db update` send `createIndexes` also for an index that already exists, to wait for a build that has not ended. The database user needs the `createIndex` right even when somebody else builds the indexes beforehand.
    detection:
      glob: "**/migrations/**/ops.json"
      matches:
        - '"kind":\s*"createIndex"'
---

## `mongo-create-index-right`

This applies only to MongoDB, and only when the user that applies migrations has a custom role. The built-in roles `readWrite` and `dbOwner` include the right, so with one of those there is nothing to do.

A migration that creates an index used to skip it without a command when the database already had it. It now sends `createIndexes` for that index, which changes nothing when the index is there and otherwise waits for its build. If the user may not create indexes, the command stops with MongoDB's error `not authorized`. Give the role the `createIndex` action on the database, for example:

```js
db.getSiblingDB('<database of the role>').grantPrivilegesToRole('<role>', [
  { resource: { db: '<your database>', collection: '' }, actions: ['createIndex'] },
]);
```

Ask the user before you change a role on a database people use.
