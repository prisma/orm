---
type: ADR
title: "MongoDB migration operation model: data-driven commands and checks"
description: "A MongoDB migration operation is data with a precheck, a step to run and a postcheck, built from serializable commands and filters, not a class with behavior. A BSON value that JSON cannot hold is stored as Extended JSON, and the operation says so. A validator that the planner adds or changes first checks the documents. Rewrites of documents are classed by their effect. MongoDB has no transaction for a migration, so the planner refuses swaps and chains, and asks for two changes. Before the runner skips an operation, it waits until the listed indexes that it creates are finished."
x-belongs-to: "/design/subjects/migrations.md"
---

# ADR 188 — MongoDB migration operation model: data-driven commands and checks

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

> **Update — 2026-10:** document rewrites the planner writes for `--rename` and `--delete` statements are classed by their effect, not as `data`. See § DML operations and unified check shape.

## Grounding example

The migration planner has compared two contracts and determined that a unique ascending index on `users.email` needs to be created. It needs to produce an operation that the runner can execute.

But the operation isn't just "create this index." Three things must happen:

1. **Before** mutating: verify the index doesn't already exist (to avoid errors on re-run)
2. **Execute**: create the index
3. **After** mutating: verify the unique index now exists (to confirm success)

These three concerns — precheck, execute, postcheck — must be captured as data that can be persisted to a JSON file (`ops.json`), loaded later by a generic runner, and executed without the runner knowing anything about indexes specifically, apart from [how MongoDB reports their collation](#checks) and that it [lists them before they are finished](#an-index-is-in-the-list-before-it-is-finished). About validators, it knows one thing: [an operation may not remove a condition that somebody added](#a-validator-change-is-about-the-whole-validator).

Here is what the operation looks like:

```ts
const op: MongoMigrationPlanOperation = {
  id: 'index.users.create(email_1)',
  label: 'Create index email_1 on users (email:1)',
  operationClass: 'additive',
  precheck: [
    {
      description: 'no index named email_1 exists on users',
      source: new ListIndexesCommand('users'),
      filter: MongoFieldFilter.eq('name', 'email_1'),
      expect: 'notExists',
    },
  ],
  execute: [
    {
      description: 'create index',
      command: new CreateIndexCommand('users', [{ field: 'email', direction: 1 }], {
        unique: true,
        name: 'email_1',
      }),
    },
  ],
  postcheck: [
    {
      description: 'index email_1 exists on users',
      source: new ListIndexesCommand('users'),
      filter: MongoAndExpr.of([
        MongoFieldFilter.eq('name', 'email_1'),
        MongoFieldFilter.eq('key', { email: 1 }),
        MongoFieldFilter.eq('unique', true),
      ]),
      expect: 'exists',
    },
  ],
};
```

Every piece — `CreateIndexCommand`, `ListIndexesCommand`, `MongoFieldFilter`, `MongoAndExpr` — is a frozen AST node with plain-property fields. The runner doesn't need to know this is an index operation, with two exceptions: a check on `listIndexes` gets [a reading of its own](#checks), and an index [has to be finished](#an-index-is-in-the-list-before-it-is-finished) before its operation is skipped. It runs the same three-phase loop for every operation: evaluate prechecks, dispatch execute commands, evaluate postchecks.

## Decision

Each migration operation is a **data envelope** with three phases — `precheck[]`, `execute[]`, `postcheck[]` — rather than a behavioral class with per-operation visitor dispatch. The phases are composed from existing AST primitives (DDL commands, inspection commands, filter expressions) that serialize naturally to JSON. The envelope carries no behavior of its own; the semantic richness lives in the commands and expressions inside it.

```text
Planner                                              Runner
   │                                                    │
   ▼                                                    ▼
Operation (live AST objects)                      Load ops.json
   │                                                    │
   ▼                                                    ▼
JSON.stringify ──────▶ ops.json ──────▶ deserialize (rehydrate)
                                                        │
                                                        ▼
                                              Operation (live AST objects)
                                                        │
                                              ┌─────────┼──────────┐
                                              ▼         ▼          ▼
                                          precheck   execute   postcheck
```

## The envelope

The envelope is a plain interface — no `kind` discriminant, no visitor, no class hierarchy:

```ts
interface MongoMigrationPlanOperation extends MigrationPlanOperation {
  readonly precheck: readonly MongoMigrationCheck[];
  readonly execute: readonly MongoMigrationStep[];
  readonly postcheck: readonly MongoMigrationCheck[];
}
```

The three base fields (`id`, `label`, `operationClass`) satisfy the framework's `MigrationPlanOperation` interface, so the CLI and migration tooling can work with these operations without knowing they're Mongo-specific.

### Execute steps

Each step wraps a DDL command AST node:

```ts
interface MongoMigrationStep {
  readonly description: string;
  readonly command: AnyMongoDdlCommand;
}
```

The command vocabulary is `CreateIndexCommand`, `DropIndexCommand`, `CreateCollectionCommand`, `DropCollectionCommand`, and `CollModCommand`. All follow the same `MongoAstNode` pattern: frozen, `kind`-discriminated, `accept(visitor)` for dispatch. Adding a new command means one new class and one new case in the command executor — not a new operation type.

### Checks

Each check composes three pieces:

```ts
interface MongoMigrationCheck {
  readonly description: string;
  readonly source: AnyMongoInspectionCommand | MongoQueryPlan;
  readonly filter: MongoFilterExpr;
  readonly expect: 'exists' | 'notExists';
}
```

- **`source`** — an inspection command (`ListIndexesCommand`, `ListCollectionsCommand`) that queries the database and returns result documents, or an aggregate over a collection's documents (a read-only `MongoQueryPlan`), which the runner reads through the adapter and driver, as it reads a DML check.
- **`filter`** — a `MongoFilterExpr` applied client-side to the results. This reuses the existing filter expression AST from `@internal/mongo-query-ast` — the same `$eq`, `$and`, `$or`, `$not`, `$exists`, `$gt`, `$in` vocabulary used in query `$match` stages. We reuse it because it's already built, tested, serializable, and familiar to anyone who knows MongoDB query syntax.
- **`expect`** — `'exists'` means at least one result matches; `'notExists'` means none match.

This gives checks the same expressive power as MongoDB query filters, without inventing a separate vocabulary.

Conditions on an index's `collation` are not read literally. An index created without a collation gets its collection's default collation, and `listIndexes` reports that collation for it. For an index with the `simple` collation it reports none. For example, a `createIndex` without a collation has this condition in its postcheck:

```ts
MongoExistsExpr.notExists('collation')
```

In a collection with a default collation, MongoDB reports one for the new index, so read literally the condition would fail after a correct create. The runner answers it by what the index means. When the answer depends on it, the runner reads the collection's default collation from `listCollections`:

| Collection's default collation | Collation reported for the index | `collation` exists | `collation.locale` is `simple` |
| --- | --- | --- | --- |
| Not set | None | No | Yes |
| Not set | Set | Yes | No |
| Set | The collection's | No | No |
| Set | None | Yes | Yes |
| Set | Another one | Yes | No |

Every other comparison, such as `collation.locale` with `'en'` or `collation.strength` with `2`, uses what MongoDB reports. `exists` on `collation.locale` holds when MongoDB reports a collation, and also for a `simple` index in a collection with a default collation, the fourth row.

The rule is in the runner and not in the stored check, so it also holds for hand-written migrations and for those written before the rule existed. The alternative was to write the collection's collation into each `createIndex`, which would not have helped either of these. It also changes what an older migration does in one case: a `dropIndex` whose options name no collation used to accept a `simple` index in a collection with a default collation, and now stops with `MIGRATION.PRECHECK_FAILED`. A `dropIndex` without options checks only the name and the keys, so nothing changes for it.

`db verify`, and the planner when it starts from a database, read an index's collation the same way ([ADR 317](ADR%20317%20-%20MongoDB%20indexes%20carry%20their%20names.md#schemas-read-from-a-database)).

### A validator change can check the documents

A validator change is a `collMod`. Left alone, MongoDB applies it over documents that no longer fit, and each of them then fails its next update. So a validator change can check the documents first, with the option `checkDocuments: true`. On `setValidation` it sits in the options, beside `validationLevel` and `validationAction`: `setValidation(collection, schema, { checkDocuments: true })`. `collMod(collection, options, meta)` passes its second argument to MongoDB's `collMod` command unchanged, so the option sits in the third, the meta, beside `id` and `label`: `collMod(collection, { validator }, { checkDocuments: true })`. A `collMod` whose options set no validator has nothing to check the documents against, so `checkDocuments: true` on it is refused with `MIGRATION.INVALID_OPERATION_ENTRY` when the operation is built. The option adds a precheck that aggregates over the collection:

```ts
{ $match: { $nor: [{ $jsonSchema: schema }] } }, { $limit: 1 }
```

It passes when nothing matches. When a document matches, the runner counts them and stops with `MIGRATION.PRECHECK_FAILED`, naming what the change touches, one `_id`, and the `mongosh` query that finds the rest. The planner writes `checkDocuments: true` for every validator it adds or changes. The check stays a DDL check: the operation is still a `collMod`, and its postcheck still lets a re-run skip it once the validator is set. On `setValidation`, which has no checks of its own, `checkDocuments: true` borrows `collMod`'s, so it also adds the precheck that the collection exists and the postcheck that the validator is applied. The document check needs both: it reads a collection that must exist, and once the validator is set a re-run must skip the operation, rather than check documents that later operations of the same migration may have changed. Without the option, `setValidation` is as before: no checks, so it runs on every apply.

`createCollection` has a precheck that the collection does not exist and a postcheck that it exists with the options the call sets: the whole validator, so one that adds a predicate to the `$jsonSchema` is not taken as created, validation level and action, cap, size and maximum, and the fields the call gives of its time-series spec, collation, clustered index and change stream images, since MongoDB completes those with defaults. The entry's `type` must be `collection`, or `timeseries` for a time-series create, so a view of that name is not taken as created. An option the call does not set, or sets to a default MongoDB does not report (`capped: false`, the `simple` collation, change stream images turned off, an empty validator), must be absent, and so must the options a create never sets, such as `viewOn` and `expireAfterSeconds`. Values MongoDB rewrites are compared as it reports them: a `max` of zero or less as its own limit, and a fractional `size` as the whole number. That rule lives in the MongoDB family (`reported-collection-options.ts`), and the schema verifier reads the contract's options through it too. When the precheck stops a create, the failure says to drop the collection if it holds nothing to keep, or to give it the create's options so the creation is skipped. The runner reads the postcheck first, so a re-run after a later operation stops skips the creation it made, while a collection made another way, such as one with no validator, still stops at the precheck instead of being taken as created. The postcheck compares the collection's current options, not a record that the create ran, so a migration that changes those options after creating the collection cannot skip the create on a re-run. Planned migrations never do this; a hand-written `migration.ts` should give the final options in the `createCollection` call.

Each operation of a migration is self-contained: its precheck, execute and postcheck are about that operation only. The document check belongs to the operation that adds or changes the validator, and no other operation carries it. It runs after the plan's rewrites, so it checks the documents those rewrites produced. A migration that stops at it leaves its earlier operations applied, as any MongoDB migration that stops part way does: an index drop stays dropped, and documents a rewrite changed stay changed, so they may fail their updates under the validator still in place until the migration finishes. Their postchecks let a re-run skip them, and the re-run finishes the migration once the documents fit. To apply a validator over documents that do not fit, under `db migrate`, set `checkDocuments: false` on its validator change in `migration.ts`.

### A validator change is about the whole validator

A validator is a query. Beside the `$jsonSchema` from the contract, it can hold conditions that somebody added by hand, such as an `$expr`, and the database may have the only copy. MongoDB replaces the whole validator with each `collMod`.

**The postcheck of a `collMod` compares the whole validator,** as the one of `createCollection` does. A validator with our `$jsonSchema` and an `$expr` beside it is not what the operation sets, so [the operation may not be skipped](../../design/subjects/migrations/running.md#every-operation-is-checked-before-and-after). A `collMod` that `8.0.1` wrote compares only the `$jsonSchema`. It keeps that check, and its hash.

**`db migrate` stops right before an operation that would remove such a condition,** with `MIGRATION.PRECHECK_FAILED`. An operation that sets the condition to the same value goes on. The runner makes this check itself and doesn't read it from `ops.json`, so it also holds for migrations that `8.0.1` wrote. Operations that `db update` plans from the contract go on, and the planner warns, because the purpose of `db update` is to make the database match the contract.

**The runner goes on over a condition that the same run added,** if the validator didn't hold it before. Otherwise a new database could not pass a history that sets a condition in one migration and drops it in a later one. A condition that the database held before the run stays protected, also when an earlier operation of the run sets it to the same value.

### An index is in the list before it is finished

To create an index, MongoDB reads every document of the collection. It calls this the build of the index. `listIndexes` lists the index from the beginning. If a document doesn't fit, for example because two hold the same value of a unique index, MongoDB removes the index again. It also goes on when the client that asked for the index is gone.

So when a run of `db migrate` is interrupted while MongoDB creates an index, the next run finds the index in the list, and the postcheck of `createIndex` holds. If the run then skipped the operation, it would sign a database whose index can still disappear. Yet [the postchecks of an operation may all pass beforehand only if its full effect is there](../../design/subjects/migrations/running.md#every-operation-is-checked-before-and-after). Therefore an index counts as there only once MongoDB has finished it. A sharded cluster spreads a collection over several servers, the shards: there, no shard may still be creating it.

**The runner waits.** When all postchecks of an operation hold, the runner sends its `createIndex` commands again. MongoDB answers such a command at once if the index is finished, and otherwise when it has finished or removed it. The runner then evaluates the postchecks once more, and skips the operation only if they still hold.

- It sends no other command, and none for an index that isn't in the list, because the operation may have dropped that one again itself. So the postcheck of an operation written by hand has to name every index that the operation keeps.
- MongoDB can refuse the command, because the user lacks the permission `createIndex`, or because the index has an option that the command doesn't name, such as `hidden`. Then the run goes on if the index is finished, and stops if it isn't.
- At the end of a run, the runner compares the schema with the contract. If the only differences are indexes that MongoDB is still creating, which no operation of this run creates, it reads the schema again until each is finished or gone. If one is gone, and nothing else differs except indexes that are still unfinished, the run fails with `MIGRATION.EXECUTION_FAILED`, because the wait has failed and neither the contract nor the migration is wrong. If the run stopped there, the operations of its last migration would have run without being recorded, and the next run would repeat those without a check.
- This is a rule of the runner and not part of the checks in `ops.json`, so it also holds for migrations written before it.

**The other commands read the state of each index,** because `listIndexes` doesn't say it. The aggregation stage `$collStats` does, and every shard that holds part of the collection answers it. An unfinished index is a difference from the contract, with the effect that the [control policy](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md) of its collection gives any difference. In a collection that Prisma manages, `db verify` reports it and `db sign` refuses, and both advise to wait. `db init` and `db update` plan a `createIndex`, for which the runner then waits. In the schema, the index has `building: true`. If the contract doesn't have the index, or has it under another name, it is treated like a finished one, so that `db update` can drop it.

**This needs the permission `collStats`.** MongoDB's built-in roles `read` and `readWrite` include it. Without it, a command that finds an index beside the one on `_id` refuses with `CONTRACT.INDEX_STATE_READ_FAILED`, also when every index is finished, because it can't know that. A run with operations asks before its first one on the user's collections. Prisma's own collections are brought up to date before that.

### DML operations and unified check shape

The envelope described above covers DDL operations — creating indexes, modifying collections. DML operations, which read and write documents (backfills, field renames and removals, seed inserts), use the same three-phase envelope but carry different payloads. A data transform is a DML operation built with `dataTransform`.

```ts
interface MongoDmlOperation extends MigrationPlanOperation {
  readonly operationClass: MigrationOperationClass;
  readonly name: string;
  readonly precheck: readonly MongoDmlCheck[];
  readonly run: readonly MongoQueryPlan[];
  readonly postcheck: readonly MongoDmlCheck[];
}
```

A transform built with `dataTransform`, whether a user writes it or the planner scaffolds it with a placeholder, has `operationClass: 'data'`. The `renameField` and `unsetField` rewrites carry the class of their effect, whoever writes them, as every other operation does: `renameField` is `widening` and `unsetField` is `destructive`. So `db update`, which does not allow `data`, can run a rename. The runner and the serializer tell a DML operation from a DDL operation by its shape (`run` against `execute`), not by its class. The `run` array contains `MongoQueryPlan` objects — aggregation pipelines or raw commands (`rawUpdateMany`, `rawInsertOne`, etc.) — rather than DDL commands. The `precheck` and `postcheck` arrays contain `MongoDmlCheck` objects instead of `MongoMigrationCheck`.

`MongoDmlCheck` has the same four-field shape as `MongoMigrationCheck`:

```ts
interface MongoDmlCheck {
  readonly description: string;
  readonly source: MongoQueryPlan;
  readonly filter: MongoFilterExpr;
  readonly expect: 'exists' | 'notExists';
}
```

`MongoDmlCheck` is a subset of `MongoMigrationCheck`: its `source` is only a `MongoQueryPlan` (an aggregation or raw command), while a DDL check's source is an inspection command or a `MongoQueryPlan`. So every DML check is also a valid DDL check, but not the other way round. Both use `MongoFilterExpr` for `filter` and `'exists' | 'notExists'` for `expect`. Both are evaluated the same way in the runner — run the source query, apply the filter client-side with `FilterEvaluator`, check against the expectation. Only a check on `listIndexes` goes through `IndexFilterEvaluator`, which adds the rule for collations [above](#checks).

The two sources need different executors: an inspection command dispatches through `MongoInspectionCommandVisitor`, and a `MongoQueryPlan` through `MongoAdapter.lower()` → `MongoDriver.execute()`. The runner tells them apart with `isInspectionCheckSource`, by the inspection command's `kind` (`listIndexes` or `listCollections`); a `MongoQueryPlan` has no `kind`. The serializer reads a check's source the same way: a source with a `kind` is an inspection command, and its deserializer refuses a kind it does not know. A DML check needs no test, since its source is always a `MongoQueryPlan`. The types are kept concrete rather than collapsed into a generic `MigrationCheck<TSource>`, so that a DML operation's type says its checks never use an inspection command.

#### One factory derives both precheck and postcheck

The `dataTransform` factory takes a single `check` configuration and produces both precheck and postcheck arrays by flipping `expect`:

```ts
dataTransform('backfill-status', {
  check: {
    source: () => agg.from('users').match((f) => f.status.exists(false)).limit(1),
    expect: 'exists',
  },
  run: () => raw.collection('users')
    .updateMany({ status: { $exists: false } }, { $set: { status: 'active' } }),
})
```

The factory resolves this into a precheck with `expect: 'exists'` (violations found — run the transform) and a postcheck with `expect: 'notExists'` (no violations remain — transform succeeded). This gives idempotency and verification from a single check specification. Omitting `check` entirely produces empty arrays — always run, no idempotency guard.

#### The planner writes the check of a transform it scaffolds

For `--convert` and `--backfill`, the planner knows which documents still need the change, so it writes the check and the filter and leaves only the update to the user. For `--convert User.age` from `String` to `Int`, the filter selects the documents whose `age` holds a value of another type than `int`, read with `$expr` so that a list is read as one value:

```ts
dataTransform('User.age', {
  check: {
    source: () =>
      rawAggregate('users', [
        { $match: { $expr: { $not: { $in: [{ $type: '$age' }, ['missing', 'null', 'int']] } } } },
        { $limit: 1 },
      ]),
  },
  run: () =>
    rawUpdateMany(
      'users',
      { $expr: { $not: { $in: [{ $type: '$age' }, ['missing', 'null', 'int']] } } },
      placeholder('User.age:update'),
      { bypassDocumentValidation: true },
    ),
})
```

`rawAggregate` and `rawUpdateMany` exist beside `mongoRaw(...)` because a migration needs what `mongoRaw` does not give: they address a collection by its stored name rather than through a root of the contract, need no execution context, and both can skip document validation. `rawAggregate(collection, pipeline, { bypassDocumentValidation: true })` takes the option as `rawUpdateMany` does, for a pipeline that writes with `$merge` or `$out`. The user replaces the placeholder with an update document, such as `{ $set: { age: 0 } }`, or an aggregation pipeline, such as `[{ $set: { age: { $toInt: '$age' } } }]`, which can read the document's own values; `rawUpdateMany` takes either. The run skips document validation because the collection still has the old validator, which rejects the new shape. Until the update is filled, the planner's call yields an unfilled placeholder operation, so the rest of the plan still lists. The planner's own rewrites are DML operations of the same envelope, classed by their effect like `renameField`. `castField({ collection, field, from, to, list?, filter? })` casts only values of the types in `from`, so a value of any other type is left for the validator change's document check to name. It takes its class from `from` and `to`: it is `widening` when `$convert` keeps every value of every type in `from`, as from `int` to `long`, and `destructive` otherwise. `fillField({ collection, field, value, filter? })` sets the field only where it is missing or `null`, so it is always `widening`.

#### Operations say what they are

The runner needs to know what some operations are: which field a cast changes and to what type, and which field a fill sets. The factories new to these plans write that into the operation, and so into `ops.json`, as `meta`, as SQL steps carry `meta`:

```ts
{ meta: { rewrite: { kind: 'cast', collection: 'users', field: 'age', to: 'int' } } }
{ meta: { rewrite: { kind: 'fill', collection: 'users', field: 'plan' } } }
```

This `meta` is unrelated to the third argument of `collMod(collection, options, meta)`, which sets the operation's `id`, `label`, `operationClass` and `checkDocuments` when it is built and is not written as `meta`. `castField` and `fillField` write `rewrite`, whose `kind` is the kind the planner's rewrite refusals use. The runner reads these, rather than working the facts out of the operation's pipelines. A data transform is known by its class, `data`. `renameField` and `unsetField` write no `meta`, so committed migrations that hold them emit the same `ops.json`; the runner still reads their `$rename` and `$unset`.

#### Rewrites below the top level

Value objects and embedded models live inside a document's fields, and enum values and discriminator values live in fields at any depth. The planner rewrites them with operations that take SQL's names and shape, with the root field in the column's place:

```ts
renameStoredKey({ collection: 'users', field: 'addresses', path: '$[*].street', to: 'line1' })
removeStoredKey({ collection: 'users', field: 'addresses', path: '$[*].street' })
fillStoredKey({ collection: 'users', field: 'home', path: '$.zip', value: { $literal: '' } })
replaceStoredValue({ collection: 'tasks', field: 'status', from: 'open', to: { $literal: 'active' } })
removeStoredValue({ collection: 'tasks', field: 'tags', value: 'old' })
deleteDocuments({ collection: 'tasks', filter: { type: 'bug' } })
```

`path` is a JSONPath in SQL's grammar: member names and wildcards from `$`, ending at a key. A wildcard selects the elements of a list. Each key, value and fill operation is one `updateMany` whose update is a pipeline built from one walk of the path. The same walk builds its filter, precheck and postcheck. Every step leaves a missing or `null` value, or a value of another shape, as it is, and a list step uses `$map`, so a missing list is not turned into `null`. Filters read lists with `$expr` and `$anyElementTrue`, not dot paths, since a dot path matches across different elements. Every constant is wrapped in `$literal`. A pipeline is used rather than `arrayFilters` because `$rename` takes no positional operators, and one pipeline expresses a conditional rename, fill or removal per element at any depth. Every rewrite skips document validation, as `renameField` does, and takes an optional `filter` that limits it to one variant's documents.

`renameStoredKey`, `fillStoredKey` and `replaceStoredValue` are `widening`. `removeStoredKey`, `removeStoredValue` and `deleteDocuments` are `destructive`. Each key and value operation writes `meta.rewrite` with its kind, collection, field and path, as `castField` does. `removeStoredValue` with `required: true` gets a precheck that no document holds the value outside a list, and its `meta.rewrite` carries the value and the enum value, so the runner counts the documents and names the edit that keeps them. A rename's precheck stops when an object holds both keys. Each postcheck holds once no document needs the rewrite, so a re-run skips it.

The planner refuses a plan in which one operation writes a field, key or value that another operation of the same plan reads. One check over the ordered rewrites enforces it. It covers chains and swaps of field renames, key renames and enum value replacements, a fill of a field or key that a rename moves away, a rename onto a stored name whose field the plan removes, and variant changes where one operation frees a discriminator value another takes. Operations whose filters select different values of a discriminator field the plan does not change act on different documents, so they never meet. The planner, which builds each operation, tells the check what the operation empties, what it writes and which discriminator values its filter selects. SQL plans swaps and chains through a temporary value in one transaction. MongoDB applies a migration's operations one at a time, without a transaction, and a re-run after a later operation stops runs again every operation whose postcheck does not hold. In a swap of `a` and `b`, the first replacement moves `a` away and a later one writes `a` back. The first replacement's postcheck, that no document holds `a`, fails both before the swap starts and after it finishes, so it cannot tell them apart, and a re-run would apply it a second time. A chain run in the other order is wrong on the first run: a rename of `a` to `b` followed by one of `b` to `c` moves the values of `a` on into `c`. Recording which operations finished would break the rule that each operation is self-contained, so the planner refuses these plans and says to make the change as two changes to the contract, each applied before the next. The planner's fixed order of the rewrites puts an operation whose filter reads a discriminator after any operation that writes what its filter reads and before any that empties it. The same check refuses a plan in which that order does not hold.

#### The order of a plan, and the writes that skip validation

The planner orders a plan's operations by kind, not by collection: collection renames, collection creates, index drops, document rewrites, index creates, validator changes, option changes, collection drops. The order stands in for dependencies the plan does not model. Within one collection it holds them: the collection exists before it is written, the rewrites run under the old validator, and the validator change then checks every document. A write skips validation only when a later operation in the same plan replaces the validator it skips, as the rewrites do.

A hand-written move of one model's documents to another collection, which the refusals of a shared collection describe, is a `dataTransform` whose `run` copies with `rawAggregate(from, [{ $match }, …, { $merge: { into: to } }])`, followed by `deleteDocuments`. A `$merge` stage cannot write into a time-series collection, and an `$out` stage replaces everything the collection holds, so a move into a time-series collection copies with `rawAggregate(to, [{ $unionWith: { coll: from, pipeline: [{ $match }, …] } }, …, { $out: to }])`: it reads what the target holds, adds the moved documents, and writes them all back, with one `$unionWith` stage and one `deleteDocuments` for each group of models. An aggregate on a time-series collection reads every collection with that collection's collation, `$unionWith` sources included, and cannot be given another. So each of those `deleteDocuments` calls gives the time-series collection's collation, `{ locale: 'simple' }` when it has none, and the delete and its postcheck then select the documents the copy took, whatever collation the source has. `deleteDocuments` takes `collation` beside `collection` and `filter`, and `ops.json` stores it on the delete and on its postcheck's aggregate only when it is given. A `$merge` copy reads its source with the source's own collation, as a delete without one does. A rename of a collection into a time-series one copies the whole source with `{ $unionWith: from }` and then drops it. It depends on four things: it comes after the operation that brings the target into being (its `createCollection`, or the `renameCollection` of another collection to its name), and after the rename of the source when the plan renames it; it comes before every other operation on the source, whose rewrites change the documents it reads; it comes before the target's validator change, which checks the moved documents; and it comes before the target's rewrites. A rewrite of another model's documents must not reach the moved documents, and the rewrite check refuses one that would, since every rewrite, field renames included, counts the models the destination stores in the collection. A rewrite of the moving model's own documents in the target must reach them, and does. Each moving model gets its own copy when the stored names or discriminator value its documents need differ from the others'. The copy skips validation when the target has a validator when it runs and the plan replaces or removes it later. A move has no checks, so it runs again on every apply: documents of the moving model written to the source after a stop are copied without validation on the re-run, after a validator change that already ran, and a moving document with the same `_id` as one in the target is merged into it. The copy and the delete are two operations with no transaction, so the delete also removes a document of the moving model written to the source between them, which was not copied. The route says both: stop writes to the source until the apply succeeds, re-runs included, and check first that no `_id` is in both collections. The time-series form has its own re-run precautions. Its `$out` replaces the target only when the whole pipeline succeeds, and a time-series collection does not enforce a unique `_id`, so a re-run after the copy and before the delete or the drop has finished adds the documents still in the source a second time, and a delete by `_id` in the target can remove a document it already held. So the route says to finish the delete or the drop by hand before running again, and not to delete from the target instead. MongoDB can keep running an `$out` after its connection drops, so before the user counts the target to tell whether an interrupted copy finished, the runner says to check that it has ended.

#### DML execution

DML `run` commands execute via `MongoAdapter.lower()` → `MongoDriver.execute()` — the same adapter+driver transport used for runtime queries. No bespoke DML executor is needed; the adapter lowers each `MongoQueryPlan` to a wire command, and the driver executes it against the database.

#### Relationship to the generic envelope

Both DDL and DML operations are specializations of the generic three-phase migration operation envelope described in [ADR 191](ADR%20191%20-%20Generic%20three-phase%20migration%20operation%20envelope.md). The DDL variant fills the phases with inspection commands, DDL commands, and `MongoMigrationCheck`; the DML variant fills them with query plans and `MongoDmlCheck`. The runner processes both through the same three-phase loop.

## Serialization

Because all AST nodes are frozen plain-property objects, `JSON.stringify` produces the persisted format directly, except for the [BSON values](#bson-values) in their documents. For example, the precheck from the grounding example serializes as:

```json
{
  "description": "index does not already exist",
  "source": { "kind": "listIndexes", "collection": "users" },
  "filter": { "kind": "field", "field": "key", "op": "$eq", "value": { "email": 1 } },
  "expect": "notExists"
}
```

The execute and postcheck phases follow the same pattern — each AST node serializes to a `kind`-discriminated JSON object.

On the deserialization side, the runner walks the JSON, matches `kind` discriminants, validates structure with Arktype schemas, and reconstructs live class instances. A `CreateIndexCommand` deserialized from JSON has the same `accept(visitor)` method and frozen properties as one constructed in code. This means the command executor, CLI formatter, or any future consumer can work with rehydrated operations as with planner-produced ones, apart from the BSON values in their documents, which only a rehydrated operation holds as they are.

### BSON values

The documents in an operation can hold BSON values, in a query of the typed query builder only in its field filters and literals. JSON has no date, no ObjectId and no 64-bit integer. So a value that JSON cannot hold exactly is stored as [MongoDB Extended JSON v2](https://www.mongodb.com/docs/manual/reference/mongodb-extended-json/), and the operation says so in `valueFormat`:

```json
{
  "id": "data_transform.close-old-orders",
  "valueFormat": "extendedJson",
  "run": [{ "command": { "kind": "rawUpdateMany", "filter": { "at": { "$lt": { "$date": "2020-01-01T00:00:00Z" } } }, "...": "..." } }],
  "...": "..."
}
```

- **Without `valueFormat`, a document goes to MongoDB as it is,** also one with a `$date` key. MongoDB would store that as a subdocument, so a release that does not know Extended JSON has to be stopped, and the field does that: a reader refuses a field it does not know.
- **One value has one stored form, and the reader accepts no other,** because the migration hash is taken from the text. A number that JSON holds, so not `-0`, `NaN` or an infinity, stays a JSON number. So a migration whose values JSON holds exactly keeps its hash. (One exception: when a check reads with the typed query builder, running the `migration.ts` again writes another hash once, because the `resultShape` of the query is no longer stored.) A date is written so that a reviewer can read it.
- **A value that would lose its meaning is refused when `migration.ts` runs,** and never replaced by another: `undefined`, for example, or Extended JSON written by hand. (In an operation that has `valueFormat` already, Extended JSON is taken for a stored value, and refused only if it is not in the one form.) For the same reason Prisma writes no validator for a collection that has a field whose stored name is a key of Extended JSON, such as `$date`, because the validator would hold that key.

This form becomes final when MongoDB is Generally Available ([ADR 331](ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md#what-only-a-family-or-target-below-ga-writes)).

## Composability

Because operations are composed from a small set of serializable primitives, anything that can assemble those primitives can produce a valid operation. The planner does this automatically by diffing contracts. But the same primitives are available to other producers:

- **Hand-authored migrations** — a user could assemble an operation from the same building blocks the planner uses. The framework serializes it to `ops.json` and the runner executes it. If it holds a BSON value that JSON cannot hold, the user passes it to `encodeBsonValues` first.
- **Extension packs** — a target-specific extension could contribute new command kinds (e.g. `CreateSearchIndexCommand`). As long as the command executor and deserializer handle the new `kind`, existing operations continue to work.

## Alternatives considered

### Behavioral operation classes

An earlier design had each migration operation as its own class (`CreateIndexOp`, `DropIndexOp`) with a visitor interface. The runner would call `op.accept(executor)` and dispatch to a per-operation handler. We chose the data-driven envelope instead because:

- **The commands already carry the semantics.** A `CreateIndexCommand` fully describes what to do. Wrapping it in a `CreateIndexOp` duplicates the structure.
- **Checks become inspectable data.** In the behavioral design, pre/postchecks were runtime logic inside the visitor — invisible in the plan file and untestable in isolation. The data-driven design makes them part of the serialized plan.
- **The runner stays generic.** It runs the same three-phase loop for every operation. No visitor, no per-operation dispatch. Only three things are known to it: [how MongoDB reports the collation of an index](#checks), that it [lists an index before it is finished](#an-index-is-in-the-list-before-it-is-finished), and that [a validator can hold a condition which no operation may remove unseen](#a-validator-change-is-about-the-whole-validator).
- **Adding a new DDL command is cheap.** One new class and one new case in the command executor — not a new operation class, visitor method, union member, and deserializer branch.

### Purpose-built check vocabulary

We could have invented check-specific types: `{ kind: 'indexExists', collection: 'users', keys: { email: 1 } }`. We chose `MongoFilterExpr` instead because:

- **Already exists.** A shared vocabulary for all databases (`tableExists`, `indexCovers`, …) was designed too, and no target used it. The filter expression AST is fully defined, tested, and serializable.
- **Familiar.** The same expressions appear in MongoDB queries (`$match`, `find()`).
- **Expressive.** `$eq`, `$gt`, `$in`, `$and`, `$or`, `$not`, `$exists` — far richer than any purpose-built vocabulary we would realistically build.

The trade-off is a client-side filter evaluator, which is straightforward and also useful for testing and dry-run simulation.

### Embedding display strings in the plan

We could add a `displayCommands: string[]` field to each operation, populated by the planner. This would couple plan data to CLI presentation and bloat the persisted format. Instead, the CLI uses a visitor-based formatter that produces display strings from the live DDL command objects after rehydration.

### Another treatment of an unfinished index

- **Stop while an index is unfinished, and don't wait.** The user could only wait and run the command again, and the next run repeats the operations of the migration that stopped which have no check. The same happens if somebody interrupts a run that waits, while MongoDB goes on creating the index.
- **Take every index as finished if the permission `collStats` is missing.** Nobody would know that a database was signed without this check.
- **Read the state with the option `includeBuildUUIDs` of `listIndexes`, which needs no further permission.** In a sharded cluster only one shard answers: while the other of two was still creating the index, the option reported it as finished (MongoDB 8.0.40 and 9.0.9). A standalone server marks nothing, and MongoDB's manual doesn't describe the option.
- **Leave an unfinished index out of the schema.** `db update` would then not see one that the contract doesn't have, and would not drop it.

### Another stored form for BSON values

- **Canonical Extended JSON for every value, numbers too,** as a `Bson` value in `contract.json` has it. Every number would become `{ "$numberInt": "1" }`, which is hard to review, and every existing `migration.ts` with a number in a document would write another hash when it is run again.
- **Relaxed Extended JSON as MongoDB defines it.** It writes a `Long` as a plain number, so the type is lost.
- **No field that marks it, and a guess from the keys.** A migration stored without the field can hold a document with a `$date` key that MongoDB is to store as it is.
