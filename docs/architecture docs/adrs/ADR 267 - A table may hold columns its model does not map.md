# ADR 267 — A table may hold columns its model does not map

## Decision

A model maps to a table, and the table may hold columns the model does not map. A table may have no model at all. Such storage is part of the contract's storage plane like any other: migrations create and manage it, `db verify` expects it, the storage hash covers it. The ORM reads, writes and types only the columns a model's fields map.

A contract source written for Prisma 7 is the source that produces such storage. Prisma 7 marks a field `@ignore` to keep it out of the client while its column stays in the table, and marks a model `@@ignore` to do the same for a whole table:

```prisma
model User {
  id         Int     @id
  email      String  @unique
  legacy_key String? @ignore
}

model AuditRow {
  id         Int      @id
  recordedAt DateTime @map("recorded_at")

  @@map("audit_rows")
  @@ignore
}
```

A contract has a storage plane and a domain plane (ADR 221). The storage plane lists tables, columns, keys and constraints. The domain plane lists models, fields and relations, and each field names the column that holds it. The source above lowers to:

| Storage plane | Domain plane |
|---|---|
| table `User`: `id`, `email`, `legacy_key` | model `User`: fields `id`, `email` |
| table `audit_rows`: `id`, `recorded_at` | no model |

Each consumer reads one plane. Migrations, `db verify` and the storage hash read storage, so they create, verify and fingerprint `legacy_key` and `audit_rows`. The ORM and the emitted types start from the domain and reach storage only through a field's column, so to them neither exists:

```ts
const users = await db.public.User.all();                     // [{ id: 1, email: '...' }]
type UserKeys = keyof (typeof users)[number];                  // 'id' | 'email'

await db.public.User.create({ email: 'a@b', legacy_key: 'x' } as never);
// throws ORM.FIELD_UNKNOWN: Model "User" has no field "legacy_key"

db.public.AuditRow;                                            // not a property, in code or in types
```

The storage shape gains nothing. A column with no field, or a table with no model, is such storage by that fact alone, and `contract.json` already represents it. Two terms are used below: an *extra column* is a column of a modelled table that no field maps, and a *table with no model* is what it says.

Prisma 8's own contract sources, PSL and the TypeScript DSL, have no form that declares an extra column or a table with no model. Whether they should, and what it looks like, is a separate decision; the candidates are listed under alternatives. This decision covers the contract, the lowering, the Prisma 7 reader and the ORM.

## Why

Every database holds objects the application must not touch: a column kept for an audit process, a column in the middle of a rename, a table another process writes inside the schema Prisma migrates, and the record of applied migrations that Prisma 7 keeps in `_prisma_migrations`. A Prisma 7 source marks these `@ignore` and `@@ignore`, and that source is read into a Prisma 8 contract (ADR 252), so the contract has to carry them with the same meaning: in the table, migrated with it, invisible to the application. Prisma 7 itself migrates an ignored field's column, so a Prisma 8 contract that left it out would plan its drop.

The separation of the storage plane from the domain plane exists for this. Storage is what the migration system receives, and it must be complete and unambiguous on its own. Domain is what the application sees. A column the application must not see is a storage fact with no domain counterpart, and the contract says exactly that: it describes the table, not a field the model is told to hide.

## How a contract is assembled

Every source lowers to one data structure, `ContractDefinition`, and one function, `buildSqlContractFromDefinition`, turns it into a contract. ADR 181 makes the definition the shared lowering target so that parity between sources is structural: two sources that produce the same definition produce the same contract. That holds only if every input passes through the definition and the same lowering, so storage without a field goes into the definition as authored nodes, beside the definition's existing storage members, and is lowered by the same code that lowers a field's column.

The definition gains two node kinds:

