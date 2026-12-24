---
changes:
  - id: mongo-prepare-indexes
    summary: |
      A source of a Prisma 8 MongoDB schema calls `prepareIndexes(definition, codecLookup, dataTypes)`, from `@prisma/orm-family-mongo/contract-ts/contract-builder`, before `buildMongoContractFromDefinition`. It names indexes, gives each relation that needs one an index, and merges redundant indexes, as Prisma 8 PSL and TypeScript do. It replaces `nameIndexes` and `mergeRedundantIndexes`, which are no longer exported, with their type `MergedIndexes`.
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

On MongoDB, a relation written with its join fields now gets an index on them, such as `authorId_1`, unless another index serves it. The step that adds it runs before the builder.

**A source that reads a Prisma 8 schema, or a language of its own for one,** calls `prepareIndexes`:

```ts
// Before
const named = nameIndexes(definition);
const { definition: merged, removedIndexes } = mergeRedundantIndexes(named, codecLookup, dataTypes);
const built = buildMongoContractFromDefinition(merged, codecLookup, dataTypes);

// After
const prepared = prepareIndexes(definition, codecLookup, dataTypes);
const built = buildMongoContractFromDefinition(prepared.definition, codecLookup, dataTypes);
```

- Refuse the schema when `prepared.relationRefusals` is not empty, also when `built.ok` is true. Each entry is a relation whose index needs a name that an index not serving it has. `key` names the relation and `takenBy` the index.
- `prepared.removedIndexes` is what `mergeRedundantIndexes` returned under that name.
- To let the schema say `index: true` or `index: false` on a relation, set `index` on the relation in the definition, whose type is then `AuthoredContractDefinition`. The builder does not take that type; `prepareIndexes` returns the `ContractDefinition` it takes.

**A source that describes a database as it is,** as the Prisma 6 reader does, does not call it, because the contract would then have indexes the database lacks. Pass the definition to the builder, and set `options.name` on each index yourself. The builder throws for an index without a name. If such a source called `nameIndexes` or `mergeRedundantIndexes`, it now names its indexes and leaves out repeated ones itself.

## `mongo-is-simple-collation-moved`

```ts
// Before
import { isSimpleCollation } from '@prisma/orm-family-mongo/family/schema-verify';
// After
import { isSimpleCollation } from '@prisma/orm-family-mongo/contract';
```
