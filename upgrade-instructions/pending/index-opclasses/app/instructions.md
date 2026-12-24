---
changes:
  - id: prisma7-operator-classes
    summary: |
      On PostgreSQL, `prisma7Schema(...)` reads the operator class of an index (`ops:`). Earlier 8.0 releases refused it and advised removing it. If you removed `ops:` or a whole `@@index` line for that reason, put it back.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bprisma7Schema\s*\('
---

## `prisma7-operator-classes`

This applies only if you removed `ops:` from an index, or a whole `@@index` line, because an 8.0 release refused it. The schema then describes no index, or one with the default operator class, and no command reports the difference.

1. **Ask the database about each class you removed.** Do not judge by the index itself, because Prisma 7 may have created it again without the class. Put the class's name in PostgreSQL, such as `gin_trgm_ops`, in place of `jsonb_path_ops`:

   ```sql
   SELECT am.amname, o.opcintype::regtype, o.opcname, o.opcdefault
   FROM pg_opclass o JOIN pg_am am ON am.oid = o.opcmethod
   WHERE (o.opcmethod, o.opcintype) IN (SELECT opcmethod, opcintype FROM pg_opclass WHERE opcname = 'jsonb_path_ops');
   ```

   Read the rows for the index's type (`amname`; `btree` when it has none):
   - **Your class has `opcdefault` true:** the index is the same without it. Leave it out; nothing else is needed for it. On a `citext` column, `text_ops` is not the default although the query says so: keep it, and treat the type as one with a default class.
   - **Another class has it:** the type has a default class.
   - **None has it,** as for `gin_trgm_ops`: the type has no default class.
2. **Put the `ops:` or the line back** in the Prisma 7 schema, as your version control has it, but without a class that step 1 says to leave out. If the class was written with its schema or with parameters, `contract emit` still refuses it, and its message gives the edit.
3. **If Prisma 7 still migrates the database,** it may have dropped the index since, or created it again without the class. If Prisma 8 has taken over the migrations, skip this step: the migration you write below repairs the index. Otherwise look at each index with `SELECT schemaname, indexdef FROM pg_indexes WHERE indexname = '<name>'`, and do these in order:
   1. **A B-tree or hash index that is there with its class:** take only the `ops:` out of the schema again, because with it Prisma 7 plans to create the index again every time. Keep the line, or Prisma 7's next migration drops the index.
   2. **An index that is missing, or is there without its class:** run a Prisma 7 migration now that the schema is right again. It creates the index with its class. If it is a B-tree or hash index, then take its `ops:` out as well.
   3. **When Prisma 7 no longer migrates,** put back each `ops:` you took out, before you write Prisma 8's first migration, and repeat steps 4 and 5.
4. **Run `prisma contract emit`.** Every tool that reads the emitted contract must be on the new release, because an earlier one refuses it.
5. **Without migrations of Prisma 8,** run `prisma db sign`, and `prisma db sign --db <url> --no-advance-ref` for each other database. You are done.

With migrations of Prisma 8, do not run `prisma db sign`: it would move the `db` ref to a contract that no migration reaches. Continue with the case that fits. Each ends with `prisma db migrate` on every database, and none rebuilds an index that already has the class.

**One migration covers all your indexes.** If they fall into more than one case, `migration plan` fails, so write a single `prisma migration new --name operator-classes`. For each index where you put back only `ops:`, correct `createIndex` in the old migration if the type has no default class, or put one `rawSql` step into the new migration if it has one. For each line you put back, whatever its class, put one `this.createIndex(...)` with `opclasses` into the new migration. Then run each `migration.ts` you edited with `node`, which writes its steps to `ops.json`.

### You put back a whole `@@index` line

Run `prisma migration plan --name operator-classes`. A database that still has the index keeps it.

### You put back only `ops:`, and the type has a default class

`migration plan` fails with `MIGRATION.PLANNING_FAILED`, so write the migration. Run `prisma migration new --name operator-classes`, with `--from <folder of your latest migration>` if the `db` ref is not at that migration. Add `rawSql` to the import from `@prisma/orm-postgres/migration`, and replace the index in one step:

```typescript
override get operations() {
  return [
    rawSql({
      id: 'index.Doc_tags_idx.operator-class',
      label: 'Create index "Doc_tags_idx" with jsonb_path_ops',
      operationClass: 'widening',
      target: { id: 'postgres' },
      precheck: [],
      execute: [
        { description: 'drop the index', sql: 'DROP INDEX IF EXISTS "public"."Doc_tags_idx"' },
        {
          description: 'create it with the operator class',
          sql: 'CREATE INDEX "Doc_tags_idx" ON "public"."Doc" USING gin ("tags" jsonb_path_ops)',
        },
      ],
      postcheck: [
        {
          description: 'the index has the operator class',
          sql: `SELECT EXISTS (
            SELECT 1 FROM pg_index i JOIN pg_opclass o ON o.oid = i.indclass[0]
            WHERE i.indexrelid = to_regclass('"public"."Doc_tags_idx"') AND o.opcname = 'jsonb_path_ops'
          ) AS "result"`,
        },
      ],
    }),
  ];
}
```

`indclass` counts the index's columns from 0. Check every column whose class you put back, because the step is skipped where the postcheck holds. Run the file with `node`. A database that was built from your migrations has the default class: there the step builds the index again, and blocks writes to the table meanwhile.

### You put back only `ops:`, and the type has no default class

The migration that creates the index, usually the baseline, fails on every new database, because PostgreSQL cannot create the index without the class. So no database was built from it, and you can correct it: give its `createIndex` the class, and run the file with `node`.

```typescript
this.createIndex({
  schema: 'public',
  table: 'Post',
  index: 'Post_title_idx',
  columns: ['title'],
  opclasses: { title: 'gin_trgm_ops' }, // add this line
  extras: { type: 'gin' },
}),
```

Then run `prisma migration new --name operator-classes`, with `--from` as above, and run its `migration.ts` with `node`, without adding operations.
