# @internal/mongo-contract-psl

PSL-to-Mongo contract interpreter for Prisma 8. Transforms Prisma Schema Language (`.prisma`) files into Mongo `Contract`, enabling contract-first development with MongoDB.

## Responsibilities

- **PSL interpretation**: `interpretPslDocumentToMongoContract()` reads a parsed PSL document into an `AuthoredContractDefinition`, settles its indexes with `prepareIndexes`, and builds the result with `buildMongoContractFromDefinition`, both from `@internal/mongo-contract-ts`, the builder every MongoDB source calls. The interpreter keeps the rules about how a schema is written: attribute arguments, `@id` placement, back-relation pairing, type alias attributes and unresolved references. `prepareIndexes` refuses a relation whose index name is taken, the builder checks every other rule, and `src/refusal-diagnostics.ts` reports each of its refusals at the field, index, `@@discriminator`, `@@base` value or enum line its key names, with PSL's codes and wording. A field's own `@unique` comes first in a model's indexes, then `@@index`, `@@unique` and `@@textIndex` in the order they are written, and variants come after their base, so each collection lists its indexes as before. Before the build, `prepareIndexes` names indexes, adds those relations need and merges identical and redundant ones, so `@unique` and `@@index` on one field give one unique index
- **Attribute registry**: `mongoAttributeSpecs` registers every Mongo built-in (`@@map`, `@@discriminator`, `@@base`, `@@index`, `@@unique`, `@@textIndex`, `@id`, `@unique`, `@map`, `@relation`) as spec factories over the uniform `AttributeSpecContext`; the family descriptor contributes it under `authoring.attributeSpecs`, and the interpreter sources every spec from it
- **Scalar type mapping**: `createMongoScalarTypeDescriptors()` provides the default PSL-type → Mongo codec ID mapping (e.g. `String` → `mongo/string@1`, `ObjectId` → `mongo/objectId@1`)
- **Contract provider**: `mongoContract(path, { target, extensionPacks? })` (exported from `./provider`) takes the stack's target pack and extension packs, which the contract records, and integrates with the CLI's `prisma contract emit` command, reading a `.prisma` schema file and producing a `ContractConfig`
- **Diagnostics**: Emits structured diagnostics for unsupported field types (`PSL_UNSUPPORTED_FIELD_TYPE`), fields a collection validator cannot describe (`PSL_UNSUPPORTED_FIELD_TYPE`, `PSL_MONGO_ID_INVALID` for a field stored as `_id` that can hold BSON type array, regex, undefined or null, such as a list, an optional field, a `Json` field or a `Bson` field, and `PSL_MONGO_ID_ATTRIBUTE_INVALID` for `@id` on a field not stored as `_id` or on more than one field; the validator requires `_id` with the declared field's BSON type, and a model may leave `@id` and `_id` out, when its validator requires an objectId `_id`), orphaned backrelations (`PSL_ORPHANED_BACKRELATION`), ambiguous backrelations (`PSL_AMBIGUOUS_BACKRELATION`), and attribute names outside the registered namespace (`PSL_UNSUPPORTED_MODEL_ATTRIBUTE`, `PSL_UNSUPPORTED_FIELD_ATTRIBUTE`)

## Type aliases

```prisma
types {
  Stamp = DateTime @onCreate(now()) @onUpdate(now())
}

model Post {
  id        ObjectId           @id @map("_id")
  editedAt  Stamp
  createdAt temporal.CreatedAt
  updatedAt temporal.UpdatedAt
}
```

- A `types {}` alias is expanded into each field typed by it: the field stores the alias's codec and type params, and the collection validator follows from that codec. The contract does not store the alias.
- An alias's base is a type constructor or an enum. It may not name another alias or a contributed alias (`PSL_UNSUPPORTED_NAMED_TYPE_BASE`).
- An alias may carry `@onCreate` and `@onUpdate`. `@default` is refused at the alias, because MongoDB has no database defaults, and so are `@id` and `@unique` (`PSL_UNSUPPORTED_NAMED_TYPE_ATTRIBUTE`). A refused attribute is dropped and the alias is kept.
- A field that writes an attribute its alias already sets is `PSL_DUPLICATE_ATTRIBUTE`. A list field typed by an alias that generates a value is refused, as `@onCreate` on a list is; an optional one is accepted, as an optional field with `@onCreate` is. Generated values are keyed by the field's stored name, so a `@map`-ped field works.
- The Mongo target contributes `temporal.CreatedAt` (`now()` on create) and `temporal.UpdatedAt` (`now()` on create and on update), on `mongo/date@1`, the codec of `DateTime`. They take no arguments. A call to a removed field preset, `temporal.createdAt()`, `temporal.updatedAt()` or `temporal.timestamp(...)`, is refused with `PSL_UNRESOLVED_REFERENCE` and the message names its replacement, such as `Write temporal.CreatedAt.`
- The `@updatedAt` attribute is refused with the hint `Use @onCreate(now()) @onUpdate(now()), or type the field temporal.UpdatedAt.`

## Index names

`map:` on `@@index`, `@@unique`, `@@textIndex` and `@unique` names the index MongoDB stores, for example `@@index([email], map: "by_email")`. An index without `map:` is named after its stored keys and directions, such as `email_1`, as MongoDB names an index created without a name. Two indexes of one collection with one name are refused with `PSL_INVALID_INDEX`, so a unique and a plain index on the same field, or an `@@index` on the same field in two variants of one base, need `map:` on one of them. An empty `map:` is refused. See [ADR 317](../../../../docs/architecture%20docs/adrs/ADR%20317%20-%20MongoDB%20indexes%20carry%20their%20names.md).

## Relation indexes

A relation with `fields:` gets an index on them, such as `authorId_1`, unless another index serves it or it says `index: false`. `index:` takes `true` or `false`. An index name, and `index:` on the side without `fields:`, are refused (`PSL_INVALID_RELATION_ATTRIBUTE`), and a relation whose index name another index has is refused at the relation field (`PSL_INVALID_INDEX`). See [ADR 358](../../../../docs/architecture%20docs/adrs/ADR%20358%20-%20A%20MongoDB%20relation%20gets%20an%20index%20unless%20another%20index%20serves%20it.md).

## Index sort directions

Use `sort(field, Asc)` or `sort(field, Desc)` in `@@index`, `@@unique`, and `@@textIndex` field lists, for example `@@index([status, sort(createdAt, Desc)])`. Field references use model names; `@map` is applied to the resulting index keys. Plain fields retain the index's default key type, and explicit sort calls produce ascending or descending keys. Wildcard syntax remains `wildcard()` or `wildcard(field)` where supported. The earlier `field(sort: Desc)` syntax and additional sort options such as null ordering are not supported.

## Unresolved type names

The family descriptor contributes `describeUnresolvedMongoType` as its `pslDiagnostics.describeUnresolvedType`, so the binder reports a field type it cannot resolve in Mongo terms. A bare name gets a message that it is not a scalar type, an enum, a composite type or a model, followed by the scalar types to write: the type choices first, then the explicit types no type choice reaches, such as `ObjectId` and `Bson`. Explicit types a type choice reaches and deprecated names are left out. The names Prisma 6 used, such as `BigInt`, `Bytes` and `Decimal`, are MongoDB convenience types, so they resolve. A qualified name (`ns.Name`) or a constructor call (`Name()`) keeps the binder's default `Cannot find type "…"` message.

## Test helpers

`@internal/mongo-contract-psl/test` exports `mongoContextInput(context)`, which maps a `ContractSourceContext` to the context fields of `interpretPslDocumentToMongoContract`'s input. Tests combine it with `bindPslSchema` from `@internal/psl-parser/test`.

## Known limitations

- **A collection's default collation**: PSL has no syntax for collection options, so only the TypeScript contract builder (`@internal/mongo-contract-ts`) can set one. An index's own collation is set with `collationLocale` and the other `collation…` arguments.
- **`partialFilterExpression` / `wildcardProjection`**: These object-valued index options are not supported in PSL and require the TypeScript contract builder.
