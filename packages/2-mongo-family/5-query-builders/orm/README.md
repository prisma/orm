# @internal/mongo-orm

MongoDB ORM client for Prisma 8.

## Responsibilities

- **ORM client factory**: `mongoOrm({ context, runtime })` creates a typed client with one collection per entry of the contract's `roots`, which are the root models under their own names unless the author named them, as the SQL `orm({ context, runtime })` does. It fills generated fields through the context and refuses a written value outside a field's enum, checking it against enum accessors it builds from the context once per client with the framework's `buildNamespacedEnums`. `createMongoCollection({ context, runtime }, modelName)` creates one collection the same way
- **Typed queries**: `findMany` with equality filters (`MongoWhereFilter`) and reference includes (`MongoIncludeSpec`)
- **Filters that cannot be lost**: `where` refuses a value that is `undefined`, in its object form (also inside an embedded document or a list) and in a filter expression, at compile time where the type shows it and at run time; `with(fn)` leaves the collection unchanged when `fn` returns `undefined`, `null`, `false` or `''`, which is how an optional filter is written. The six writes and `upsert` throw `ORM.WHERE_MISSING` when the collection has no condition beyond `variant(...)`; `where(all())` lets the four bulk writes change every document
- **Includes**: each `include()` compiles to a `$lookup`, followed by an `$unwind` for a to-one relation. `MongoIncludeExpr.alias` is the key the related documents have in a document the pipeline returns. It is the relation's name. When a field or an embed relation of the model or of one of its variants is stored under that name, or another include has it, the alias is numbered, as in `author_2`, so a field stored as `author` and a relation named `author` both reach the caller. Rows have the related documents under `relationName`
- **Row type inference**: `InferFullRow` (scalar fields + embedded documents), `InferRootRow` (discriminated union for polymorphic roots), `IncludeResultFields`
- **Polymorphic narrowing**: Discriminator field carries literal variant values, enabling TypeScript `switch`/`if` narrowing
- **Prepared reads**: `.prepared.all()`, `.prepared.first()` and `.prepared.firstOrThrow()` return a `MongoPreparable` (the plan and how each run's rows become the result) and send nothing; the client's `prepare` takes them. A prepared placeholder goes in `limit`, `offset`, a scalar value in an object-form `where`, or a comparison or `$in`/`$nin` operand on a scalar field in a filter-expression `where`, and is checked against the field's codec and nullability when the `where` is built. Any other placeholder, and a write on a collection whose `where` holds one, is refused with `ORM.ARGUMENT_INVALID`. See [ADR 318](../../../../docs/architecture%20docs/adrs/ADR%20318%20-%20MongoDB%20prepared%20statements.md)
- **Execution interface**: Runs plans through `MongoOrmRuntime`, which a runtime and the context of its transaction satisfy: `MongoQueryExecutor`, which `@internal/mongo-query-ast/execution` declares beside `MongoQueryPlan`, with `inTransaction()`. In a transaction, `upsert` is not sent again after a duplicate key

## Related Docs

- [Naming model and result types](../../../../docs/reference/model-and-result-types.md)
