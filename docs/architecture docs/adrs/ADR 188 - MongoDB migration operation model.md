# ADR 188 — MongoDB migration operation model: data-driven commands and checks

> **Update — 2026-10:** document rewrites the planner writes for `--rename` and `--delete` statements are classed by their effect, not as `data`. See § DML operations and unified check shape.

## Grounding example

The migration planner has compared two contracts and determined that a unique ascending index on `users.email` needs to be created. It needs to produce an operation that the runner can execute.

But the operation isn't just "create this index." Three things must happen:

1. **Before** mutating: verify the index doesn't already exist (to avoid errors on re-run)
2. **Execute**: create the index
3. **After** mutating: verify the unique index now exists (to confirm success)

These three concerns — precheck, execute, postcheck — must be captured as data that can be persisted to a JSON file (`ops.json`), loaded later by a generic runner, and executed without the runner knowing anything about indexes specifically. There are two exceptions, both because of how MongoDB lists indexes: [how it reports their collation](#checks), and that it [lists an index before it is finished](#an-index-that-is-still-being-built).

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

Every piece — `CreateIndexCommand`, `ListIndexesCommand`, `MongoFieldFilter`, `MongoAndExpr` — is a frozen AST node with plain-property fields. The runner runs the same three-phase loop for every operation, whatever its commands do: evaluate prechecks, dispatch execute commands, evaluate postchecks. When an operation's postchecks already hold before the loop starts, the operation ran earlier, and the runner skips it. The two exceptions fit around this loop. Wherever the runner evaluates a check on `listIndexes`, it reads the collation of an index [by what it means](#checks). And before it skips an operation, it sends the `createIndex` steps again whose index is in the list of indexes, as [An index that is still being built](#an-index-that-is-still-being-built) describes.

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
  readonly valueFormat?: 'extendedJson'; // see "BSON values"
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

### An index that is still being built

Say a run of `db migrate` creates a unique index on a large collection and is killed during the build. MongoDB goes on building without it. The build can still fail on repeated values, and MongoDB then removes the index. But `listIndexes` lists an index from the start of its build, so the postcheck of `createIndex` already holds. If the next run skipped the operation, it would record the migration as finished, with an index that may never exist. In a hand-written migration that creates the new index before it drops the one it replaces, the next run would also drop the old index, and the collection could end up with neither. (Planned migrations drop first.)

So `createIndex` steps are an exception to the runner's generic loop:

1. The runner evaluates an operation's postchecks, with the collation of an index read as [Checks](#checks) describes. When they do not hold, the loop runs as usual.
2. When they hold, the runner looks at `listIndexes` for each `createIndex` step of the operation. If the index is in the list, whether or not a postcheck names it, the runner sends the step again, and no other step. An index that is not in the list is left alone, because an operation can create an index and drop it again, and that one must not come back. The runner looks for the index by its name, which is unique in a collection. In the grounding example, `email_1` is in the list, so its `CreateIndexCommand` is sent again. A step for the index named `_id_` is not sent again: every collection has that index from its creation.
3. Then it evaluates the postchecks of an operation with a `createIndex` step once more. When they still hold, it skips the operation, as it skips every operation whose postchecks hold. When they do not, an index is gone, because its build failed or somebody dropped it, and the loop runs as usual. So the migration is recorded ([ADR 190](ADR%20190%20-%20CAS-based%20concurrency%20and%20migration%20state%20storage%20for%20MongoDB.md#one-signature-write-for-each-migration)) only after the wait.

The postcheck of a hand-written operation should name every index that the operation keeps. Suppose an operation creates two indexes, its postcheck names only the first, and the build of the second has failed. The runner cannot tell the second one from an index that the operation dropped again, so it skips the operation without it. Only the schema check at the end of the run notices that it is missing.

A `createIndex` step is MongoDB's command `createIndexes`, and the server decides what it means:

- **The index is finished.** The command changes nothing.
- **The index is still being built.** The command waits for that build, on a sharded cluster for the build on every shard, and succeeds with it. If the build fails, the server tries it a second time for the caller that waits. If that fails too, the run stops with the error, as a first run would. The user repairs the data and runs the command again.
- **The server refuses the command.** The user may lack the `createIndex` right (error 13), or the index has other options than the step gives it (85, `IndexOptionsConflict`, or 86, `IndexKeySpecsConflict`). The postcheck does not compare every option: someone who hid `email_1` with `hideIndex` gets error 85. A hand-written postcheck may compare nothing but the name, and then an index of that name with another collation gets error 86. The runner then reads the state of the index from the schema, as the next section describes. When the index is finished, hidden or not, it skips the operation, and the run goes on. Otherwise it stops, before a later operation can drop the old index.

The checks in `ops.json` are unchanged, so migrations written earlier are covered too. The runner does not look first whether a build is running: sending the command both asks and waits. It waits and does not stop with a message, because the user could only wait and run the command again. A waiting run can be killed too: the build goes on.

#### Commands that read the schema

`db verify`, `db sign`, `db schema`, the check after a migration, and the planning of `db init` and `db update` read the whole schema, and create no index while they read. So for each collection with more than the index on `_id`, introspection reads `listIndexes`, then the aggregation stage `$collStats` with `storageStats`. Each shard that holds chunks of the collection answers with `indexBuilds`, the indexes it is building, and `indexSizes`, every index it has, finished or not. An index is finished when every one of them has it and none is building it. Otherwise:

| Answer | In the schema | Example |
| --- | --- | --- |
| A shard is building it | `building: true` | The build ended on `s1` and goes on on `s2` |
| No shard has it | left out, so it is missing | Its build failed after `listIndexes` was read |
| Some shards lack it, none is building it | `missingOnShards: ['s2']` | A unique index was built on `s1` and failed on `s2`, which has repeated values |

The last state does not pass by itself. Introspection sees it when the shard that answers `listIndexes` through `mongos` has the index. When that shard lacks it, the index is not listed: it is reported as missing if the contract has it, and is not seen at all if the contract does not.

What the commands do with an index that is `building` or has `missingOnShards`:

- **The contract has it.** A schema check reports it and says why, so `db sign` does not sign. `db init` and `db update` plan a `createIndex`. When the index has the contract's name, its postcheck already holds, so the runner sends the step again, which waits for the build or creates the index on the shards that lack it. The general advice for a schema that differs still follows the report. Running `db update` is right, but changing the contract is not. An index under another name is not waited for: `db update` drops it, which ends the build, and creates it under the contract's name, and `db init` refuses that drop.
- **The contract does not have it.** It is an extra index like any other: a failure only with `--strict`. `db update` drops it from a collection Prisma manages, which ends a build, and `db init` refuses that, as it refuses every drop.

This read needs the `collStats` right. Without it every command that reads the schema stops with `CONTRACT.INDEX_BUILDS_READ_FAILED`, also when nothing is being built, because it cannot know that. `db migrate` asks before it applies any of the user's migrations, on the collection of the signatures only, so a right given for single collections can still fail a later read. The built-in roles `read` and `readWrite` include the right.

**Rejected: `listIndexes` with `includeBuildUUIDs`.** It marks an unfinished index in the list itself and needs no further right. But through `mongos` only one shard answers: with a build running on the other of two shards, it reported the index as finished (MongoDB 8.0.40 and 9.0.9), and `db sign` would have signed. It also marks nothing on a standalone server, and MongoDB's manual does not document it.

### DML operations and unified check shape

The envelope described above covers DDL operations — creating indexes, modifying collections. DML operations, which read and write documents (backfills, field renames and removals, seed inserts), use the same three-phase envelope but carry different payloads. A data transform is a DML operation built with `dataTransform`.

```ts
interface MongoDmlOperation extends MigrationPlanOperation {
  readonly operationClass: MigrationOperationClass;
  readonly valueFormat?: 'extendedJson'; // see "BSON values"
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

All AST nodes are frozen plain-property objects, so `JSON.stringify` writes them as they are. What it cannot write is a BSON value inside a document, such as a date in a filter; [BSON values](#bson-values) below says how those are stored. A precheck that no index on `email` exists serializes as:

```json
{
  "description": "index does not already exist",
  "source": { "kind": "listIndexes", "collection": "users" },
  "filter": { "kind": "field", "field": "key", "op": "$eq", "value": { "email": 1 } },
  "expect": "notExists"
}
```

The execute and postcheck phases follow the same pattern — each AST node serializes to a `kind`-discriminated JSON object.

On the deserialization side, the runner walks the JSON, matches `kind` discriminants, validates structure with Arktype schemas, and reconstructs live class instances. A `CreateIndexCommand` deserialized from JSON has the same `accept(visitor)` method and frozen properties as one constructed in code. This means the command executor, CLI formatter, or any future consumer can work with rehydrated operations identically to planner-produced ones.

A query plan is stored without its `resultShape`. That field tells a client how to decode rows ([ADR 209](ADR%20209%20-%20Mongo%20result-shape%20as%20a%20structural%20plan%20field.md)), and no migration reads it. An existing file that holds one is still read, and keeps its hash.

### BSON values

A migration can name any BSON value, and it reaches the database with its type:

```ts
dataTransform('close-old-orders', {
  run: () =>
    rawUpdateMany(
      'orders',
      { customer: new ObjectId('64b000000000000000000001'), at: { $lt: new Date('2020-01-01T00:00:00Z') } },
      { $set: { state: 'closed', tries: 3, total: Long.fromString('5') } },
    ),
})
```

JSON has no date, no ObjectId and no 64-bit integer. `JSON.stringify` alone would turn the date and the ObjectId into strings, which select nothing, and a regular expression into `{}`. So a value JSON holds exactly is stored as JSON, any other BSON value is stored as [MongoDB Extended JSON v2](https://www.mongodb.com/docs/manual/reference/mongodb-extended-json/), and the operation says so in the field `valueFormat`:

```json
{
  "id": "data_transform.close-old-orders",
  "label": "Data transform: close-old-orders",
  "operationClass": "data",
  "valueFormat": "extendedJson",
  "run": [
    {
      "command": {
        "kind": "rawUpdateMany",
        "filter": { "customer": { "$oid": "64b000000000000000000001" }, "at": { "$lt": { "$date": "2020-01-01T00:00:00Z" } } },
        "update": { "$set": { "state": "closed", "tries": 3, "total": { "$numberLong": "5" } } }
      }
    }
  ]
}
```

(The example leaves out the operation's `name`, `precheck` and `postcheck`, and the query's `collection` and `meta`.)

Why the operation has to say so: MongoDB accepts `{ $set: { at: { $date: '…' } } }` and stores a subdocument with a `$date` key. A release that does not know Extended JSON would do exactly that. It refuses a field it does not know, so `valueFormat` stops it.

**How each value is stored.**

| Value | Stored as |
| --- | --- |
| A plain number | A JSON number. The MongoDB driver chooses the same BSON type for it before and after it is stored |
| An `Int32`, and a `Double` that the driver stores like the plain number, such as `new Double(1.5)` | The same JSON number, `5` or `1.5` |
| Any other `Double`: a whole number that fits in 32 bits, which the driver would store as an `int` | `{ "$numberDouble": "5.0" }` |
| `NaN`, the infinities and `-0`, which JSON loses | `{ "$numberDouble": "NaN" }` |
| A date from 1970 to 9999 | `{ "$date": "2020-01-01T00:00:00Z" }`, which Extended JSON calls the relaxed form. A reviewer has to see in `ops.json` what will happen ([ADR 192](ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md)) |
| Any other date | `{ "$date": { "$numberLong": "-14182940000" } }`, the canonical form, in milliseconds since 1970 |
| A `bigint` that fits in 64 bits | `{ "$numberLong": "5" }` |
| Any other BSON type | Its canonical form, the one form of Extended JSON that keeps every type, such as `{ "$oid": "64b000000000000000000001" }`. The scope of a `Code` is a document, stored by this table |

**An operation without `valueFormat` goes to MongoDB as it is.** An operation that needs no Extended JSON is stored without the field, and has the hash it would have if this section did not exist. A file written before the field existed can also hold a document with a `$date` key, and it keeps its meaning: that key is stored as it is. The factories now refuse a document with a `$date` key, as "What is refused" says.

**One BSON value has one written form.** Two values have the same text exactly when `bson` serializes them to the same bytes, and each value is read back as the same BSON type. `1` and `new Int32(1)` are one value to MongoDB, so they are stored alike, and `new Double(1)` is another. That makes the text safe to hash and compare. The one exception is a JavaScript regular expression with the flag `s`: the driver would drop the flag, and the stored form keeps it.

**Only reading back needs the `bson` library.** The writer knows a value of `bson` by its type tag and reads its fields, so a value from `bson` 5 or later is written, whichever version made it. (`bson` 4 has other tags for two classes, `ObjectID` and `Symbol`, which are refused.) A check tells whether a stored value has the form the writer writes, and builds nothing. The reader runs that check first, and then builds the values with the `bson` library its caller passes, so that the family package depends on no BSON library. The MongoDB target passes its own version, which the driver accepts. The operation factories, the `Migration` class and the statement previews print a stored value from its stored form, so they load no BSON library either, and none of them needs the driver's classes. A `migration.ts` that names an `ObjectId` imports it, and so loads the driver, from `@prisma/orm-mongo/bson`. The deserializer in the MongoDB target is the only part that reads values back.

**The reader accepts only the form the writer writes.** So `{ "$numberInt": "5" }` is refused. The reader and the writer walk the documents themselves. The `bson` library would read `{ $regex, $options }` as a regular expression, `{ $ref, $id }` as a `DBRef`, and `{ "$numberInt": "abc" }` as 0. Here `$regex`, `$options`, `$ref` and `$id` are ordinary keys. A stored regular expression is read as a `BSONRegExp` and not as a JavaScript `RegExp`: the driver writes a `RegExp` without its `s` flag.

**Where values are converted.** An operation factory puts the documents it is given in stored form, and the operation's id, label and checks come from that form. For example, the id of a `deleteDocuments` contains its filter as JSON, so two that differ only in a regular expression have different ids. The framework then hashes and writes what the factory returned, and the runner records the same in the ledger. The commands inside the operation are still instances of their classes; only their documents are in stored form. The runner reads every operation through one deserializer, whether it comes from a file or straight from the planner, and that turns the values back and drops the field `valueFormat`.

**What is refused.** These are refused when `migration.ts` runs, with `MIGRATION.INVALID_OPERATION_ENTRY`, and no `ops.json` is written. The error names the factory call or the operation, the path of the value, and what to write instead.

| Value | Why |
| --- | --- |
| `undefined`, a function, a symbol, a hole in an array | JSON drops them, or writes `null` in an array. A filter `{ _id: undefined }` would become `{}`, which selects every document, so the message says to write the missing value, and not to leave the key out: that would change what a filter, a `$pull` or a validator means. For the same reason a factory refuses a `filter` that is given as `undefined`, or is not a document |
| An instance of a class that is not a BSON type | MongoDB cannot store it as what it is |
| An invalid date, a `bigint` outside 64 bits, a circular reference, a key with a NUL character | No BSON value stands for it |
| Text with half of a surrogate pair, a `Decimal128` in an unusual encoding | It would have the same stored form, or the same bytes, as another value |
| A JavaScript regular expression with a flag other than `i`, `m` and `s` | Only these mean the same in MongoDB |
| A document with the key `_bsontype` | The driver takes it for a value of its own library, and refuses to store it |
| A document or an array with a `toJSON` method | `JSON.stringify` would write what the method returns, and not the members |
| A `DBRef` | MongoDB stores it as the document `{ $ref, $id }`, so the message says to write that |
| A plain object with a key of Extended JSON (`$oid`, `$date`, `$numberInt`, `$numberLong`, `$numberDouble`, `$numberDecimal`, `$binary`, `$timestamp`, `$regularExpression`, `$code`, `$symbol`, `$minKey`, `$maxKey`, `$uuid`), such as `{ $oid: '…' }` copied from a MongoDB tool | MongoDB does not read it as an ObjectId: in an update it stores a subdocument, and in a filter it refuses the key. The message says to write `new ObjectId("…")` |

A collection cannot have a field with one of these 14 names, because the field would be such a key in the `properties` of the collection's validator. `migration plan`, `db init` and `db update` build that validator, so they stop on such a field too. The error says to give the field another stored name in the contract. Allowing it would need a way to write such a key literally in the stored form.

A stage of the typed query builder holds BSON values in its literals and field filters. A value elsewhere, such as a date in the boundaries of a `$bucket`, is refused, because the reader does not look for one there. So is a value JSON cannot hold anywhere else in an operation, such as a date in the `meta.annotations` of a query plan, and Extended JSON written by hand there.

**Operations no factory made.** An operation can be assembled by hand, or changed after a factory returned it: `{ ...createIndex(…), postcheck: [mine] }`. `encodeBsonValues(operation)`, exported beside the factories, converts one. In an operation that has the field `valueFormat`, it takes `{ $oid: '…' }` for a value that is stored already and leaves it alone; it cannot tell one written by hand apart there. The MongoDB `Migration` base class checks every operation of a `migration.ts`, and refuses two kinds:

- one that holds a value that was not converted;
- one that holds stored documents but lacks the field `valueFormat`. That happens when someone copies `run` out of a factory's operation and leaves `valueFormat` behind.

When an extension's own `OpFactoryCall` takes part in a plan, the target converts the operation it returns.

**Comparing.** A check compares BSON values by value, and numbers by their numeric value, because the driver reads a stored `long` as a JavaScript number. As in MongoDB, `$gt`, `$gte`, `$lt` and `$lte` hold only between two values of the same type, so a check for a date before 2020 does not match a document whose date is `null`, and a missing field equals `null`. A comparison the evaluator does not make is refused: `$in` with a regular expression, and ordering against a document, an array, a regular expression, `MinKey`, `MaxKey` or `NaN`. So is ordering a stored date outside the range of a JavaScript `Date`, which the driver reads as an invalid date, comparing `null` with a stored value of the deprecated BSON type Undefined, on which MongoDB's versions differ, and a comparison with the collection or the database of a reference to a collection with one dot in its name: the driver reads `{ $ref: 'fs.files' }` and `{ $ref: 'files', $db: 'fs' }` alike. A check that never holds would skip its operation, and the migration would count as applied. These rules hold for every operation the runner reads, also one that an earlier release wrote. `8.0.1` compared differently, but no check that Prisma writes makes a comparison the rules change.

## Composability

Because operations are composed from a small set of serializable primitives, anything that can assemble those primitives can produce a valid operation. The planner does this automatically by diffing contracts. But the same primitives are available to other producers:

- **Hand-authored migrations** — a user could assemble an operation from the same building blocks the planner uses. The framework serializes it to `ops.json` and the runner executes it. One that holds a BSON value goes through `encodeBsonValues` first (see [BSON values](#bson-values)).
- **Extension packs** — a target-specific extension could contribute new command kinds (e.g. `CreateSearchIndexCommand`). As long as the command executor and deserializer handle the new `kind`, existing operations continue to work.

## Alternatives considered

### Behavioral operation classes

An earlier design had each migration operation as its own class (`CreateIndexOp`, `DropIndexOp`) with a visitor interface. The runner would call `op.accept(executor)` and dispatch to a per-operation handler. We chose the data-driven envelope instead because:

- **The commands already carry the semantics.** A `CreateIndexCommand` fully describes what to do. Wrapping it in a `CreateIndexOp` duplicates the structure.
- **Checks become inspectable data.** In the behavioral design, pre/postchecks were runtime logic inside the visitor — invisible in the plan file and untestable in isolation. The data-driven design makes them part of the serialized plan.
- **The runner stays generic.** It runs the same three-phase loop for every operation. No visitor, no per-operation dispatch. The two exceptions are about indexes: [the collation MongoDB reports](#checks) and [an index that is still being built](#an-index-that-is-still-being-built).
- **Adding a new DDL command is cheap.** One new class and one new case in the command executor — not a new operation class, visitor method, union member, and deserializer branch.

### Purpose-built check vocabulary

We could have invented check-specific types: `{ kind: 'indexExists', collection: 'users', keys: { email: 1 } }`. We chose `MongoFilterExpr` instead because:

- **Already exists.** The filter expression AST is fully defined, tested, and serializable.
- **Familiar.** The same expressions appear in MongoDB queries (`$match`, `find()`).
- **Expressive.** `$eq`, `$gt`, `$in`, `$and`, `$or`, `$not`, `$exists` — far richer than any purpose-built vocabulary we would realistically build.

The trade-off is a client-side filter evaluator, which is straightforward and also useful for testing and dry-run simulation.

### Embedding display strings in the plan

We could add a `displayCommands: string[]` field to each operation, populated by the planner. This would couple plan data to CLI presentation and bloat the persisted format. Instead, the CLI uses a visitor-based formatter that produces display strings from the live DDL command objects after rehydration.

### Another stored form for BSON values

- **Canonical Extended JSON for every value, numbers too.** `contract.json` does this for a `Bson` value. In `ops.json` every number of every migration would become `{ "$numberInt": "1" }`, which is hard to review, and running the `migration.ts` of any existing migration again would write another hash.
- **Relaxed Extended JSON as MongoDB defines it.** It writes a `Long` as a plain number, so the type is lost.
- **Our own tags, or a codec id beside each value.** Extended JSON is MongoDB's standard, and its users know it.
- **No marker, and a guess from the keys.** An operation stored by an earlier release may hold a document with a `$date` key that MongoDB is to store as it is.
- **Conversion by the framework, before it hashes an operation.** The framework would have to know BSON. It would also come too late for the operation's id, label and checks, which the factory builds.