- **A column node** is a `FieldNode` without the field's identity: the column name, its type descriptor, nullability, multiplicity, and an authored default. It is addressed to a table in a namespace. An `@ignore` field becomes one.
- **A table node** is the table half of a `ModelNode`: namespace, table name, column nodes, primary key, uniques, indexes, checks, foreign keys and control policy. An `@@ignore` model becomes one. A foreign key, whether on a model or a table node, may target a table by name as well as a model, because an extra column or a kept field's column may reference a table with no model.

The lowering merges a table's declared columns with the columns its model's fields imply before any column is lowered, and lowers a table node through the same steps as a model's table. So one pass produces every column's data type, encoded default, derived checks and value set, and every table's index and check names and backing indexes, whichever node kind the input came from. A column present as both a field and a column node is refused. A table node may name a table a model maps only to add columns to it; one that also states a primary key, uniques, indexes, checks, foreign keys or a control policy for that table is refused, so one declaration owns each table's table-level properties. A single-table variant does not own its table, so a column node is addressed to the base, and a collision between a column node and a variant's field names the variant. Table names are unique per namespace, and a table node carries its namespace as a `ModelNode` does.

Because the lowering is the same, one equation holds: lowering a model with a field equals lowering the model without the field plus the same column as a column node. The storage plane is equal, not only its hash. This is what makes exposure free to change: adding or removing `@ignore` moves one column between a field and a column node, plans no migration and leaves the contract signature valid. The equation is tested as a matrix that compares the storage plane with deep equality for every column kind the lowering treats specially: a scalar, a list, an enum, a named storage type, a value object, a literal and a function default, a column inside a foreign key with a backing index, a column inside an authored index, a column on an inheritance base table and on a multi-table variant's table, and a column on a table that is not `managed`.

`contract print` lowers the contract's models and prints as storage whatever the contract's storage plane holds beyond what they imply. `contract infer` does the same from a database: tables it can model become models, and the rest stays storage.

## The Prisma 7 reader

The reader lowers an `@ignore` field to a column node on the model's table with the field's type, nullability and default, and an `@@ignore` model to a table node with its columns, keys, indexes and foreign keys. A relation field pointing at an ignored model is still left out of the domain, but the foreign key under it is kept, targeting the table by name, because Prisma 7 created that constraint. An index or unique over an ignored field is valid storage and is kept. A primary key over an ignored field is refused, because the model would then have no identity among its fields and could not be updated, deleted or related.

A column whose Prisma 7 type has no Prisma 8 codec cannot become a column node, since every storage column carries a codec. That is now only a `@db.*` native type with no codec. The reader refuses it, whether or not it is ignored, because a contract that left it out would describe a different table and a later migration could drop the column. `@ignore` and `@@ignore` are therefore no longer a way around a missing codec, and the reader's messages stop offering them. An `Unsupported("...")` field is read as a raw column, which has a codec, and becomes a column node with no field, as an `@ignore` field does (ADR 273).

`_prisma_migrations` is Prisma 7's record of applied migrations, and it is not declared in the contract. It is the earlier tool's bookkeeping, not the application's schema, as Prisma 8's own `prisma_contract` schema is not: Prisma 7's `db pull` never introspects it either. The introspection of the PostgreSQL, SQLite, MySQL and MariaDB adapters leaves it out of the application's tables unless a contract declares a table of that name, so `db verify`, strict included, and `contract infer` never see it. Declaring it would put a table with no model into every Prisma 7 contract, change every such project's storage hash, and make `contract print` refuse every Prisma 7 contract at cutover. Which declaration counts on each target, with an example, is in [ADR 252](ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md).

A contract read before this decision carries a storage hash computed without the ignored objects, so the hash changes when a project upgrades. Every existing database already holds those objects. While the earlier version still owns migrations, emitting the contract and signing each database is enough. After Prisma 8 has taken over migrations, the project plans one migration first, which records the creates so that a database rebuilt from `migrations/` gets the objects. Then it brings each existing database to the new hash, by signing it or by applying the migration to it with `db migrate`; the runner skips each create because the object already exists. Which of those runs move the `db` ref is decided by [ADR 327](ADR%20327%20-%20db%20migrate%20advances%20the%20db%20ref%20when%20the%20connection%20comes%20from%20the%20config.md): the ref records where the development database is, so that `migration plan` starts from it. Signing before planning leaves the `db` ref on a hash the migration graph does not contain, and the next plan fails until it is told the previous hash.

