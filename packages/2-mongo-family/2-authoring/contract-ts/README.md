# @internal/mongo-contract-ts

Mongo-specific TypeScript contract authoring surface for Prisma 8.

## Purpose

This package provides the Mongo `contract.ts` DSL:

- `defineContract(...)`
- `field`, `index`, `model`, `rel`, and `valueObject` helpers
- callback and object-literal authoring forms

It also holds the builder every MongoDB contract source calls ([ADR 306](../../../../docs/architecture%20docs/adrs/ADR%20306%20-%20One%20plain-data%20definition%20and%20one%20builder%20per%20family.md)):

- `ContractDefinition` (`src/contract-definition.ts`) is a contract as plain data, with every name resolved. The Prisma 6 reader produces it from its schema. `defineContract` (`src/contract-lowering.ts`) and Mongo PSL produce an `AuthoredContractDefinition`, whose relations can also say `index`, and `prepareIndexes` turns that into it.
- `buildMongoContractFromDefinition(definition, codecLookup, dataTypes)` (`src/build-contract.ts`, with stages in the `build-*.ts` files) checks every MongoDB family rule but one, the refusal of a relation in `prepareIndexes`, and returns the contract with its warnings, or every refusal with its warnings. Each refusal names its subject by a key the definition carries (`src/build-refusals.ts`). `defineContract` throws the first refusal as a `CONTRACT.*` error (`src/refusal-errors.ts`) and reports the warnings the source collected. The builder merges nothing: two identical indexes in one collection are refused (`indexDuplicate`), and so are two indexes with one name (`indexNameDuplicate`). It takes each index's name from `options.name` and throws for an index without one.
- `prepareIndexes(definition, codecLookup, dataTypes)` (`src/prepare-indexes.ts`) settles the indexes of a definition a Prisma 8 source wrote. `defineContract` and Mongo PSL call it before the builder; the Prisma 6 reader does not, because its contract describes a database as it is. It takes an `AuthoredContractDefinition`, whose relations can say `index: true` or `index: false`, and returns the `ContractDefinition` the builder takes, the relations it refuses, and which written indexes it removed. It runs three steps in order:
  1. `nameIndexes` (`src/name-indexes.ts`) names each index written without a name after its stored keys and directions, such as `email_1`, as MongoDB names an index created without one. In `defineContract`, the index option `name` names an index: `index({ email: 1 }, { sparse: true, name: 'email_sparse' })`.
  2. `addRelationIndexes` (`src/add-relation-indexes.ts`) gives each relation that holds the join fields, on a model stored in a collection, an index named like `authorId_1`. It adds none when the relation says `index: false`, its only field is stored as `_id`, a document of one model of the collection can hold more than one of its fields as a list, or another index serves it. It adds a warning for each index on a `tolerated` collection for a relation that does not say `index: true`, and refuses each relation whose index name another index has. `external` and `observed` collections get no such index without `index: true`. See [ADR 358](../../../../docs/architecture%20docs/adrs/ADR%20358%20-%20A%20MongoDB%20relation%20gets%20an%20index%20unless%20another%20index%20serves%20it.md).
  3. `mergeRedundantIndexes` (`src/merge-redundant-indexes.ts`) removes the indexes another index with the same name in the same collection makes unnecessary: the later of two identical indexes, or a non-unique index beside a unique one that is otherwise identical. It compares storage indexes with `effectiveIndexLookupKey`, which reads an index's collation together with its collection's default one, after variant scoping, and leaves an index that the builder refuses by itself, such as one on an unknown field, for the builder.
- The entry `relation-indexes` holds what only our own sources use and is not published: `missingRelationIndexesOf`, with which the Prisma 6 reader warns about the indexes its relations lack, and `suggestedIndexNameOf`, the name a refusal's message suggests.

## Current Slice

The current implementation supports:

