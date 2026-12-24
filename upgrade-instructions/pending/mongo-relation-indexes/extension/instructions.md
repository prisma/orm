---
changes:
  - id: mongo-prepare-indexes
    summary: |
      A source of a Prisma 8 MongoDB schema calls `prepareIndexes(definition, codecLookup, dataTypes)`, from `@prisma/orm-family-mongo/contract-ts/contract-builder`, before `buildMongoContractFromDefinition`. It names indexes, gives each relation that needs one an index, and merges redundant indexes, as Prisma 8 PSL and TypeScript do. It replaces `nameIndexes` and `mergeRedundantIndexes`, which are no longer exported. The type `MergedIndexes` is gone with them; `definition` and `removedIndexes` of the result hold what it held.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bbuildMongoContractFromDefinition\b'
        - '\bmergeRedundantIndexes\b'
        - '\bnameIndexes\b'
  - id: mongo-is-simple-collation-moved
    summary: |
      `isSimpleCollation` moved from `@prisma/orm-family-mongo/family` and `@prisma/orm-family-mongo/family/schema-verify` to `@prisma/orm-family-mongo/contract`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bisSimpleCollation\b'
---

## `mongo-prepare-indexes`

On MongoDB, a relation written with its join fields now gets an index on them, such as `authorId_1`, unless another index serves it: one that begins with those fields and that an include can use for every document. The step that adds it runs before the builder.

**A source whose schema describes the database Prisma 8 should create,** in whatever language, calls `prepareIndexes`:

```ts
// Before
const named = nameIndexes(definition);
const { definition: merged, removedIndexes } = mergeRedundantIndexes(named, codecLookup, dataTypes);
const built = buildMongoContractFromDefinition(merged, codecLookup, dataTypes);

// After
const prepared = prepareIndexes(definition, codecLookup, dataTypes);
const built = buildMongoContractFromDefinition(prepared.definition, codecLookup, dataTypes);
for (const { key, name, takenBy } of prepared.relationRefusals) {
  const holder =
    takenBy.kind === 'index'
      ? `index ${takenBy.position} of model "${takenBy.model}"`
      : `the index of relation "${takenBy.model}.${takenBy.relation}"`;
  reportError(
    `Relation "${key.model}.${key.relation}" needs an index named "${name}", but ${holder} has that name and does not serve the relation.`,
  );
}
```

- Refuse the schema when `prepared.relationRefusals` is not empty, also when `built.ok` is true. `reportError` stands for however your source reports a problem. Each entry is a relation that needs an index named, for example, `authorId_1`, when an index that does not serve it has that name. `key` names the relation. `takenBy` is the index that has the name, or the relation whose own index has it. Use a code of your own; Prisma's PSL reports `PSL_INVALID_INDEX`, and `defineContract` throws `CONTRACT.NAME_DUPLICATE`.
- Set `defaultControlPolicy` on the definition, and `controlPolicy` on its models, before the call. `prepareIndexes` adds no index to an `external` or `observed` collection, so a policy applied to the built contract comes too late.
- `prepared.removedIndexes` is what `mergeRedundantIndexes` returned under that name.
- To let the schema say `index: true` or `index: false` on a relation, set `index` on that relation in the definition. The definition's type is then `AuthoredContractDefinition`, from the same entry point. The builder does not take that type; `prepareIndexes` returns the `ContractDefinition` it takes.

**A source that describes a database as it is,** as the Prisma 6 reader does, does not call it, because the contract would then have indexes the database lacks. Pass the definition to the builder, and set `options.name` on each index to the name the database has. The builder throws for an index without a name, and refuses two indexes of one collection with the same name or with the same keys and options.

If such a source called `nameIndexes`, use `defaultMongoIndexName` from `@prisma/orm-family-mongo/contract` for an index MongoDB named itself. It takes the keys with the names the fields are stored under: `defaultMongoIndexName([{ field: 'author_id', direction: 1 }])` is `author_id_1`. If it called `mergeRedundantIndexes`, leave out the second of two identical indexes yourself, and a plain index beside a unique one that is otherwise identical.

## `mongo-is-simple-collation-moved`

```ts
// Before
import { isSimpleCollation } from '@prisma/orm-family-mongo/family/schema-verify';
// After
import { isSimpleCollation } from '@prisma/orm-family-mongo/contract';
```