## Keeping the ORM to the domain

A model's columns are the columns of its own fields and of the fields it inherits, on each table it reads. Models inherit: a single-table variant shares its base's table and adds fields to it, and a multi-table variant has a table of its own holding its fields and the key it inherits. So the set a query reads from a table is worked out per model: the model's fields on that table, its variants' fields on that table, and, on a multi-table variant's table, the inherited key. The default projection, `RETURNING` lists and `include` joins use that set and nothing else.

Every name a caller supplies as a field resolves through one resolver that throws `ORM.FIELD_UNKNOWN` for a name that is not a field of the model. Nothing falls back to treating the name as a column, and row mapping never passes through a column that maps to no field. That covers `create`, `update` and `upsert` data, `where` and `orderBy` in both shorthand and callback form, `select`, `distinct`, `groupBy`, `cursor`, aggregates, `conflictOn`, nested `select` under `include`, and relation filters. The types already reject such names; the runtime check is what stops a request body passed straight to `create`, or any untyped caller, from reaching an extra column by its column name. The relation lowering refuses a join column that is not a field for the same reason.

Three validators let the ORM rest on the contract, so a contract loaded from JSON meets the same rules as one built from a source. Every field has a storage entry, so a field is never assumed to be a column of the same name. An execution default, a value the ORM fills in on create or update, targets a column some field maps, because execution defaults are declared on fields. And a relation joins on fields: its local join names, and its target join names except on the junction side of a many-to-many relation, are fields of their models. A required extra column with no database default on a table some model maps makes every ORM insert fail, so the lowering warns about it; it is not refused, because Prisma 7 allows it.

The ORM may touch an extra column inside a query it builds, for example the row-number subquery behind `distinct` reads every column of the table, but it never returns one in a row, assigns one in a write, or accepts one's name from a caller.

## Types

The ORM's model, row and input types are built from fields, in the emitted `contract.d.ts` and in the no-emit `SqlContractResult` alike, so extra columns and tables with no model never reach them. The storage types keep them: the SQL query builder addresses storage, and a migration author or raw-SQL caller needs the names. A model with no fields types its rows as `{}`, because `Record<string, never>` has all of `string` as its `keyof` and would let code read any property; its create and update inputs keep a type that rejects every key, which `{}` does not.

## Verify and control policy

Strict verify asks whether the contract declares each database object, and declaration is a storage fact, so extra columns and tables with no model are declared and never unclaimed.

Who manages the storage is a separate question from whether the application sees it. An extra column takes its table's control policy, as every column does under ADR 224, and a table with no model carries its own, defaulting to `managed`: a Prisma 7 `@ignore` column is migrated and must survive a rebuild from `migrations/`. ADR 224's rejection of per-column policy stands; nothing here needs a `managed` table with an `external` column.

## Junction tables

A junction table that a many-to-many relation goes through is a model. The lowering requires it to be a declared model, the relation's `through` resolves by model, and the ORM joins through its fields; the Prisma 7 reader synthesises that model with its two key fields. ADR 174 left open whether a junction appears as a model, leaning towards not. It does when a relation goes through it. A junction no relation goes through, such as the one Prisma 7 created for a many-to-many relation with an ignored side, is a table with no model, declared as a table node. Whether a junction model is an aggregate root follows ADR 174's root rules, unchanged.

## MongoDB

A MongoDB collection has no columns, but its contract lists the documents it holds, under `documentShapes` ([ADR 360](ADR%20360%20-%20A%20MongoDB%20contract%20lists%20the%20documents%20each%20collection%20holds.md)). A stored field that no field of a model maps is one more field in that list. `ContractDefinition` carries it as an `UnmappedFieldNode` on its root model or variant: the stored name, type, nullability and list setting. The Prisma 6 reader makes one from each `@ignore` field. The equation above holds here as well: adding or removing `@ignore` on a field leaves the storage plane and its hash as they are.

