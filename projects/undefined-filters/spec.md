# A filter never silently matches more rows than it says

## Purpose

In both Prisma 8 ORMs, a field of an object filter whose value is `undefined` is dropped without a word, and a filter that ends up with no conditions still lets a bulk write run. Code that looks filtered then writes every row, or reads some arbitrary row. This project makes both ORMs refuse those calls with an error that says what is wrong and what to write instead, and gives the user one explicit way to write every row on purpose.

It must land before 8.0. Any fix changes which code compiles or what it does, and the compatibility policy forbids that inside 8.x once the packages are GA.

## At a glance

```ts
const email: string | undefined = req.body.email;

// Today: returns the first user in the table.
// After: throws ORM.ARGUMENT_INVALID, naming User.email and first().
await db.orm.public.User.first({ email });

// Today, when session.userId is undefined: DELETE FROM "post" with no WHERE.
// After: throws ORM.ARGUMENT_INVALID, naming Post.authorId and where().
await db.orm.public.Post.where({ authorId: session.userId }).deleteAll();

// Today, when the request gave no filter: DELETE FROM "post" with no WHERE.
// After: throws ORM.WHERE_MISSING; its fix names unfiltered().
await db.orm.public.Post.where(filterBuiltFromRequest).deleteAll();

// An optional filter: add the where only when the value is set.
let posts = db.orm.public.Post;
if (authorId !== undefined) posts = posts.where({ authorId });

// Changing every row on purpose says so.
await db.orm.public.Post.unfiltered().deleteAll();
```

## What happens today

### SQL ORM client (`packages/3-extensions/sql-orm-client`)

An object filter (the "shorthand" form of `where`) is compiled by `shorthandToWhereExpr` in `src/filters.ts`. It skips every field whose value is `undefined`, and returns no condition at all when nothing is left. Its type, `ShorthandWhereFilter` in `src/types.ts`, allows `| undefined` on every field on purpose. `where(...)` then returns the collection typed as filtered (the `hasWhere` type-state flag from ADR 265), whether or not it added a condition. The writes that need a filter check only that flag; nothing checks at run time that a condition exists.

Reproduced on `main` with the mock runtime, `id = undefined`:

| Call | What runs today |
| --- | --- |
| `where({ id }).deleteAll()`, `deleteAndCount()` | `DELETE` with no `WHERE`: every row |
| `where({ id }).updateAll(...)`, `updateAndCount(...)` | `UPDATE` with no `WHERE`: every row |
| `where({ id }).updateFirst(...)`, `deleteFirst()` | reads the first row of the table and changes it |
| `first({ id })`, `where({ id }).first()` | returns the first row of the table |
| `where({ tenantId: undefined, status: 'draft' }).deleteAll()` | deletes the drafts of every tenant |
| `where({}).deleteAll()` | `DELETE` with no `WHERE` |
| `where((m) => and(...conditions)).deleteAll()`, `conditions` empty | `DELETE` with no `WHERE` |
| `where((m) => m.id.eq(undefined))` | `id = NULL`: matches no row |
| `whereUnique({ id: undefined })` | already throws `ORM.ARGUMENT_INVALID` |
| `cursor({ id: undefined })` | drops the cursor and returns the first page |

A second, separate compiler handles the object form of relation filters: `toRelationWhereExpr` in `src/model-accessor.ts`, used by `some`, `every`, `none` and `count`. It skips `undefined` too, and the result is not always wider: `none({ authorId: undefined })` keeps only parents with no related rows at all, and `every({ x: undefined })` matches every parent. Nested `connect` and `disconnect` criteria go through `shorthandToWhereExpr`; a criterion with every field `undefined` is refused (`ORM.ARGUMENT_INVALID`, `problem: 'empty-criterion'`), but a partly `undefined` one links or unlinks whichever row it finds first.

The nested relation mutator already refuses `updateFirst` and `deleteFirst` on a to-many relation with no filter (`src/statement-graph/nested-mutations.ts`, `ORM.ARGUMENT_INVALID` with `problem: 'missing-where'`), by counting the filters, so `where((r) => and())` gets past it. The README says the same check is not applied to a collection's own `where({}).updateFirst()`. A cursor with only some fields `undefined` already throws `ORM.CURSOR_VALUE_MISSING`; one with every field `undefined` is dropped.