- aggregate roots and collection-backed models
- typed reference relations via `rel.belongsTo`, `rel.hasOne`, and `rel.hasMany`; on a model stored in a collection, `rel.belongsTo` gives its `from` fields an index unless it says `index: false` or does not need one (see `addRelationIndexes` above)
- owned models via `owner` plus parent `storageRelations`; a relation without `{ from, to }` embeds its target, which must name the embedding model as its `owner` (the rules are in [Embedded documents](../../../../docs/architecture%20docs/subsystems/10.%20MongoDB%20Family.md#embedded-documents))
- discriminator-based polymorphism via `base`, `discriminator`, and `variants`
- top-level value objects referenced from fields
- Mongo collection index authoring via model-local `indexes`
- Mongo collection option authoring via model-local `collectionOptions`
- a field typed by a `type.*` helper, `field.scalar(type.String())`, `field.scalar(type.Int())`, `field.scalar(type.BigInt({ as: 'number' }))`, `field.scalar(type.Vector(3))` and the rest, where `type` holds the type constructors and type choices the family, target and extension packs contribute, the same names PSL reads (a read of a removed scalar helper such as `field.objectId`, or of a name PSL keeps only as a deprecated alias, throws `CONTRACT.FIELD_HELPER_UNKNOWN` naming the call to write; dropping a deprecated name's helper is a known gap, since ADR 257 requires the helper to stay, marked deprecated, and this must change before the first rename after release 8.0), listed with their codecs and application types in [Scalar types](../../../../docs/reference/scalar-types.md#mongodb); a read of a removed preset, such as `field.temporal.createdAt`, throws `CONTRACT.FIELD_HELPER_UNKNOWN`, with the preset's rewrite
- `.onCreate(call)` and `.onUpdate(call)` on a field builder, with a call from `gen` such as `field.scalar(type.DateTime()).onCreate(gen.now()).onUpdate(gen.now())`, which resolves by the field's codec through the generator functions of the packs when the contract is built; `gen` comes from the `defineContract` callback (or the facade's `gen` export) and holds only the functions the stack's packs declare, which for Mongo is `now`; a field with generated values cannot be a list, on a variant, on a model without a collection, or on a value object; it may be optional

This first slice does not yet cover union or dict authoring, or Mongo validator authoring.

## Exports

- `./contract-builder`: Mongo DSL entrypoint, and `ContractDefinition`, its nodes and `buildMongoContractFromDefinition`
- `./config-types`: config helper types

## Usage

```typescript
import mongoFamily from '@internal/family-mongo/pack';
import { createContractAuthoringHelpers, defineContract, index, model, rel, valueObject } from '@internal/mongo-contract-ts/contract-builder';
import mongoTarget from '@internal/target-mongo/pack';

const { field, type } = createContractAuthoringHelpers({ family: mongoFamily, target: mongoTarget });

const Address = valueObject('Address', {
  fields: {
    street: field.scalar(type.String()),
    zip: field.scalar(type.String()).optional(),
  },
});

const User = model('User', {
  collection: 'users',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    email: field.scalar(type.String()),
    homeAddress: field.valueObject(Address).optional(),
  },
  indexes: [
    index({ email: 1 }, { unique: true }),
  ],
  collectionOptions: {
    collation: { locale: 'en', strength: 2 },
  },
});

const Post = model('Post', {
  collection: 'posts',
  fields: {
    id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
    authorId: field.scalar(type.ObjectId()).mongo({ field: 'author_id' }),
    title: field.scalar(type.String()),
  },
  relations: {
    author: rel.belongsTo(User, {
      from: 'authorId',
      to: User.ref('id'),
    }),
  },
});

export const contract = defineContract({
  family: mongoFamily,
  target: mongoTarget,
  valueObjects: { Address },
  models: { User, Post },
});
```

Each field is stored under its own name unless `.mongo({ field })` names another stored name, as `id` is stored as `_id` above. Relations, the discriminator and indexes name fields; the builder writes stored names into indexes, validators and execution defaults. A field of a value object is stored under its own name, so `.mongo({ field })` on one is refused.

## Config helper

`typescriptContract` and `typescriptContractFromPath` accept an optional third options bag with `defaultControlPolicy`. A contract that sets its own default keeps it. For a contract without one, the helpers accept only `managed`, which is what applies anyway, and refuse the others with `CONTRACT.ARGUMENT_INVALID` when the contract is loaded: `defineContract` has already derived validators and relation indexes as if the default were `managed`. Write `defaultControlPolicy` in `defineContract` instead.

`typescriptContractFromPath` loads the contract module as an ES module, as Prisma 8 is ESM-only (ADR 222), even in a package whose `package.json` says `"type": "commonjs"`.

How it loads:

- On Node, it uses `module.registerHooks`, which Node 24 marks as experimental.
- While the contract loads, every `.ts` file the contract reaches, directly or through other files, loads as an ES module. That includes a file reached through a module an earlier contract load cached.
- The first load in a process is a plain import, so a command that loads one contract shares every module with the rest of the process.
- Every later load reads and runs the contract module and the project's files it imports again: TypeScript, ES modules in JavaScript, and JSON. So a process that lives long, such as a Vite dev server, sees edits to them, and their top-level code repeats. The files are those imported by a path or a `#` import, and the TypeScript files of workspace packages.
- ES modules in packages are loaded once per process. CommonJS files keep their first exports, because Node caches those by path. One that throws runs again on the next load, unless an ES module of a package imports it.
- A CommonJS package that throws ends the process in two cases: on a later load, when its `package.json` has no `"type"`, or on the first load, when the process had already imported it, as the Vite plugin does. Node then lets the contract import it without its exports, and raises the package's error afterwards, where nothing can catch it.
- On a later load, a project file that the contract imports, and that a CommonJS file or a package also imports, exists twice: the contract has the new copy, the other the old one.
- Node keeps the modules of earlier loads, because it has no way to drop an ES module. A contract of 40 models costs about 140 KB per load, one of 200 about 660 KB.
- After the first load, `import.meta.url` in these files ends in a query, which `fileURLToPath` ignores. Errors thrown while the contract loads name the real file.
- `.cts` files and everything else load as Node decides.
- The hook is removed when the load ends.
- Where `node:module` has no `registerHooks`, as on Bun, the module is imported as it is: Bun loads TypeScript as an ES module whatever the package's type. Only the contract module itself is read and run again on every load there, not the files it imports.

## Notes

- Use `@internal/family-mongo/pack` and `@internal/target-mongo/pack` in authoring flows. They are pure pack refs and do not pull in control-plane runtime code.
- Runtime validation and row inference live in `@internal/mongo-contract`.
- When you hoist reusable index or collection option objects, prefer `satisfies MongoIndexOptions` or `satisfies MongoCollectionOptions` from `@internal/mongo-contract` so TypeScript validates the supported Mongo option surface.