- **A type Prisma 8 cannot read is recorded as any value** (`mongo/bson@1`). The SQL reader refuses such a column, because a migration has to create it. No migration creates a MongoDB field, and refusing the schema would refuse one that was accepted before. Removing `@ignore` from such a field is still refused, as for any field of that type. The types are `DateTime @db.Timestamp`, `Unsupported("...")`, and a type or native type that Prisma 6 itself does not accept.
- **An ignored field keeps its recorded type in every release of Prisma 8,** also when a later release gets a codec for it. Otherwise the storage hash of an unchanged schema would move, which [ADR 360](ADR%20360%20-%20A%20MongoDB%20contract%20lists%20the%20documents%20each%20collection%20holds.md) forbids. So whoever adds a codec for one of those types keeps `mongo/bson@1` for ignored fields; removing `@ignore` then changes the hash, which is a change the user makes. A test in `contract-prisma6` lists each Prisma 6 type with what is recorded for it.
- **A mapped field wins over an unmapped one with the same stored name** on the same model. On SQL a column in both forms is refused. Prisma 6 itself refuses a schema with two fields of one stored name, so no working project has both. But 8.0.1 reads such a schema, because it passes over the ignored field, and the document holds one value under that name, which the mapped field describes.
- **A variant agrees with its base.** Every document of a variant holds what its base's documents hold. So an unmapped field of a variant may repeat a field of the base, mapped or not, and the `_id` that every document has, when it says the same; it is then left out. One with another type, nullability or list setting is refused, as for a mapped field. A variant can't map a name that its base keeps unmapped. Only a source that writes `UnmappedFieldNode`s for variants can meet these rules.
- **A default and `@updatedAt` are not read,** because they say what the Prisma 6 client writes and nothing about what is stored. An ignored relation field stores nothing.
- **The model lists the names.** `storage.unmappedFields` of the model, in the domain plane, holds the stored names of these fields, sorted; a variant's leaves out its base's, and it is absent when there are none. An embedded model cannot have it yet. The type of the field is only in `documentShapes`. The list is in no hash, and `contract.d.ts` leaves it out, because no type reads it.
- **Why MongoDB needs the list and SQL does not.** On SQL a model names a table, and that settles which columns its rows have. On MongoDB several models can share a collection, and an entry of `documentShapes` names no model. For example, a collection has the entries `{ title, views }` and `{ title }`, and the models `Post` and `Note` both map only `title`. Nothing there says which of them has documents with `views`. The list says it. It is not the flag rejected under "Alternatives considered": it adds no field to the model and does not say that the application must not see one.
- **Who shares a collection.** Prisma 6 refuses two models with one `@@map`, so a working Prisma 6 project never has unmapped fields in a shared collection. But a contract source of someone's own can have both, and so can a schema that our Prisma 6 reader accepts and Prisma 6 does not. And models of a Prisma 8 schema can share a collection. They have no unmapped fields, but without the list the planner couldn't know that, and would have to refuse changes to them.
- **No plan touches the field.** The migration planner neither removes, renames nor converts a field that the destination lists, also when the origin is a contract of 8.0.1, which lists none. A change to another model of the same collection that would reach the field is refused, as it is when that model maps the field. The planner asks the destination what is still held, never the origin alone: a saved contract is found by its storage hash, so it is not written again when only `@ignore` changes.
- **A model with `@@ignore` stays out of the contract.** A field has to be recorded because it shares its documents, and later their closed validator, with a model. A collection of its own shares nothing. `migration plan` compares two contracts, so it leaves the collection alone when neither has the model. `db update` compares the contract with the database, so it proposes to drop the collection, as it does for every collection the contract does not list and no extension owns, when the policy that governs it is `managed`. That is the contract's default policy, or the policy the last contract gave the collection when that was not `managed`. Adding `@@ignore` to a model that the last contract had takes its collection out of the contract, so `migration plan` proposes to drop it too when its control policy is `managed`, as for a model that is deleted.