### MongoDB ORM (`packages/2-mongo-family/5-query-builders/orm`)

`#compileWhereObject` in `src/collection.ts` skips `undefined` the same way, and `#wrapValueObject` drops `undefined` keys inside an embedded document used as a filter value, so `where({ address: { city: undefined, zip: '1' } })` compares against `{ zip: '1' }`. Unlike SQL, `#requireFilters` refuses `updateFirst`, `updateAll`, `updateAndCount`, `deleteFirst`, `deleteAll`, `deleteAndCount` and `upsert` when the collection holds no filter, with `ORM.WHERE_MISSING`: "deleteAll() requires a .where() filter. Call .where() before .deleteAll()". After `where({})` that message tells a user who did call `.where()` to call it (GitHub issue prisma/orm#30784). Reads and partly `undefined` filters have the same problem as SQL. `variant()` pushes its discriminator condition into the same list, so `variant('bug').where({ id: undefined }).deleteAll()` deletes every bug, and `variant('bug').upsert(...)` updates whichever bug it finds first.

Comparisons in a MongoDB ORM filter are query-AST field filters (`MongoFieldFilter`), which the ORM re-encodes in `#encodeFieldFilter`. An `undefined` operand is sent to the driver, which by default serialises `undefined` as `null`, and `{ $eq: null }` matches documents where the field is `null` or missing, so here a comparison with `undefined` can widen. There is no way to say "every document" on purpose in the ORM, and `#mergeFilters` with no filters at all fails while building the filter, before anything is sent: `MongoAndExpr.of([])` throws "$and requires at least one expression", because MongoDB rejects an empty `$and`.

### Prisma 7

Prisma 7 treated `undefined` in a query as "leave this out", with the same consequences: `findFirst({ where: { email: undefined } })` returned the first user and `deleteMany({ where: { id: undefined } })` emptied the table. Its preview option `strictUndefinedChecks` made an explicit `undefined` an error, and `Prisma.skip` said "leave this out" on purpose. Prisma 8 decided to have no `Prisma.skip` (ADR 299).

## Non-goals

- Proving that a filter limits any rows. `notIn([])` is `TRUE` and `in([])` is `FALSE` in every SQL target; `where((m) => m.id.notIn(ids)).deleteAll()` with empty `ids` still changes every row. That is the correct meaning of the expression, Prisma 7 did the same, and the check here is for a filter that is empty by accident, not a guarantee. Likewise `or(all())`, `not(or())` and a raw `TRUE` fragment are conditions the check does not recognise as always true.
- Reads with no filter. `first()`, `first({})` and `all()` with no conditions read the first row or every row, as they should; only an `undefined` value is refused.
- Changing what `undefined` means in written data. In `create`, `update` and `upsert` data an `undefined` field is left out, as today. Leaving a field out of written data never widens what a statement touches.
- The query builders. The SQL query builder's `fns.eq(column, undefined)` compiles to `= NULL`, which matches no row, and its `delete()` and `update()` without `where` are its documented, explicit way to change every row. The MongoDB query builder's unfiltered `updateAll` and `deleteAll` are the same. A comparison with `undefined` in the MongoDB query builder can widen (see above) and is worth refusing; it sits below the ORM, raises its own errors, and is recorded as a follow-up, not part of this project.
- A `Prisma.skip`-like value. ADR 299 stands.

## Design

### 1. A filter value may not be `undefined`

Every place that turns a caller's object into a condition refuses a field whose value is `undefined`, before any statement is built:

- `where(object)` and `first(object)` / `firstOrThrow(object)` on SQL collections, and through them include refinements, the relation mutator's `where`, contributed collection methods, fragments and `prepared.first(filter)`, which all call `where`. `first()` and `first(undefined, configure)` with no filter argument stay a read of the first row.
- The object form of the relation filters `some`, `every`, `none` and `count`.
- `whereUnique` and the unique-key check `hasCompleteUniqueKey` (`src/collection-contract.ts`), which today skip `undefined` too.
- Nested `connect` and `disconnect` criteria.
- `cursor(object)`: a cursor with every field `undefined` throws `ORM.CURSOR_VALUE_MISSING`, as a partly `undefined` one already does. A cursor is a `WHERE` condition, and a dropped one makes a pagination loop return the first page forever.
- `where(object)` on MongoDB collections, including keys of an embedded document (value object) used as a filter value, and items of a list used as one.

"Any depth" means the structure of the filter: SQL's top-level fields, MongoDB's value-object keys and list items. It does not look inside a value a `Json` field stores; an `undefined` member there is the JSON codec's concern, which another GA item covers. `null` keeps its meaning: "is null".

The refusal is `ORM.ARGUMENT_INVALID` with `meta: { model, field, method, problem: 'undefined-filter-value' }`, where `field` is the dotted path for a nested key (`address.city`). The message names the model, the field and the method, and the `fix` says to add the condition only when the value is set. Example: message "Cannot filter User on email: its value is undefined"; why "An undefined value would leave the field out of the filter, so the call would match rows it does not name."; fix "Check the value before the call, and add the where only when it is set: if (email !== undefined) users = users.where({ email })."

Comparisons with an `undefined` operand are refused the same way, with `problem: 'undefined-comparison-value'` and `meta.operator`:

- the SQL ORM's field comparisons `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like` and the other single-value comparisons (`scalarComparisonMethod` in `src/types.ts`), and an `undefined` item in an `in` or `notIn` list (`paramList`);
- the SQL functions a `where` callback receives as `tools.fns`, refused in the ORM's own `createOrmFunctions` wrapper (`src/callback-tools.ts`), not in the shared `relational-core` functions, which raise their own errors and also serve the query builder. Today the wrapper hands back every function that is not a query operation unchanged, `eq`, `ne` and the other comparisons among them, so it gains a branch for the comparison names;
- the MongoDB ORM's field filters, in `#encodeFieldFilter`'s operand encoding (`src/collection.ts`), including `$in` and `$nin` list items.

In SQL these comparisons match no row today, so refusing them is for clarity; in MongoDB they can widen.

Implementation: the refusal is one function per family that every site above calls, so the sites cannot drift again. The two SQL object-filter compilers (`shorthandToWhereExpr` and `toRelationWhereExpr`) also differ in the codec they bind a value with, when they check field names, their trait error messages, and the table alias they compile against. Merging them would be the better end state, but it changes those behaviours and is not needed for this fix, so they stay separate here and both call the shared refusal; every existing test of both, the prepared-statement ones included, keeps passing.

### 2. The SQL type stops allowing `undefined`

`ShorthandWhereFilter` drops `| undefined`. MongoDB's `MongoWhereFilter` never had it.

This helps only users who compile with `exactOptionalPropertyTypes`. Without that option (it is off by default and not part of `strict`), an optional property accepts `undefined` whatever its declared type, so `where({ email: maybeEmail })` keeps compiling and the run-time refusal in section 1 is what protects them. This repository compiles with the option on, so its own type tests show the compile error; one type test in `packages/3-targets/postgres/9-facade/test/no-exact-optional/` records that without the option a possibly-`undefined` field compiles, and a unit test that it is refused at run time.

A type that refuses possibly-`undefined` fields for every user is possible: `where` would infer the object and map any key whose type includes `undefined` to an error. It is not part of this design. It makes the compile error much harder to read, it does nothing without `strictNullChecks`, and inferring the argument of `where` is the kind of change whose type-checking cost ADR 265 measured before rejecting a smaller one (an extra `where(undefined)` overload, about 7.5% slower). It can be added later without breaking anyone, because it only refuses code that already throws at run time.

### 3. A write that needs a filter refuses to run without one

`updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst` and `deleteFirst` on a collection, in both ORMs, throw `ORM.WHERE_MISSING` before anything is sent, unless the collection either:

- holds at least one condition that is not trivially true, or
- was marked with `unfiltered()` (section 4).

A condition is trivially true if it is an `AND` whose parts are all trivially true. That covers `and()`, `and(and())`, `all()`, and the nothing that `where({})` leaves behind, so a callback that returns `and(...conditions)` with an empty list is refused like `where({})`. In MongoDB the case cannot arise: `MongoAndExpr` refuses to be built with no conditions, so the check there is that the collection holds a condition at all.

`upsert` has stricter rules, because it finds the one row to update by its filter:

- SQL `upsert` takes `create`, `update` and an optional `conflictOn`, and finds the row by the conflict columns, not by a filter. After `unfiltered()` it throws `ORM.ARGUMENT_INVALID`, as it already does after a preceding `where`. Today's check (`collection.ts`) looks for filters other than the variant's, and `unfiltered()` adds none, so the refusal checks the new state field itself.
- MongoDB `upsert` throws `ORM.WHERE_MISSING` unless the collection holds a condition beyond the `variant(...)` condition, as SQL `upsert` already ignores the variant's; `unfiltered()` does not satisfy it. MongoDB's collection state gains a field recording the variant's condition, as SQL's has (`variantFilter`).

A `variant(...)` condition counts as a filter for the six writes: `db.Task.variant('bug').deleteAll()` deletes every bug, in both ORMs, as the SQL type state already promises. A scope or fragment counts if it added a condition that is not trivially true, and not otherwise.

The check is one function per collection class, called first by each of these methods. SQL puts it beside `assertBulkWriteIgnoresNothing` in `src/write-guards.ts`, and its list of ORM error codes (`src/orm-errors.ts`) gains `WHERE_MISSING`; MongoDB replaces `#requireFilters`. `deleteAll` and `updateAll` throw when called, as their existing checks do. `updateFirst`, `deleteFirst` and the count methods are async, so they reject, but before the ORM call is set up, so the refusal never depends on a runtime or a middleware. Tests assert each form.

Nested writes on a to-many relation:

- Nested `updateAll` and `deleteAll` without a `where` keep changing every row related to the parent, which the README documents as intended: the parent is the filter.
- Nested `updateFirst` and `deleteFirst` keep their own refusal, which adopts the trivially-true rule (so `where((r) => and())` no longer gets past it) and moves to `ORM.WHERE_MISSING` (section 5). It does not count a `variant(...)` condition, as today: inside a relation the `where` must say which related row to change.

`ORM.WHERE_MISSING` has `meta: { model, method }`. Example: message "Cannot deleteAll Post: the collection has no filter"; why "deleteAll changes every row that matches the filter. where({}), and a filter whose conditions are all empty, add no condition, so it would change every row."; fix "Add a where with at least one condition. To change every row on purpose, write db.orm.public.Post.unfiltered().deleteAll()."

### 4. Changing every row on purpose: `unfiltered()`

A new collection method in both ORMs, on the shared collection interface (ADR 175):

```ts
await db.orm.public.Post.unfiltered().updateAll({ archived: true });
await db.orm.public.Post.unfiltered().where({ draft: true }).deleteAll(); // where still narrows
```

- It adds no condition. It sets a new collection-state field, `unfiltered: true` (default `false`), which cloning carries through the chain in both ORMs because state is copied by spreading. A later `where` narrows the collection as usual. Reads after it read every row, as they would without it.
- In SQL it returns `Filtered<Self>`, so the writes compile after it and the user's collection class is kept (ADR 265). This redefines the type-state fact: `hasWhere` now means "the chain has stated which rows a write covers", by a `where` or by `unfiltered()`. Its doc comment, the README's type-state section and ADR 265 say so. A compile error prints only the name `HasWhere`, so users find `unfiltered()` through the doc comment on `HasWhere` (shown on hover), the README and the `prisma-8` skill. A second fact that the writes accept as an alternative was considered; it would put a union in the `this` type of six methods and in every message that prints it, for a distinction no user needs. MongoDB has no type-level record of a filter, so there it is a run-time fact only.
- It is refused inside `include` refinement callbacks with `ORM.INCLUDE_INVALID`, as `whereUnique` is: a refinement reads related rows and never writes.
- It is not available inside a fragment body, whose collection offers `where`, `orderBy`, `limit` and `offset` only. `firstQueryState` in `fragments.ts` lists the state a fragment's source collection must not carry; `unfiltered` joins that list, so a fragment made from `X.unfiltered()` is refused.
- It satisfies `updateFirst` and `deleteFirst` too, so `Job.unfiltered().orderBy((j) => j.createdAt.asc()).deleteFirst()` removes the oldest job, a real use. Without an order it changes whichever row comes first, which is what the call says.
- It is not offered on the nested relation mutator, where the parent already scopes every write.
- MongoDB's `#mergeFilters` sends `{}` when there is no condition, instead of building an empty `$and`, which MongoDB rejects. This is a change to `#mergeFilters`, and tested.

Why a method and not `where(all())`: the SQL ORM already exports `all()`, but `all()` returns `AndExpr.true()`, which is `new AndExpr([])`, the same node `and()` builds from an empty list. `where` also rebuilds every `AND` while binding it, so the node cannot carry a mark. A check could not tell a deliberate `where(all())` from a filter built from data that came out empty, which is the bug this project fixes. A method is something no data can produce, and it is easy to search for. `all()` stays, as a condition that is always true, for composing with `or`; it does not satisfy the check. A separate imported constant, as suggested on GitHub issue prisma/orm#30994, was also considered: it needs an identity check, which fails when an application ends up with two copies of the package.

On the name: `unfiltered` says what the collection is, reads the same for SQL rows and MongoDB documents, and does not reuse "all", which already means the read terminal `.all()` and, in the MongoDB query builder, the unfiltered `deleteAll`. Other names considered: `everyRow()` (wrong word for MongoDB), `whereAll()` and `matchAll()` (read as a filter, and reuse "all"), and an option on the write, such as `deleteAll({ everyRow: true })` (it would be added to six methods in two ORMs, and the type state already models "this collection may be written").

### 5. One error for "this write has no filter"

Today MongoDB refuses a collection write with no filter with `ORM.WHERE_MISSING`, and the SQL nested mutator refuses `updateFirst` and `deleteFirst` with no filter with `ORM.ARGUMENT_INVALID` and `problem: 'missing-where'`. Both become `ORM.WHERE_MISSING`, the error the SQL collection writes now use too, with a `fix` naming what applies: `unfiltered()` for a collection write, a `where` with at least one condition for a nested one. Changing the code an error carries is a breaking change for anyone who branches on it, so it moves now. The error reference entry stops saying "A Mongo mutation method".

Nested `connect` and `disconnect` keep `ORM.ARGUMENT_INVALID` with `problem: 'empty-criterion'` or `'missing-criterion'`: their criterion names the row to link or unlink, not which rows a write covers, and `unfiltered()` is no answer to it. When a criterion contains an `undefined` field, the `undefined-filter-value` refusal from section 1 is thrown first, so the user is told the real cause.

`whereUnique`'s existing refusal of an incomplete key keeps `ORM.ARGUMENT_INVALID` for the same reason; an `undefined` field in its criterion is refused by section 1 first.

## Decisions this changes

- **ADR 265** (a collection keeps its class through the chain) leaves open "whether to refuse that at run time". This decides it: section 3. The meaning of `hasWhere` widens to include `unfiltered()` (section 4). Updated in place.
- **ADR 299** (no `Prisma.skip`) says "No document names what to use instead" and gives the reason "it only made sense for Prisma 7's object-style queries". Prisma 8 does have object-style filters, so the reason is wrong as written; the decision stands. It gains what to use instead: add the condition only when the value is set, and `unfiltered()` to change every row.
- **The SQL ORM client README**: "A collection's own `where({}).updateFirst()` is not refused" is reversed; the type-state section gains the run-time check and `unfiltered()`; the nested-writes section names `ORM.WHERE_MISSING`.
- **The error reference**: `ORM.WHERE_MISSING` covers both ORMs and nested `updateFirst`/`deleteFirst`; `ORM.ARGUMENT_INVALID` lists `undefined-filter-value` and `undefined-comparison-value`, and drops `missing-where`; `ORM.CURSOR_VALUE_MISSING` covers a cursor with every field `undefined`.
- **The shipped `prisma-8` skill**: `skills/prisma-8/references/queries-postgres.md`, which teaches the write guard, and `queries-mongo.md`; the upgrade notes under `skills/prisma-8/upgrading/` gain the instruction below.

## What changes in this repository

- `packages/9-public/@prisma/orm-better-auth`: the adapter turns an empty Better Auth `where` into `all()` (`src/filters.ts`) and runs `updateFirst`, `updateAndCount` and `deleteAndCount` through it (`src/adapter.ts`). Under this design those calls throw, so Better Auth's `updateMany` and `deleteMany` with no clauses would break. The adapter calls `unfiltered()` for a write with no clauses, and its `OrmCollection` interface (`src/orm.ts`) gains the method.
- `test/integration/test/ports/prisma/functional/methods-updateManyAndReturn/methods-updateManyAndReturn.test.ts` calls `where({}).updateAll(...)` three times; those become `unfiltered().updateAll(...)`.
- `packages/3-extensions/sql-orm-client/test/model-with-no-fields.types.test-d.ts` uses `where({})` to reach the writes on a model with no fields; it uses `unfiltered()`.
- `test/collection.state.test.ts` asserts that `where({})` returns the same collection; that stays true and is kept. `test/statement-graph/single-row-writes-graph.test.ts` asserts the nested `where({}).deleteFirst()` refusal and moves to the new code. `test/filters.test.ts` ("maps nulls, skips undefined") is inverted.
- Nothing in source, examples, docs or `skills-contrib/` passes a literal `undefined` in a filter. Values typed `T | undefined` are found by the typecheck in CI.

## What users change

The upgrade instruction, for the `prisma-8` skill's upgrade notes and the release notes:

- A filter value may no longer be `undefined`. Such a field used to be left out, which made the filter match more rows. Add the condition only when the value is set: `if (email !== undefined) users = users.where({ email })`. The same holds for a comparison such as `eq(undefined)`, and for a cursor whose fields are all `undefined`.
- A write after `where({})`, after `where(all())`, or after a filter whose conditions are all empty now throws `ORM.WHERE_MISSING`. To change every row on purpose, write `unfiltered()` before the write.
- `ORM.ARGUMENT_INVALID` with `problem: 'missing-where'` is now `ORM.WHERE_MISSING`.
- With `exactOptionalPropertyTypes` on, a possibly-`undefined` value in an SQL object filter is now a compile error. Without it, the first sign is the run-time error.

## Alternatives considered

- **Treat `undefined` as "leave this field out", and refuse a write whose filter ends up empty.** This is Prisma 7's default plus a guard. It stops the whole-table delete from an all-`undefined` filter, but `first({ email: undefined })` still returns an arbitrary user, and `where({ tenantId: undefined, status: 'draft' }).deleteAll()` still deletes every tenant's drafts with no error. The partly `undefined` filter is the more dangerous case, because it looks filtered in review.
- **Refuse `undefined` in the types only.** It reaches only users with `exactOptionalPropertyTypes`, and never reaches JavaScript callers, casts, `where({})`, the relation filters (typed `Record<string, unknown>`), or MongoDB value-object filters (typed `unknown`).
- **`where(all())` as the opt-in.** Section 4.
- **A second type-state fact for `unfiltered()`.** Section 4.
- **Refuse `where({})` in `where` itself, for reads too.** `where({})` before a read is harmless, and refusing it there would also refuse filters built from data that are legitimately empty before a read. The write is where the harm is.
- **Make `where({})` not set `hasWhere` in the types.** It only helps for a literal `{}`, never for an object that is empty at run time, and it reverses ADR 265's rule that `where` always establishes the filter fact.
- **Merge the two SQL object-filter compilers now.** Section 1.

## Definition of done

- Every row of the reproduction table above, and its MongoDB equivalent, has a test that fails on `main` and passes after the change; each refusal test asserts that no statement or command was sent. This includes partly `undefined` filters, relation filters, `connect`, `cursor`, value-object keys, `eq(undefined)` and `in([1, undefined])` in both ORMs, `tools.fns.eq(m.id, undefined)`, `prepared.first(filter)`, `where((m) => and())` before each write, and MongoDB `variant(...).upsert(...)` with no further filter.
- `unfiltered().deleteAll()` and `unfiltered().updateAll(...)` change every row, against a real database, in both ORMs; MongoDB sends `{}`.
- `variant(...).deleteAll()` is allowed in both ORMs; nested to-many `updateAll` and `deleteAll` without a `where` still run; `unfiltered()` inside an include refinement and before SQL `upsert` is refused.
- Better Auth's `updateMany` and `deleteMany` with no clauses still change every row, in the adapter's own tests.
- The docs, decision records and skill files in "Decisions this changes" are updated, and the upgrade instruction is published.

## Open questions

None. The name `unfiltered()` is the recommended choice for the team to confirm; the reasoning and the names considered are in section 4.

## References

- Linear TML-3425 (SQL ORM: `where({})` counts as a filter) and TML-3909 (explicit match-all opt-in in both ORMs).
- GitHub prisma/orm#30784, prisma/orm#30994.
- ADR 175 (shared ORM collection interface), ADR 265 (a collection keeps its class through the chain), ADR 299 (no `Prisma.skip`); `docs/reference/error-reference.md`.
