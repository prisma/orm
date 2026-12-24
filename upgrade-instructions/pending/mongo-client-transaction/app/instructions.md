---
changes:
  - id: mongo-client-has-transaction
    summary: |
      The type `MongoClient` from `@prisma/orm-mongo/runtime` has a new required method, `transaction(fn)`. An object of your own with this type, such as a test double of `db`, adds it. Code that only uses `db` needs no change. The class `MongoClient` of the `mongodb` package is not meant.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '\bMongoClient\b[^;]*?\bfrom\s*[\x27\x22]@prisma/orm-mongo/runtime[\x27\x22]'
---

## `mongo-client-has-transaction`

This applies to an object or a class of yours typed as `MongoClient<Contract>` from `@prisma/orm-mongo/runtime`, such as a test double of `db` or a wrapper around it. The class `MongoClient` from `mongodb` or `@prisma/orm-mongo/bson` is another one and does not change.

A test double for code that opens no transaction can reject:

```ts
transaction: () => Promise.reject(new Error('This test client has no transactions')),
```

A wrapper passes the call on:

```ts
transaction: (fn) => db.transaction(fn),
```

`fn` receives a `MongoTransactionContext<Contract>`, from the same entry. When the wrapper does something for each query, do the same for the members of the context before you pass it to `fn`.