## Consequences

- Adding or removing `@ignore` or `@@ignore` in a Prisma 7 source changes no storage, no hash and no migration history.
- A contract read from a Prisma 7 source keeps every ignored object, and PostgreSQL, SQLite, MySQL and MariaDB leave Prisma 7's `_prisma_migrations` alone, so strict verify passes on the database Prisma 7 built. A schema with a column whose type has no codec, ignored or not, does not load.
- A column name passed where a field name belongs is an error at runtime as well as in the types.
- `ContractDefinition` carries column nodes and table nodes beside models, and one lowering produces every column and table.
- A junction table a relation goes through is a model, which closes the question ADR 174 left open.
- A column whose type has no codec is not covered. ADR 273 covers `Unsupported("...")` columns with a raw data type; a `@db.*` type with no codec is still refused.
- Prisma 8 PSL and the TypeScript DSL cannot yet declare an extra column or a table with no model. That is its own decision.
- The decision holds for the fields of a MongoDB collection too, since a contract lists the documents each collection holds ([ADR 360](ADR%20360%20-%20A%20MongoDB%20contract%20lists%20the%20documents%20each%20collection%20holds.md)). See "MongoDB" above.

## Alternatives considered

- **A field the model is told to hide.** A flag on a field node, or `@ignore` as a Prisma 8 attribute, describes storage as domain with a negation. It needs a model to carry it, so a table with no model becomes a model with invented field names, and the vocabulary names the thing by what the ORM refuses to do. Storage declared in storage terms needs neither.
- **A flag on storage tables and columns.** The storage plane would record a decision the ORM makes, the two planes could disagree, and the storage hash would change when exposure changed, so every `@ignore` edit would plan a migration.
- **Control policy instead of exposure.** Marking the objects `tolerated` or `external` satisfies verify, but those policies mean migrations do not manage the object, and an ignored column is managed. The two answer different questions.
- **Leaving the objects out of the contract and verifying leniently.** The planner then treats them as foreign, dropping or re-creating them as the schema edits around them, and strict verify can never pass.
- **Declared storage in the contract's own storage input shapes.** Those shapes are the output of lowering: data types, encoded defaults, derived checks and hashed constraint names. Each source would have to compute them, parity would be fixture-tested again, and the equation above would fail for any column with a derived check or an encoded default. Column and table nodes go through the lowering instead.
- **Storage entering the lowering without passing through the definition.** The Prisma 7 reader would lower the models it maps and hand ignored storage to a later step directly. That is a second lowering path, and ADR 181's parity argument covers only what passes through the definition.
- **The Prisma 7 reader appending tables after the contract is built.** It would be a second assembler: it would re-hash, re-validate and resolve its own foreign keys, and a foreign key between an ignored table and a modelled one would need both to agree.
- **A type-level guarantee only, keeping column-name fallbacks in the ORM.** `create(req.body)` and any JavaScript caller would write and read extra columns, which is the data the concept exists to protect.
- **Exposure per table in the ORM.** A multi-table variant's table has no field describing its key, so its `RETURNING` list is empty and `create` fails, and two models over one table would see each other's columns.
- **Hiding extra storage from the SQL query builder's types.** The query builder addresses storage; hiding storage from it would split one storage description in two and remove the way to read an extra column on purpose.
- **Prisma 8 authoring forms, deferred.** Two candidates exist. One declares the storage with its type: an `sql { }` block inside a PSL model and a `table` block beside models, twinned with `columns` in the TypeScript `.sql({ ... })` stage and a `table(...)` declaration. The other names columns without a type, `@@ignore(["legacy_key"])` on a model, which cannot create the column on a rebuild and so describes a column the contract tolerates rather than one it manages; it is closer to the answer for a column without a codec than to this decision. Neither is decided.
