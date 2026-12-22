---
changes:
  - id: create-needs-variant
    summary: |
      In the SQL ORM client, creating a row of a polymorphic model (one with `@@discriminator`) needs `variant(value)`. `create()`, `createAll()`, `createAndCount()` and `upsert()` on the base model, and a nested `create()` on a relation whose target is the base model, no longer compile without it, and throw the new code `ORM.VARIANT_REQUIRED` at run time, also when the discriminator has a default.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\.(?:create|createAll|createAndCount|upsert)\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"](?:create|createAll|createAndCount|upsert)[''"]\]'
  - id: variant-create-needs-required-fields
    summary: |
      In the SQL ORM client, a create through `variant(value)` needs every field the variant declares required, unless the field has a default or a generator. A row without it, or with `null`, no longer compiles, and throws the new code `ORM.FIELD_REQUIRED` at run time; on a variant that shares its base model's table it used to be stored with null.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '\.variant\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\.(?:create|createAll|createAndCount|upsert)\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
        - '\[[''"](?:create|createAll|createAndCount|upsert)[''"]\]'
  - id: create-needs-foreign-key-or-callback
    summary: |
      In the SQL ORM client, `create()` with a row that leaves out a required field a relation uses as its key no longer compiles unless the row has a relation callback. Such a field is a foreign key, as `authorId`, or a field that another model's relation points to, as an `id` without a default. It used to compile, and the database refused the row. This applies to every model, polymorphic or not.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.create\s*(?:<[^>]*>)?\s*(?:\?\.)?\('
  - id: error-meta-variant-is-the-discriminator-value
    summary: |
      In the errors of the SQL and MongoDB ORM clients, `meta.variant` is always the variant's discriminator value, such as `bug`. In `ORM.OPERATION_UNSUPPORTED` with `reason` `mti-variant` or `variant-already-selected` it was the name of the variant's model, which is now in `meta.variantModel`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '[''"](?:mti-variant|variant-already-selected)[''"]'
        - '\bmeta\s*(?:\?\.|\.)\s*variant\b'
        - '\bmeta\s*(?:\?\.)?\s*\[\s*[''"]variant[''"]\s*\]'
        - '\{[^{}]{0,200}\bvariant\b[^{}]{0,200}\}\s*(?::[^=;]{0,200})?=\s*[^;=]{0,200}\bmeta\b'
        - '\bmeta\s*:\s*\{[^{}]{0,200}\bvariant\b[^{}]{0,200}\}'
---

## `create-needs-variant`

This applies only when the contract has a polymorphic model: a model with `@@discriminator` in the schema, or with `discriminator` and `variants` in `contract.json`. In every file matched by `detection`, find the creates and upserts on such a model, and the nested creates on a relation to it, that do not call `variant(...)` first. The compiler reports each one, except in plain JavaScript and where the data is cast or typed `any`; there, the call throws.

Call `variant(...)` with the discriminator value the row had, and take the discriminator out of the data:

```ts
// Before
await db.orm.public.Task.create({ title: 'Crash', type: 'bug', severity: 'high' } as never);
await db.orm.public.Project.create({
  name: 'Launch',
  tasks: (tasks) => tasks.create({ title: 'Crash', type: 'bug' } as never),
});

// After
await db.orm.public.Task.variant('bug').create({ title: 'Crash', severity: 'high' });
await db.orm.public.Project.create({
  name: 'Launch',
  tasks: (tasks) => tasks.variant('bug').create({ title: 'Crash', severity: 'high' }),
});
```

- Where the data left the discriminator out, the row got the discriminator's default. Use that value.
- Where the value is only known at run time, choose the variant with a condition, one create for each variant, because each variant has its own fields.
- Where the call is an `upsert()`, call `variant(...)` before it too, and take the discriminator out of its `create` data.
- Where `createAll` or `createAndCount` was given rows of several variants, make one call for each variant. Run them in `db.transaction(...)` if they must succeed together. `createAndCount()` is not available on a variant with its own table; use `createAll()` and count the rows it returns.
- On MySQL and MariaDB, the ORM client cannot create or upsert a row of a variant with its own `@@map`: the call throws `ORM.CAPABILITY_MISSING`, because Prisma does not get inserted rows back from an `INSERT` on these databases. Creating the base row and then the variant row with two ORM calls no longer works either. To create a new row, insert both rows with the SQL query builder in one `db.transaction(...)`: the base row with its discriminator value, then the variant row with the same key. When the database generates an auto-increment key, read it between the two inserts with `SELECT LAST_INSERT_ID()` through `tx.raw`. Do not add `db.returning` to the contract's required capabilities, although the error suggests it: Prisma does not provide it on these databases. The two inserts do not replace an `upsert()`, because they fail when the row exists: look for the row first, and update it when it is there.

## `variant-create-needs-required-fields`

In every file matched by `detection`, find the creates and upserts after `variant(...)`, including nested ones and those on a narrowed collection that another file defines, such as an exported `bugs`. Where the compiler reports a missing field, give it a value. The compiler reports nothing in plain JavaScript, or where the data is cast or typed `any`, so there compare the row with the variant's required fields in the schema. If rows of the variant may have no value, make the field optional in the schema (`severity String?`), emit the contract again and migrate the database.

Rows that an earlier release stored with null in such a field are not repaired. They exist only for a variant without its own `@@map`. On PostgreSQL, `required-variant-field-check` in this upgrade finds them and stops the migration until they have a value. It adds no check on SQLite, MySQL and MariaDB, or on a PostgreSQL table whose control policy is not `managed`, set by `@@control(...)` or by the project's default. Look for the rows there yourself, once for each required field of each such variant, with the names of the base table, the discriminator column and the field's column in the database, and the variant's discriminator value:

```sql
select * from tasks where type = 'bug' and severity is null;
```

Show the user the rows, and ask which value each one gets. Until then, they are read with null in a field whose type says it is never null.

## `create-needs-foreign-key-or-callback`

Where the compiler reports a missing key field, such as `authorId` or an `id` without a default, or a missing relation field, in a `create()` of the SQL ORM client, give the field, or for a foreign key a callback that supplies it:

```ts
// Before: compiled, and the database refused the row
await db.orm.public.Post.create({ title: 'Hello' });

// After
await db.orm.public.Post.create({ title: 'Hello', authorId: 1 });
await db.orm.public.Post.create({ title: 'Hello', author: (author) => author.connect({ id: 1 }) });
```

A relation field given as `undefined`, such as `author: maybeCallback`, does not count as a callback. Where the callback is optional, write one `create()` with it and one with the key.

## `error-meta-variant-is-the-discriminator-value`

Where code reads `meta.variant` of an `ORM.OPERATION_UNSUPPORTED` error whose `meta.reason` is `mti-variant` or `variant-already-selected`, and compares or prints it as a model name, read `meta.variantModel` instead. Other codes, such as `ORM.VARIANT_KEY_CONFLICT`, already gave the discriminator value and need no change.
