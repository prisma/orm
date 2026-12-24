---
changes:
  - id: relation-references-must-be-a-key
    summary: |
      `prisma contract emit` refuses a SQL relation whose foreign key references fields that are not exactly the primary key or a unique key of the other model: `PSL_NON_UNIQUE_REFERENCES` in a `.prisma` contract, `CONTRACT.FOREIGN_KEY_INVALID` in a TypeScript one. Earlier releases emitted the contract, and `db init` or the migration then failed on PostgreSQL, MySQL and SQLite. MariaDB accepts such a foreign key when the fields have an ordinary index; its contracts are refused too. Make those fields unique, or reference a key. MongoDB contracts are not affected. The detection matches every contract source that declares a foreign key; only those that reference a field that is not a key need a change.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,tsx}"
      matches:
        - '@relation\s*\([^)]*\breferences\s*:'
        - '(?<![\w$])rel\s*\.\s*belongsTo\s*\('
        - '(?<![\w$])constraints\s*\.\s*foreignKey\s*\('
---

# A foreign key must reference a primary key or a unique key

Run `prisma contract emit`. If it succeeds, there is nothing to change. Otherwise it names each relation to fix:

```text
PSL_NON_UNIQUE_REFERENCES: Relation field "Parcel.warehouse" references "Warehouse.code", which is neither the primary key nor unique, so no foreign key can reference it. Add @unique to "Warehouse.code", or reference the primary key or a unique key of "Warehouse".
```

The referenced fields must be exactly the fields of the other model's primary key, of one of its unique constraints, or of a unique index without a `where`. A key over more of its fields, or over only some of them, does not count.

For each relation, apply the first of these that fits, then emit again:

- **The database already has a unique constraint or a unique index over those fields.** Declare it on the other model: `@unique` or `@@unique([...])` for a constraint, `@@index([...], unique: true, map: "<index name>")` for an index.
- **Each value belongs to one row of the other model.** Make the fields unique, then plan and apply a migration. It fails if the table already holds two rows with the same values; remove the duplicates first.

  ```prisma
  // Before
  model Warehouse {
    id   Int    @id
    code String
  }

  // After
  model Warehouse {
    id   Int    @id
    code String @unique
  }
  ```

  In TypeScript, use `.unique()` on the field, or `constraints.unique([...])` in `.attributes()` for several fields.
- **Several rows of the other model share a value.** The fields cannot identify one row, so reference the other model's primary key instead, with a field that stores it.

In TypeScript, a relation whose foreign key has `constraint: false`, or that declares no foreign key, is not checked.
