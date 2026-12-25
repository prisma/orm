# @internal/sql-contract-prisma7

Reads a Prisma 7 `schema.prisma` as a Prisma 8 contract source for the SQL family. During the side-by-side period Prisma 7 keeps owning the database and its migrations; this package lets `prisma contract emit` and `prisma db sign` read that schema directly, so no second schema file is needed until cutover.

**What this source is for.** It interprets the Prisma 7 schema as the Prisma 8 contract of the database Prisma 7 built from it. So `prisma db sign` accepts that database as it is, with zero findings and without changing it. That is its only purpose. A construct it cannot describe exactly is refused, never approximated. Nothing after the source may change what it describes, including the SQL contract builder. The builder keeps every index this source writes, even a redundant one, because the source names every index, and the builder never merges or drops a named index. The tests in `test/integration/test/prisma7-source/` prove this: they apply the migrations `prisma@7.10.0` generated and require `db verify` to report nothing. See [ADR 252](../../../../docs/architecture%20docs/adrs/ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md).

## Responsibilities

- `prisma7Contract(path, options)` returns a `ContractConfig` (format `psl`, because a Prisma 7 schema is PSL text) whose `source.load` reads the input, parses every `.prisma` file with `@internal/psl-parser`, and runs the Prisma 7 interpreter. The source declares `parserOptions: { grammar: 'prisma-7' }`, so the parser reads a `view` body as model fields. A file input reads that file; a directory input reads every regular `.prisma` file under it, nested directories and symbolic links included, sorted by path, as Prisma 7 reads a schema directory. The default `output` is `contract.json` in the directory that holds the file or the directory, never inside the directory and never named after the file; `options.output` overrides it.
- The interpreter turns the Prisma 7 dialect into a validated SQL contract using the same lowering helpers as `@internal/sql-contract-psl`: models, views, columns, native types, namespaces (`@@schema`), and native enums. Every construct it does not support is a diagnostic with a span; nothing is changed silently.
- `Prisma7TargetBinding` (`src/target-binding.ts`) declares everything a target supplies to the interpreter: the target pack and namespace factory, the datasource providers it reads, the type map, the native enum names, how the datasource `extensions` list is read (the preview feature Prisma 7 requires, the extension entity kind, and, for each extension whose column types an extension pack provides, the pack's id and published import), the index types, which of them accept a column order (`orderedIndexTypes`, optional: a binding that omits it has no index type that accepts `sort`, so only an index without `type` can be sorted), the identifier byte limit, the names the target derives for an unnamed primary key and foreign key (`defaultConstraintNames`), and how literal defaults are read for columns whose codec does not take the written value. The Postgres binding is `prisma7PostgresBinding` in `@internal/target-postgres/prisma7-binding`; its type map is derived from what `prisma@7.10.0` creates for the reference schema in `test/integration/test/fixtures/prisma7-source/reference/`.

## Usage

```ts
import { definePrismaConfig } from 'prisma/config';
import { defineConfig as ormConfig, postgres18, postgresDriver, prisma7Schema } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prisma7Schema('prisma/schema.prisma', { requiredCapabilities: [...postgres18, ...postgresDriver] }),
    db: { connection: process.env['DATABASE_URL']! },
  }),
});
```

The package itself is target-neutral: everything specific to a database comes from the target binding, which the Postgres facade passes in. The provider, `prisma7Contract`, also takes the capabilities the contract requires, as `requiredCapabilities`, which `prisma7Schema` passes on. The option is required, since a Prisma 7 schema has no `capabilities` block: a call without it is a type error, and is refused with `CONTRACT.ARGUMENT_INVALID`.

## Rule table, in short

| Prisma 7 | Contract |
|---|---|
| `model` | Model named verbatim; table is `@@map` or the name; column is `@map` or the field name. |
| `view` | A model read from a database view, as `@@view` declares one in a Prisma 8 schema (see [Views](#views)). |
| `enum` | Native enum type named by `@@map` or the enum name, members in order, each member's value its `@map` or its name; placed in the enum's `@@schema`. |
| `@@schema("s")` | Namespace `s`; without it, the target's default namespace. |
| Datasource `extensions = [...]` | Read only with the `postgresqlExtensions` preview feature in a generator block, as Prisma 7 requires. Every listed extension, `vector`, `postgis` and `citext` included, is an `extension` entry of the application's contract: in the namespace of its `schema:` argument, or in the unbound namespace when it has none, because Prisma 7 created such an extension wherever the connection's search path put it. The namespace is created even when no model uses it. No extension pack is needed for an `extensions` entry; a pack is needed only for a column of its type. Of two entries for one extension the first is kept. `version:` and `map:` are errors naming the edit. |
| Scalars and `@db.*` | The target binding's type map (`typeMap`), for example `DateTime` to `timestamp(3)` and `Json` to `jsonb`; on Postgres a `DateTime` reads a JavaScript `Date`, as Prisma 7 read it, and `@db.Date` and `@db.Time` read strings. Lists are nullable array columns with no derived element check. A `@db.*` type under `typeMap.extensionNativeTypes` names the extension that provides its column type, and reads as the constructor of the pack the binding's `extensions.packs` names for that extension only when the config composes the pack; otherwise it is an error naming the import and the `extensions` entry to add to `prisma.config.ts`. The contract records every composed pack under `extensions`, as the Prisma 8 schema reader does. |
| `@default(...)` | Column defaults through the target's default function registry, literals, list literals, enum members; `now()` is both the column default and the `now` generator on create, resolved for the column's codec, as Prisma 8 PSL resolves `@default(now()) @onCreate(now())`, because Prisma 7's client filled it too; `uuid`, `ulid`, `nanoid`, `cuid` are client generators on create, resolved for the column's codec through the stack's generator function registry, as Prisma 8 PSL resolves `@onCreate(fn())` (`cuid` maps to `cuid(2)`); `dbgenerated("<sql>")` is a raw SQL default and `dbgenerated()` means no column default. On a list field, any function other than `dbgenerated` is `PSL.PRISMA7_UNKNOWN_DEFAULT`; write a list literal instead. |
| `@updatedAt` | `now()` resolved for the column's codec through the stack's generator function registry, on create and on update, as Prisma 8 PSL resolves `@onCreate(now()) @onUpdate(now())`; Postgres binds it to every `DateTime` column type, and a timestamp, `@db.Time` or `@db.Timetz` generator receives the column's precision. Beside `@default(now())`, the column default is kept too. On a field that is not a `DateTime`, on a list, or with a native type that is not a date or time, an error. |
| `@id`, `@@id` | Primary key, named by `map` or `{table}_pkey` cut to 63 bytes as Prisma 7 cuts it; the name is stated only where it differs from the target's own (see [Constraint names](#constraint-names)). |
| `@unique`, `@@unique`, `@@index` | Indexes named `{table}_{columns}_key` and `{table}_{columns}_idx` cut to 63 bytes as Prisma 7 cuts them, `map` overriding, `type` mapped. `sort: Asc` or `sort: Desc` on a field of the index becomes that column's direction, and the name stays the same. |
| Explicit relations | Foreign keys with `onDelete` `restrict` (any foreign key field required) or `setNull` (every field optional) and `onUpdate` `cascade` unless given, named by `map` or `{table}_{columns}_fkey` cut as Prisma 7 cuts it; paired through `@internal/sql-contract-psl/resolution`. |
| `relationMode = "prisma"`, `referentialIntegrity = "prisma"` | Relations, and no foreign keys, not even on junction tables (see [Relations without foreign keys](#relations-without-foreign-keys)). |
| Implicit many-to-many | Junction `_AToB` or `_Name`: columns `A` and `B`, primary key `(A, B)` named `_AToB_AB_pkey`, index `_AToB_B_index`, cascading foreign keys `_AToB_A_fkey` and `_AToB_B_fkey`. |
| `@ignore`, `@@ignore` | Kept in storage, left out of the models ([ADR 267](https://github.com/prisma/orm/pull/30641)). An `@ignore` field becomes a column of its model's table with its column default, its uniques, indexes and foreign keys; an `@@ignore` model becomes a table with no model, with its columns, keys, indexes and foreign keys; an implicit many-to-many junction with an ignored side becomes a table with no model. Relations over them stay out of the domain. An `@ignore` field in a primary key, or one a relation that is not `@ignore` joins on, is an error. Ignored objects meet every other rule of this table too (codecs, index arguments, referential actions, defaults). A required `@ignore` column with no database default warns `PN_COLUMN_REQUIRED_UNMAPPED`, because no ORM insert into its table can succeed; in Prisma 7 terms, remove `@ignore`, make the field optional, or give it a database default. `contract print` refuses a contract with ignored storage until Prisma 8 has syntax for storage with no model (TML-3469), so keep the Prisma 7 schema as the contract source until then. |
| `Unsupported("X")` | A raw column ([ADR 273](../../../../docs/architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md)): data type `sql/raw` with `{ sql: "X" }`, codec `sql/raw@1`, the text as written. The model gets no field for it, as Prisma 7's client had none; the column is kept on the model's table like an `@ignore` field's, with its uniques, indexes and `@ignore` foreign keys. `@default(dbgenerated("..."))` is its default, and `@ignore` changes nothing. When the schema loads, the reader checks that the text is one type name, but it does not check the text against the database: `Unsupported("int4")` loads, and `db verify` then reports the column with the text the database prints (`integer`), which is the text to write in the Prisma 7 schema; Prisma 7 plans nothing for that edit. A required one with no default warns `PN_COLUMN_REQUIRED_UNMAPPED`; in Prisma 7 terms, make the field optional or give it `@default(dbgenerated("..."))`. `contract print` refuses it until TML-3469, so keep the Prisma 7 schema as the contract source until then. |
| `@id`, `@@id` or `@@index` on a view, `map` or `sort` on its unique key, a view with no field that Prisma can read, a type constructor other than `Unsupported`, an `Unsupported` text that is not one type name, unmapped `@db.*`, `@db.*` or a default other than `dbgenerated(...)` on an `Unsupported` field, a datasource `extensions` list without the `postgresqlExtensions` preview feature, a `@db.*` type whose pack the config does not compose, `version:` or `map:` on an extension, `@updatedAt` on a field that is not a single `DateTime` of a date or time native type, index arguments Prisma 8 cannot carry (`length`, `ops`, and `sort` on a primary key, on an index type that has no column order, with a value other than `Asc` or `Desc`, or as an argument of `@@index` or `@@unique` itself, as in `@@index([a], sort: Desc)`), an `@ignore` or `Unsupported` field in a primary key or joined on by a relation that is not `@ignore`, `SetNull` or `SetDefault` over a required field that cannot take it, a JSON `null` default, a model named like an implicit junction or mapped to its table, one relation name on implicit many-to-many relations between different models in the same schema | Hard errors (table below). |

## Relations without foreign keys

Prisma 7 with `relationMode = "prisma"`, or the older `referentialIntegrity = "prisma"`, creates no foreign keys, and its client carries out `onDelete` and `onUpdate` itself. The source reads such a schema into a contract that matches that database: its relations are there, no table has a foreign key, and no index is added for a relation. `onDelete`, `onUpdate` and the `map` of a `@relation` belong to a foreign key, so the contract holds none of them.

```prisma
datasource db {
  provider     = "postgresql"
  relationMode = "prisma"
}

model User {
  id    Int    @id
  posts Post[]
}

model Post {
  id       Int  @id
  authorId Int
  author   User @relation(fields: [authorId], references: [id], onDelete: Cascade)
}
```

- **Prisma 8 carries out no referential action** ([ADR 301](../../../../docs/architecture%20docs/adrs/ADR%20301%20-%20Prisma%208%20has%20no%20relationMode%20prisma.md)). It deletes the `User`, or changes its `id`, and leaves the posts as they are, pointing at a row that is gone. The Prisma 7 client does this instead:

  | Action | When a `User` with posts is deleted | When its `id` changes |
  |---|---|---|
  | `Cascade` | Deletes the posts | Writes the new `id` into the posts (the default) |
  | `SetNull` | Sets `authorId` to null (the default when every foreign key field is optional) | Sets `authorId` to null |
  | `Restrict` | Refuses (the default otherwise) | Refuses |

  So check or change the related rows in your own code, in the same transaction, as [the `prisma-8` skill shows](../../../../skills/prisma-8/references/queries-postgres.md#deletes-and-key-changes-without-foreign-keys). That still misses a row another transaction adds at the same time, which a foreign key would refuse.
- **`contract emit` warns** with `PSL.PRISMA7_REFERENTIAL_ACTIONS_NOT_APPLIED` if a relation field has `fields:`, which means that it holds the foreign key. The warning groups those fields by action and marks Prisma 7's defaults. It includes `@ignore` relations and those of `@@ignore` models, because the Prisma 7 client acts on them. It leaves out implicit many-to-many relations, because Prisma 7 itself leaves their junction rows behind in this mode, and relations that refer to a view, because Prisma 8 never deletes or changes a row of a view. For a relation from a view to a table it says what the Prisma 7 client did instead: with `Restrict` it refuses when the view has a row, and with `Cascade` or `SetNull` it tries to change the rows of the view, which usually fails. For the schema above, it lists:

  ```text
  onDelete: Cascade: Post.author
  onUpdate: Cascade (the Prisma 7 default): Post.author
  ```

- **A required relation can be missing.** `Post.author` is required in the schema, so its type after `include('author')` has no `null`. For a post whose author is gone, the value is `null`. Check for `null` wherever such rows can exist.
- **A relation works in queries only if PostgreSQL can compare its columns.** In this mode Prisma 7 accepts `authorId String` for an `id String @db.Uuid`. An `include` of that relation, or a filter through it, then fails with `operator does not exist: uuid = text` (or `text = uuid`). `contract emit` does not report it. Read the related rows with a second query, or give both columns the same type. For that, edit the migration Prisma 7 writes: it drops the column and adds it again, which fails on a required column with rows and loses the values of an optional one. This keeps them, if each is a UUID:

  ```sql
  ALTER TABLE "Post" ALTER COLUMN "authorId" TYPE UUID USING "authorId"::uuid;
  ```

- **An optional relation stays optional,** also over required fields, such as `author User?` over `authorId Int`. With a foreign key the source reads that one as required, because the row always exists. Here it can be missing. A contract with such a relation is written in format version 2, which Prisma 8.0 can't read, so upgrade every application that reads the contract first.
- **`contract print` refuses a schema with relations between tables** in this mode, with `CONTRACT.PRINT_UNSUPPORTED`, because a relation written in Prisma 8 PSL always has a foreign key. Before the project stops reading its Prisma 7 schema, it does one of these:
  - **Add the foreign keys.** Columns of different types need the same type first. Then correct the rows that point at nothing, in implicit many-to-many junction tables too, or Prisma 7's migration fails. These find them for `Post.author` and for a junction table `_PostToTag`:

    ```sql
    SELECT p."id" FROM "Post" p LEFT JOIN "User" u ON u."id" = p."authorId"
    WHERE p."authorId" IS NOT NULL AND u."id" IS NULL;

    SELECT j.* FROM "_PostToTag" j
    LEFT JOIN "Post" p ON p."id" = j."A" LEFT JOIN "Tag" t ON t."id" = j."B"
    WHERE p."id" IS NULL OR t."id" IS NULL;
    ```

    Set `relationMode = "foreignKeys"`, in place of `referentialIntegrity` if the schema has that, because Prisma 7 refuses both together. Migrate with Prisma 7, and run `contract emit` and `db sign`.
  - **Write the contract in TypeScript,** by hand ([how](../contract-ts/README.md)). Each relation says that it has no foreign key, and `index: false`, because it would otherwise get an index:

    ```ts
    author: rel.belongsTo(User, { from: 'authorId', to: 'id' })
      .sql({ fk: { constraint: false, index: false } }),
    ```

## Views

```prisma
view CustomerTotals {
  customerId Int       @unique
  orders     BigInt
  spent      Decimal?
  customer   Customer? @relation(fields: [customerId], references: [id])

  @@map("customer_totals")
}
```

A `view` block becomes a model read from a view, plain or materialized. Prisma 7 creates nothing for the block, so the contract holds only what the database can have ([ADR 252](../../../../docs/architecture%20docs/adrs/ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md#amendment-december-25-2026--what-a-view-block-means) says why):

- **Type parameters count only where the schema writes them.** `Decimal` matches a `numeric` of any precision, and `DateTime` a `timestamp` of any precision. `@db.Decimal(10, 2)` matches only that. When a type doesn't match, `prisma db verify` names the field type to write in the Prisma 7 schema.
- **Left out:** `@default`, `@updatedAt`, and `onDelete`, `onUpdate` and `map` of a relation, for which the database has nothing. Also `@ignore` and `Unsupported(...)` fields with every unique key that names one, and `@@ignore` views, about which nothing has to be checked.
- **A relation from or to a view has no foreign key,** and is optional where the schema says so, also over required fields.
- **A key that is stated twice,** as `@unique` and as `@@unique`, is stored once.
- **The target decides whether it supports views.** This package has no list of databases. It turns the refusal of a target's `createNamespace` into `PSL.PRISMA7_VIEW_UNSUPPORTED` at the view.

A contract with a view is written in format version 2, which Prisma 8.0 can't read. `src/view-blocks.ts` has the rules.

## Diagnostics

Codes are prefixed `PSL.PRISMA7_`:

| Code | Meaning |
|---|---|
| `PSL.PRISMA7_PROVIDER_MISMATCH` | No `datasource` block, or its `provider` is not `postgresql` / `postgres`. |
| `PSL.PRISMA7_VIEW_UNSUPPORTED` | A `view` block that states what a view can't have (`@id`, `@@id`, `@@index`, `map` or `sort` on a unique key) or has no field that Prisma can read, all of which Prisma 7 refuses too, or a view in a schema for a target that doesn't support views. 8.0 raised it for every `view` block. |
| `PSL.PRISMA7_UNSUPPORTED_TYPE` | An unknown field type, or a type constructor other than `Unsupported(...)`. Or an `Unsupported(...)` that is not one double-quoted string (`Field "Post.search": Unsupported(...) takes one string, the column's type as the database prints it, such as Unsupported("tsvector").`), or whose text is not one type name (`Field "Post.search": Unsupported("tsvector; drop") is not one type name: <reason>`, where the reason is the `sql/raw` data type's). |
| `PSL.PRISMA7_NATIVE_TYPE_UNSUPPORTED` | A `@db.*` spelling the target does not know, on an ignored field or model too; Prisma 7 refuses it too. Correct the spelling. |
| `PSL.PRISMA7_EXTENSIONS_PREVIEW_FEATURE_MISSING` | The datasource lists `extensions` and no generator block lists the `postgresqlExtensions` preview feature; Prisma 7 refuses the schema too. Add the preview feature. |
| `PSL.PRISMA7_EXTENSION_PACK_MISSING` | A `@db.*` type an extension provides (`Citext`, on an ignored field or model too) belongs to an extension pack the config does not compose; the message names the import and the `extensions` entry to add to `prisma.config.ts`. |
| `PSL.PRISMA7_EXTENSION_ARGUMENT_UNSUPPORTED` | An extension argument the contract cannot describe: `version:`, because the contract does not record an extension's version (remove it; Prisma 7's next migration is then empty), or `map:` (write the extension by its database name instead; when that name is not one Prisma 7 can write without `map`, the schema cannot be read yet). Also an argument Prisma 7 refuses too: one without a name, an unknown one, or a `schema:` that is not a string. |
| `PSL.PRISMA7_ENUM_NAMESPACE_MISMATCH` | A field uses an enum declared in a different `@@schema`; a Postgres enum type lives in one schema and Prisma 8 columns reference the enum of their own namespace. |
| `PSL.PRISMA7_RELATION_UNRESOLVED` | A relation field that cannot be paired: no matching side, an ambiguous unnamed pair, a singular back-relation over a non-unique foreign key, a `fields`/`references` mismatch, or a required relation field over an optional foreign key field. |
| `PSL.PRISMA7_REFERENTIAL_ACTION_UNSUPPORTED` | `SetNull` on a relation over a required field, or `SetDefault` over a required field with no column default. Not raised with `relationMode = "prisma"`: there is no foreign key to describe, and Prisma 7 itself refuses both over required fields there. |
| `PSL.PRISMA7_REFERENTIAL_ACTIONS_NOT_APPLIED` | A warning; the contract is still written. With `relationMode = "prisma"`, only the Prisma 7 client carries out `onDelete` and `onUpdate`. Lists the relation fields that have `fields:`, grouped by action. |
| `PSL.PRISMA7_JUNCTION_ID_UNSUPPORTED` | An implicit many-to-many relation on a model without a single-field `@id` (a composite id, for example). Prisma 7 forbids it too. |
| `PSL.PRISMA7_JUNCTION_NAME_COLLISION` | A model in the same schema as an implicit many-to-many junction has the junction model's name (`PostToTag`, or the relation name). |
| `PSL.PRISMA7_RELATION_NAME_SHARED` | Two or more implicit many-to-many relations in the same schema use the same relation name; Prisma 7 creates one table for all of them, wired to only one. The same name in two schemas is fine: Prisma 7 creates a table in each. |
| `PSL.PRISMA7_UNKNOWN_ATTRIBUTE` | An attribute Prisma 7 for Postgres does not have, or one this source does not read (`@@fulltext`, `@shardKey`, ...), or `@db.*` on an `Unsupported` field, which Prisma 7 refuses too. |
| `PSL.PRISMA7_UPDATED_AT_FIELD_INVALID` | `@updatedAt` on a field whose type is not `DateTime`, on a list field, or on a `DateTime` field whose native type is not a date or time, such as `@db.Text`. Prisma 7 refuses all three too. |
| `PSL.PRISMA7_TABLE_COLLISION` | Two models map to the same table in the same schema, reported on every model in the group; or a model maps to the table of an implicit many-to-many relation, reported on the model's `@@map` and on the relation field. |
| `PSL.PRISMA7_GENERATOR_REFUSED` | A client function in `@default` the column refuses, such as a Nano ID that does not fit its column. `@db.Char(10) @default(nanoid())` is the one shape `main` read that the source now refuses; Postgres refuses the insert, so no Prisma 7 application could store such a row. `@db.VarChar(10) @default(nanoid(16))` was refused on `main` too, as `PSL.PRISMA7_UNKNOWN_DEFAULT`, because `main` bound `nanoid` to no `VarChar` column; it is now refused with this code. |
| `PSL.PRISMA7_UNKNOWN_DEFAULT` | A `@default` value this source cannot read: an unknown function, an enum member on a non-enum field, a non-member, a non-integer `BigInt` literal, a malformed JSON or base64 literal, a `dbgenerated(...)` argument list that is not a single positional string with text in it, or any default other than `dbgenerated(...)` on an `Unsupported` field, which Prisma 7 refuses too. |
| `PSL.PRISMA7_JSON_NULL_DEFAULT_UNSUPPORTED` | A `Json` default of `"null"`, or a `Json[]` default holding it: the JSON value null cannot be told apart from SQL `NULL` in the contract. |
| `PSL.PRISMA7_IGNORED_FIELD_REFERENCED` | An `@ignore` field, or an `Unsupported` field of a model that is not `@@ignore`, in `@id` or `@@id`: without it the model has no field that identifies a row. For `Unsupported`, add `@@ignore` to the model, which keeps its table and primary key. Or such a field that a relation which is not `@ignore` joins on through `fields:` or `references:`: Prisma 8 relations join on fields. For `Unsupported`, mark the relation field `@ignore`, which keeps its foreign key. |
| `PSL.PRISMA7_CONSTRAINT_NAME_TOO_LONG` | A `map` on `@id`, `@@id`, `@unique`, `@@unique`, `@@index` or `@relation` longer than the binding's `identifierMaxBytes` (63 bytes on Postgres). The database would keep the name cut short, so the source refuses it rather than change it; Prisma 7 refuses it too. |
| `PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED` | An index argument Prisma 8 cannot carry: `length`, `ops` or any argument on an index field other than `sort`; `sort` on `@id` or `@@id`; `sort` with a value other than `Asc` or `Desc`; `sort` as an argument of `@@index` or `@@unique` itself, as in `@@index([a], sort: Desc)`; `sort` on an index whose `type` is not one of the binding's `orderedIndexTypes` (`btree` on Postgres, the id Prisma 7's `BTree` maps to; an index without `type` is a B-tree and can be sorted); an unknown `type`; a dotted path such as `title.length`, which Prisma 7 refuses as an unknown field, or a field that is not a column. |
| `PSL.PRISMA7_CONTRACT_INVALID` | A structured error (one with a dotted code, such as the contract builder's `CONTRACT.*` or a codec's `RUNTIME.*`) was thrown while `load` built the contract, or the contract failed the domain, storage consistency, or model storage reference check `load` runs afterwards. It is reported at the input path and asks the user to report the schema as a Prisma bug. Any other error thrown inside `load`, such as an `InvariantError` or a `TypeError`, still throws: it is a bug in Prisma ORM, not a problem in the schema (ADR 245). |
| `PSL.PRISMA7_SCHEMA_READ_FAILED` | The input path could not be read, or a schema directory holds no `.prisma` file. |

Unknown top-level blocks keep the parser's `PSL_UNSUPPORTED_TOP_LEVEL_BLOCK` code.

## Relations

With `relationMode = "prisma"`, relations are paired and junctions named as described here, but there are no foreign keys or actions; see [Relations without foreign keys](#relations-without-foreign-keys). The same holds for a relation with a [view](#views) on either side. Explicit relations keep their fields, references, and actions; an omitted `onDelete` becomes `Restrict` when any foreign key field is required and `SetNull` only when every one is optional, as Prisma 7 writes them; a relation field may be optional over required fields, and its foreign key and relation are then those of a required relation; an omitted `onUpdate` becomes `Cascade`, and both are always written. `map` names the foreign key (see [Constraint names](#constraint-names)). One-to-one is recognised by `@unique` on the foreign key fields. An implicit many-to-many relation (a list field on both sides) becomes the junction Prisma 7 creates: model `AToB` (models in alphabetical order, or the relation name), table `_AToB`, columns `A` and `B` typed like the two ids, primary key `(A, B)`, index `_AToB_B_index`, two cascading foreign keys, and two relation fields named as `contract infer` names the same table's foreign keys. The target binding supplies the names (`junctionRelationFieldNames`); the Postgres binding gets them by running infer's PSL construction on the junction table. Infer names `A` and then `B` twice: first after the referenced table in camelCase, against the column names, appending the referenced model name and then a number when the name is taken; then against the fields `a` and `b` the columns print as, appending the first free number from 2. So `_PostToTag` gets `post` and `tag`, a self relation over `User` gets `user` and `userUser`, and `_AToB` over models `A` and `B` gets `a2` and `b2`. `A` is the model with the smaller name in plain string order; for a self-relation, the field with the smaller name, which is prisma-engines' own rule (`psl/parser-database/src/relations.rs`, `ingest_relation`). A relation field marked `@ignore`, or one to an `@@ignore` model, stays out of the domain on both sides and keeps its foreign key; an implicit many-to-many relation with an ignored side keeps its junction table as storage with no model. A relation field that is not ignored but joins on an `@ignore` or `Unsupported` field through `fields:` or `references:` is `PSL.PRISMA7_IGNORED_FIELD_REFERENCED`, because Prisma 8 relations join on fields. Pairing reuses `@internal/sql-contract-psl/resolution`.

`@id`, `@@id`, `@unique`, and `@@unique` are read because relations depend on them (one-to-one detection, junction column types). `@id` and `@@id` become the primary key. `@unique` and `@@unique` become unique indexes, not unique constraints, because that is what Prisma 7 creates, and `db verify` compares indexes by name.

## Defaults, generators, `@updatedAt`, and indexes

`@default(autoincrement())` and `@default(now())` become column defaults through the target's default function registry (`context.controlMutationDefaults`). `@default(now())` also becomes the `now` generator on create, resolved for the column's codec through the generator function registry, as Prisma 8 PSL resolves `@default(now()) @onCreate(now())`: Prisma 7's client filled the value itself and wrote the column default for other writers, so a create through Prisma 8 writes UTC whatever the session time zone, and an `INSERT` from outside Prisma still gets the column default. On a field that is not a `DateTime`, or on a `DateTime` field whose native type is not a date or time (`@db.Text`), it is `PSL.PRISMA7_UNKNOWN_DEFAULT`, as Prisma 7 refuses both. The ORM-side generators `uuid()`, `uuid(4)`, `uuid(7)`, `ulid()`, `nanoid()`, `nanoid(n)`, `cuid()`, and `cuid(2)` become execution generators on create with no column default. `cuid()` maps to `cuid2` because Prisma 7's `cuid()` is cuid v1, which Prisma 8 does not ship; the column type is the same and the ids are opaque, so existing rows keep working beside new ones. Every other call's arguments are bound through the target's signatures, as Prisma 8 PSL binds them: an argument the function does not take (`uuid(5)`, `cuid(1)`, `nanoid(1)`, `nanoid(1000)`, `nanoid(8.5)`) or a named argument (`nanoid(size: 8)`) is `PSL.PRISMA7_UNKNOWN_DEFAULT` at the argument, with the function's message, such as `Field "User.id": uuid: version must be 4 or 7, got 5`. `@default(dbgenerated("<sql>"))` becomes a raw SQL default carrying the string as written, without going through the registry; `@default(dbgenerated())` with no argument means the column has no default, on required, optional, and list fields alike. Literals of every scalar, list literals, and enum members (the member's mapped storage value) become literal defaults; a number literal is carried as the value the column codec reads: the number itself when the codec reads a JSON number, otherwise what the codec decodes from the literal exactly as written, so `Decimal` and `BigInt` defaults keep every digit and trailing zero (`"1.50"`, `"9007199254740993"`); a number with a fraction on an `Int` or `BigInt` field, or one the codec reads neither way, is `PSL.PRISMA7_UNKNOWN_DEFAULT`, as Prisma 7 rejects it, and the message says an `Int` or `BigInt` default must be a whole number; `Json` literals are parsed, and `Bytes` and `DateTime` literals are read through the column type's tag, as the current schema language reads them, and stored as values: a `Bytes` default's base64 as the hex body of `bytea`, stored as base64, and a `DateTime` default as the body that keeps what it means on the column: the written date on `date`, the written wall-clock time without its offset on `timestamp` and `time`, the time with its offset on `timetz`, and the written instant on `timestamptz`, stored in UTC (`2024-01-02T01:04:05Z`). A value with more fraction digits than its column holds (three on a plain `DateTime`, which is `timestamp(3)`) is `PSL.PRISMA7_UNKNOWN_DEFAULT`, and the message names the value PostgreSQL stores instead, rounded as PostgreSQL rounds it, to write in its place. Second 60, which PostgreSQL carries into the next minute, is refused with the tag's reason. A `Bytes[]` or `DateTime[]` list default stores each element the same way. A value the column's type holds but its codec cannot hold exactly, such as a `DateTime` default with digits below a millisecond on a column read as a JavaScript `Date`, is kept as the SQL expression the target binding writes for it (`literalDefaultExpression`), for the whole default, list or not. `@updatedAt` becomes an ORM-side "now" generator on create and update; the generator function registry picks the generator from the column's codec and type parameters, and on Postgres every date and time column type has one, each writing the current UTC time as the column's codec reads it (`timestampNow`, a `Date`, for a plain `DateTime` and a `@db.Timestamptz`, `dateStringNow` for `@db.Date`, and so on); the timestamp and `@db.Time(p)` and `@db.Timetz(p)` generators get the column's precision as their `precision` param and round down to it, so the client holds the value Postgres stores, which never rounds a `@db.Timestamp(0)` value up to the next second or a time up to `24:00:00`. `@updatedAt` on a field that is not a `DateTime`, on a list field, or on a `DateTime` field whose native type is not a date or time (`@db.Text`), is `PSL.PRISMA7_UPDATED_AT_FIELD_INVALID`, as Prisma 7 refuses all three. `@updatedAt` beside `@default(now())` keeps the column default as well, so writes outside the ORM still get a value. A generator or `@updatedAt` on an optional field gives a nullable column: a value the client leaves out is generated, and an explicit `null` is stored as `null`, as in Prisma 7. List columns decline the element-not-null check Prisma 8 would otherwise derive, because Prisma 7 creates none.

`@unique` and `@@unique` become unique indexes named `{table}_{columns}_key` and `@@index` becomes an index named `{table}_{columns}_idx`, `map` overriding either (`name` on `@@unique` is the client-side name and is ignored). A generated name is cut the way Prisma 7 cuts it to fit PostgreSQL's 63-byte identifier limit: the `{table}_{columns}` part is shortened to 63 bytes minus the suffix, on a character boundary, and the suffix stays whole (`AVeryLongModelNameThatKeepsGoingAndGoingForever_aVeryLongCo_idx`). The same rule cuts an implicit junction's table name (no suffix) and its `_B_index`. `db verify` compares indexes by name, so the contract must carry the name Prisma 7 created. `type: Hash` and the other Prisma 8 index types map through. Sorting:

- `sort: Asc` or `sort: Desc`, written as `field(sort: Desc)` in the field list of `@@index` and `@@unique` or as `@unique(sort: Desc)`, becomes the direction of that index column. An explicit `Asc` is kept as `asc`.
- The index name ignores `sort`.
- A sorted index on a foreign key's own columns backs the foreign key, so the contract adds no second index for it.
- These are `PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED`:
  - `sort` on `@id` or `@@id`, because a Prisma 8 primary key takes column names only.
  - `sort` on an index type outside the binding's `orderedIndexTypes` (Postgres lists `btree`, the id Prisma 7's `BTree` maps to), because no database Prisma 7 migrated holds such an index.
  - A `sort` value other than `Asc` or `Desc`.
  - `sort` as an argument of `@@index` or `@@unique` itself, as in `@@index([a], sort: Desc)`.
  - `length`, `ops` and any other field argument besides `sort`, because a Prisma 8 index column has no prefix length or operator class.

## Constraint names

`db verify` does not compare primary key or foreign key names, but the migration planner drops and renames constraints by name, so the contract must know the names Prisma 7 created wherever the planner would derive different ones. Prisma 7 names a primary key `map`, or `{table}_pkey`; a foreign key `map`, or `{table}_{columns}_fkey`; an implicit junction's primary key `_{name}_AB_pkey` and its foreign keys `_{name}_A_fkey` and `_{name}_B_fkey`. Each generated name is cut to 63 bytes as Prisma 7 cuts index names, keeping the suffix whole. A `map` is never cut: one longer than 63 bytes is `PSL.PRISMA7_CONSTRAINT_NAME_TOO_LONG`, as Prisma 7 refuses it. The source compares each name with the one the target derives for an unnamed constraint (`defaultConstraintNames`) and states it only where the two differ: every `map` that is not the derived name, every junction primary key, and every foreign key name Prisma 7 cut. Matching names stay unnamed, so `contract print` writes no `map` for them and a table rename keeps deriving them. The Postgres binding derives each name as Postgres stores it: a primary key name as Postgres names one itself, cutting the table name to keep `_pkey`, so a long table's primary key matches Prisma 7's and stays unnamed; a foreign key name cut at 63 bytes without keeping `_fkey`, so a foreign key name Prisma 7 cut is stated. Because whether a name is stated depends on the derived names, changing how the target derives them changes the storage hash of affected contracts and needs an upgrade instruction.

## Multi-file input

A directory input is read file by file in sorted path order, nested directories included, and a diagnostic names a nested file by its path under the directory (`prisma/schema/models/user.prisma`); the datasource check runs once over all of them. A dotted path in a `datasource` or `generator` value (`provider = prisma.client.js`) is `PSL_INVALID_EXTENSION_BLOCK_MEMBER`, because Prisma 7 accepts none there; so is an `extensions` value that is not a list, or an entry that is not an extension name, such as `"pg_trgm"`. A model or enum declared in more than one file is `PSL_DUPLICATE_DECLARATION` on the later file, the same code the parser's symbol table uses for a duplicate within one file.

## Tests

`test/fixtures/<case>/schema.prisma` with either `expected-contract.json` or `expected-diagnostics.json`; `test/fixtures.test.ts` runs every case through the real Postgres pack. Set `UPDATE_PRISMA7_FIXTURES=1` to rewrite the expected files after an intentional change. A case with a `composed-extensions.json` (a list of extension pack ids) needs those packs composed. This package cannot depend on an extension pack, so `test/fixtures.test.ts` leaves those cases out and `test/integration/test/prisma7-source/composed-pack-fixtures.integration.test.ts` checks their whole expected contract, with the same updater.
