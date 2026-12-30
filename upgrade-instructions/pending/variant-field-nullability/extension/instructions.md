---
changes:
  - id: variant-field-declared-nullability
    summary: |
      In the callbacks of the SQL ORM client, a required field of a variant that shares its base model's table is no longer typed as nullable. `b.severity` on `db.orm.public.Bug`, or after `.variant('bug')`, has the nullability the schema declares (`severity String`), where it had that of its column, which is nullable because other variants leave it empty. Code that treats such a field as nullable stops compiling.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '@@base\s*\('
        - '\bCodecField\s*<'
        - '\bnullable:\s*(?:true|boolean)\b'
        - '\.\s*(?:disconnect|deleteFirst)\s*\('
        - '\.\s*(?:updateAll|updateFirst|updateAndCount)\s*\('
---

## `variant-field-declared-nullability`

This applies only to a schema with a variant that shares its base model's table: a model with `@@base(...)` and no `@@map(...)`, with a required field of its own, such as `severity String` on `Bug`. Type-check the project. The codec ids below are PostgreSQL's; on another database, use the ids in your generated `contract.d.ts`, and import from that database's package. The queries Prisma sends do not change. These uses of such a field stop compiling:

- **A helper whose parameter is a nullable field**, such as `(field: CodecField<Contract, 'pg/text@1', true>) => ...` or one with `boolean` as the third type argument, given `b.severity`. The same holds for a parameter typed `Expression<{ codecId: 'pg/text@1'; nullable: true }>`, and for a helper that takes a nullable condition, given `b.severity.eq('high')`. Write the nullability as `false`; for `CodecField` you can also leave the argument out. When the helper is also used with nullable fields, give it a type parameter: `<N extends boolean>(field: CodecField<Contract, 'pg/text@1', N>) => ...`. An `Expression` parameter can have `nullable: boolean`, which accepts both.
- **A variable that holds a condition on the field and is then given one on a nullable field**, such as `let condition = b.severity.eq('high'); condition = b.assigneeId.eq(1);`. Declare the variable with a type that accepts both: `let condition: Expression<{ codecId: 'pg/bool@1'; nullable: boolean }>`, with `Expression` imported as a type from `@prisma/orm-family-sql/builder/types`.
- **An update that sets the field to an expression typed as nullable**, such as `updateAll((b) => ({ severity: b.steps.fullTextHeadline(query) }))` where `steps` is optional. When the expression was null for a `Bug`, the database refused or stored the null, as the next section describes. Give the expression a value for that case, or make the field optional in the schema. An update that already gives one, such as ``fns.raw`coalesce(...)`.returns('pg/text@1')``, still compiles.
- **`disconnect()` or `deleteFirst()` on a relation whose foreign key contains the field**, and `disconnect()` on the other side of that relation. See the next section, because these also change at run time.

### Unlinking a relation whose key is required

`disconnect()` and `deleteFirst()` set the foreign key to null, so they cannot work when a field of the key is required. For example, `Errand` is stored in the table of `Task`, and its relation `depot` uses the fields `city Int` and `depotCode Int?`. Then `disconnect()` and `deleteFirst()` on `Errand.depot`, and `disconnect()` on `Depot.errands`, now fail with `ORM.OPERATION_UNSUPPORTED` before anything is written. This also applies to code that TypeScript does not check. Before:

- When the call found a row to unlink, PostgreSQL refused the write with a check constraint error if the table has the check that Prisma's migrations add to the tables it manages. Without that check it stored the null, and so did SQLite, which never gets one. MySQL and MariaDB never get one either.
- When it found none, it did nothing. It now fails in this case too.

Replace the call with what you meant:

- To link the row to another one, call `connect()` with that row on the relation the row declares, such as `db.Errand.where({ id }).updateFirst({ depot: (d) => d.connect({ city: 5, code: 6 }) })`.
- To remove the row, delete it, such as `db.Errand.where({ id }).deleteFirst()`.
- To delete the row it links to, as `deleteFirst()` on `Errand.depot` did, first connect every errand of that depot to another depot, or delete those errands. Then delete the depot: `db.Depot.where({ city, code }).deleteFirst()`.
- To allow a row with no link, make the field optional in the schema (`city Int?`) and migrate the database.
- Where the call never had a row to unlink, remove it.

Rows that already hold a null in the required field are not changed. To find them, query the variant: `db.Errand.where((e) => e.city.isNull()).all()`.
