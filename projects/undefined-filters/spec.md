# An `undefined` filter value is refused, and a bulk write needs a condition

## Purpose

In both Prisma 8 ORMs, a field of an object filter whose value is `undefined` is dropped without a word, and a filter that ends up with no conditions still lets a bulk write run. Code that looks filtered then writes every row, or reads some arbitrary row. After this project, both ORMs refuse those calls, and users have a short way to write a filter that is optional on purpose.

The SQL half must land before the GA release candidate, whose code becomes 8.0. The compatibility policy says that code which compiles against one release of a generally available package compiles against every later one, so a stricter type or a new refusal cannot be added inside 8.x. The reverse is allowed: a refusal can be relaxed later. MongoDB is Early Access at 8.0, so its half may follow, but must land before MongoDB is generally available.

## Principles

1. **Optional filters are normal.** A list endpoint mixes filters that always apply with filters that apply only when the request has a value. The design starts from making those easy to write.
2. **A key that is present adds a condition or is refused.** To have no condition, leave the key out. A present key never results in the absence of a filter.
3. **If we cannot tell which condition was meant, we refuse.** We do not guess. When in doubt we refuse now, because only a refusal can be changed later.
4. **Changing every row is something you say**, never what is left over when a filter turns out empty.

## At a glance

```ts
const { status, since, search, tag } = input; // parsed from the request; each may be undefined

// Optional filters: with() leaves the collection unchanged when its function returns undefined, null, false or ''.
const articles = await db.Article
  .where({ tenantId })
  .with((q) => status && q.where({ status }))
  .with((q) => since && q.where((a) => a.createdAt.gte(since)))
  .with((q) => search && q.where((a) => a.title.ilike(`%${search}%`)))
  .with((q) => tag && q.where((a) => a.tags.some({ name: tag })))
  .all();

// Today: drops the filter. After: a compile error, and ORM.ARGUMENT_INVALID at run time.
db.Article.where({ tenantId, status });

// To match rows that have no value, say null.
db.Article.where({ authorId: authorId ?? null });

// A write whose only filter is optional does not compile, as today.
db.Article.with((q) => status && q.where({ status })).deleteAll();

// Today: deletes every article when the request gave no filter. After: throws ORM.WHERE_MISSING.
db.Article.where(filterBuiltFromRequest).deleteAll();

// Changing every row on purpose.
db.Article.where(all()).deleteAll();
```

### The Prisma 7 patterns, side by side

| Prisma 7 | Prisma 8 |
| --- | --- |
| `where: { tenantId, status, authorId }` | `.where({ tenantId })`<br>`.with((q) => status && q.where({ status }))`<br>`.with((q) => authorId !== undefined && q.where({ authorId }))` (a number) |
| `where: { createdAt: { gte: since, lte: until } }` | `.with((q) => since && q.where((a) => a.createdAt.gte(since)))`<br>`.with((q) => until && q.where((a) => a.createdAt.lte(until)))` |
| `where: { title: { contains: search, mode: 'insensitive' } }` | ``.with((q) => search && q.where((a) => a.title.ilike(`%${search}%`)))`` |
| `...(search && { OR: [{ title: … }, { body: … }] })` | `.with((q) => search && q.where((a) => or(a.title.ilike(pattern), a.body.ilike(pattern))))` |
| `status: { in: statuses }` | `.with((q) => statuses && q.where((a) => a.status.in(statuses)))` |
| `tags: tag ? { some: { name: tag } } : undefined` | `.with((q) => tag && q.where((a) => a.tags.some({ name: tag })))` |
| `published` (boolean or `undefined`) | `.with((q) => published !== undefined && q.where({ published }))` |
| `cursor: lastId ? { id: lastId } : undefined` | `.with((q) => lastId !== undefined && q.cursor({ id: lastId }))` |
| `include: { comments: { where: { approved } } }` | `.include('comments', (c) => c.with((q) => approved !== undefined && q.where({ approved })))` |

**The rule we teach:** `value !== undefined && …` is always right, and keeps `null`, `''`, `0` and `false` as values to filter by, as Prisma 7 did. `value && …` is the short form for text, dates and objects where a blank means "no filter", such as a search box. Use the long form for identifiers. The compiler refuses the short form for numbers and optional booleans (section 1).

`with` works on a whole condition, so it does not reach inside `or(…)` or a relation filter. Optional parts there are plain JavaScript, are longer than in Prisma 7, and are not checked by the compiler, so they use `!== undefined`:

```ts
// Prisma 7: OR: [{ title }, { slug }], each optional
.with((q) => (title !== undefined || slug !== undefined) && q.where((a) => or(
  ...(title !== undefined ? [a.title.eq(title)] : []),
  ...(slug !== undefined ? [a.slug.eq(slug)] : []),
)))

// Prisma 7: tags: { some: { name, kind } }, each optional. One tag must match both.
.with((q) => (name !== undefined || kind !== undefined) && q.where((a) => a.tags.some((t) => and(
  ...(name !== undefined ? [t.name.eq(name)] : []),
  ...(kind !== undefined ? [t.kind.eq(kind)] : []),
))))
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

Prisma 7 treated `undefined` in a query as "leave this out", with the same consequences: `findFirst({ where: { email: undefined } })` returned the first user and `deleteMany({ where: { id: undefined } })` emptied the table. Its preview option `strictUndefinedChecks` made an explicit `undefined` an error, and `Prisma.skip` said "leave this out" on purpose. Prisma 8 has no `Prisma.skip` (ADR 299).

### A shorter form for optional equality filters

For a list endpoint with several optional equality filters, `optionalFilters` (plan, slice 5) shortens the `with` lines to one:

```ts
db.orm.public.Article
  .where({ tenantId })
  .with(optionalFilters({ status, published }))
  .all();
```

It adds each value that is set and skips each that is `undefined`. It is built on `with` and changes nothing in this design; it only adds an API, so it is not tied to 8.0.

## Non-goals

- Proving that a filter limits any rows. `notIn([])` is true for every row, as it was in Prisma 7, so `where((m) => m.id.notIn([])).deleteAll()` still changes every row. `or(all())`, `not(or())` and a raw `TRUE` fragment are not recognised as always true either.
- Detecting every filter that `with` skipped by mistake. A plain `boolean` that is `false`, and an empty string, skip the filter; the user wrote that test. In plain JavaScript a forgotten `return` inside `with` skips it too, and `first(undefined, configure)` with a filter variable that is `undefined` reads the first row.
- Reads with no filter. `first()`, `first({})` and `all()` read the first row or every row, as they should.
- What `undefined` means in written data. In `create`, `update` and `upsert` data an `undefined` field is left out, as today; that never widens what a statement touches. One exception: a prepared parameter bound to `undefined` is refused everywhere, query builder statements included, because the check is in the shared runtime.
- An `undefined` inside the value of a `Json` field, which is the JSON codec's concern and another GA item.
- The query builders. Their `delete()` and `update()` without `where` are the documented way to change every row. A comparison with `undefined` in the MongoDB query builder can widen and is recorded as a follow-up, to be done before MongoDB is generally available.
- A record in MongoDB's types that a filter was applied. Its bulk writes are refused at run time only, as today; aligning its collection with ADR 265 is a separate decision.
- A `Prisma.skip`-like value, or a helper that wraps one. See "Alternatives considered".
- A `contains` method for text. It would shorten the search pattern above, and is separate work.

## Design

### 1. `with` accepts a skipped result

`collection.with(fn)` calls `fn` with the collection. When `fn` returns `undefined`, `null`, `false` or `''`, `with` returns the collection it was called on, unchanged. Any other result must be an object, such as a collection or a promise, and is returned as today.

- **`0`, `0n` and `NaN` are refused**, in the types and at run time with `ORM.ARGUMENT_INVALID`. `stock && q.where({ stock })` with `stock = 0` would drop the filter, and nobody returns a number to mean "skip".
- **A result type that includes `false` next to `undefined` or `null` is refused** in the types. It is what `published && q.where({ published })` gives for an optional boolean, where `false` would drop the filter; `published !== undefined && …` gives only `false` and compiles. This also refuses some correct and ordinary code: an optional flag that decides whether to add another filter, such as `onlyMine && q.where({ authorId: me })`, whose fix is `onlyMine === true && …`, and `since && flag && …`, whose fix is `since !== undefined && flag && …`. The fix is short, the silent alternative reads or changes extra rows, and the rule can be relaxed later but not added. The error must say what to write, so the hint goes in the type the compiler prints.
- **An `any` value** must not turn the result of `with` into `any`, because later calls would lose their types and the refusal of `deleteAll()`. The result is then the receiver's type.
- **A function that returns nothing**, such as `(q) => { q.where({ status }); }`, is a compile error, because a forgotten `return` would drop the filter.
- **The result type**, with `Out` the type the function returns: with no falsy member it is `Out`, as today, so terminals and fragments are unaffected. Otherwise it is the receiver's type when the rest of `Out` is assignable to it, and a union of the two when it is not, as for a conditional `select` or `variant`.
- **A bulk write after a skipped filter.** The result is not known to be filtered unless the receiver already was, because a filtered collection is a subtype of the same collection without the fact (ADR 265). So `deleteAll()` is a compile error when the only filter is optional, and compiles after `where({ tenantId })`.
- **MongoDB.** `MongoCollection` gains `with`, with the same rules. The run-time check in section 4 refuses a bulk write after a skipped filter.

TypeScript forgets a check on a mutable property inside a nested callback, so `input.since && q.where((a) => a.createdAt.gte(input.since))` does not compile, even when the property is `readonly`. The destructured form does, and so does the object form, `q.where({ status: input.status })`. The documentation destructures first, and says why.

This keeps the control flow in the user's JavaScript. ADR 259 rejected a `when(value, fn)` method because it moves control flow into the query API, and rejected `where(undefined)` as a no-op because it adds an overload to every `where` and `orderBy` and covers only those two methods. `with` is one method, already takes a function, and covers every chaining method. ADR 259's example of a conditional inside `with` gets shorter: `search && posts.where(...)` in place of a ternary that ends in `: posts`. A fragment that may return a falsy value is run only through `with`; calling it directly may give `undefined`.

### 2. A filter value may not be `undefined`: run time

Every place that turns a caller's object into a condition refuses a field whose value is `undefined`, before any statement is built:

- `where(object)`, `first(object)` and `firstOrThrow(object)` on SQL collections, and through them include refinements, the relation mutator's `where`, fragments and `prepared.first(filter)`. `first()` and `first(undefined, configure)` stay a read of the first row, but `first(filter)` with a `filter` that is `undefined` is refused.
- The relation filters `some`, `every`, `none` and `count`: an `undefined` field in their object form, and an argument that was passed but is `undefined` or otherwise not an object or a function. Today `some(undefined)` means "has any". `some()` with no argument keeps that meaning.
- `whereUnique` and the unique-key check `hasCompleteUniqueKey`.
- Nested `connect` and `disconnect` criteria, and a `disconnect(undefined)`, which today unlinks every related row as `disconnect()` does. Each public method checks this itself, before it forwards its arguments, so that `variant('x').disconnect()` still works.
- `cursor(object)`: a cursor with every field `undefined` throws `ORM.CURSOR_VALUE_MISSING`, as a partly `undefined` one already does. A dropped cursor makes a pagination loop return the first page forever. `cursor({})` stays the documented no-op.
- A `where` or `first` callback that returns anything but a condition, and a non-condition passed to `and`, `or` or `not`. Today `where((a) => status && a.status.eq(status))` silently adds nothing in JavaScript; the error points to `with`.
- Contributed collection methods, which build their own conditions. pgvector's `<field>_nearest(vector, maxDistance)` refuses a `maxDistance` that was passed as `undefined`; leaving it out stays allowed. ADR 272 gains the principle for authors: a method must not drop a condition because an argument is `undefined`.
- A prepared statement's parameter bound to `undefined`, refused with `RUNTIME.PREPARE_MISSING_PARAM` in both families. On MongoDB it can match documents that lack the field.
- `where(object)` on MongoDB collections, including the keys of an embedded document used as a filter value, and the items of a list used as one.

Comparisons with an `undefined` operand are refused the same way:

- the SQL ORM's built-in comparisons, on fields, in the `tools.fns` a callback receives (in the ORM's own `createOrmFunctions` wrapper, because the functions below it also serve the query builder) and in `having`, and an `undefined` item in an `in` or `notIn` list;
- contributed operations such as `ilike`: refused when the expression they build holds a parameter whose value is `undefined`. An option that was left out creates no parameter, so this needs no declaration from the operation's author;
- the MongoDB ORM's field filters: the filter's value is checked first, for every operator and path, through plain objects and arrays, because some paths and operators skip the encoder. Values of `Json` fields are excluded.

`null` keeps its meaning: "is null".

The error is `ORM.ARGUMENT_INVALID` with `meta: { model, field, method, problem: 'undefined-filter-value' }`, where `field` is a dotted path for a nested key. For a comparison, `problem` is `'undefined-comparison-value'` and `meta.operator` names it; `model` and `field` are present where they are known.

**The fix text puts the required value first.** Suggesting `with` for a value that was meant to be there leads back to the bug: `.with((q) => email !== undefined && q.where({ email })).first()` returns an arbitrary user. Example for `where`: message "Cannot filter Article on status: its value is undefined"; why "Leaving the field out would match rows the filter does not name."; fix "If status is required, check it before the query. If the filter is optional, write .with((q) => status !== undefined && q.where({ status })), which matches more rows when there is no value. To match rows that have no value, pass null." Calls that name one row (`first(object)`, `firstOrThrow(object)`, `whereUnique`, `connect`, `disconnect`) leave out `with`. So do the relation mutator's `where`, which has no `with`, and relation filters, whose text says to put the whole relation condition inside `with`. The hints in the types follow the same order.

The refusal is one function per family that every place above calls. The two SQL object-filter compilers (`shorthandToWhereExpr` and `toRelationWhereExpr`) also differ in how they bind values and name errors; merging them is not needed here, so they stay separate and both call it.

**Why `undefined` does not mean "is null".** A developer coming from Active Record expects that, and MikroORM does it by default. We refuse because:

- Prisma 7 code is full of `where: { tenantId, status }`, where `undefined` means "leave this out". Read as "is null", each one a user misses while upgrading returns wrong rows with no error. Refused, each one names the field and shows the fix.
- JavaScript already has a way to say "no value": `null`.
- `with` covers the optional filter, so a remaining `undefined` is most likely a mistake.
- A refusal can be relaxed inside 8.x. The reverse cannot be done.

TypeORM, Knex and Objection also refuse it.

### 3. A filter value may not be `undefined`: compile time

Catching mistakes in queries while they are written is the reason to use a typed ORM, so a value that may be `undefined` is a compile error wherever section 2 refuses it and the argument is an object or a comparison value. This holds with and without `exactOptionalPropertyTypes`, which is off by default and not part of `strict`.

- A key whose value may be `undefined` is refused: `where({ status })` with `status: string | undefined`.
- An optional property is accepted: an object of type `{ status?: string }` compiles, because the key may simply be missing, which is fine. TypeScript cannot tell a missing key from a present `undefined` there, so the run-time check covers it. A filter built up in a variable of type `ShorthandWhereFilter` compiles for the same reason.
- `null`, expression operands, `{}` and narrowed values compile. Wrong value types and unknown fields stay errors.

The signatures this covers in SQL are `where`, `first`, `firstOrThrow` and their `prepared` forms, the relation filters, the relation mutator's `where`, and `connect` and `disconnect` criteria. Relation filters are typed `Record<string, unknown>` today, so they take the related model's filter type instead, which also catches a misspelled field. `cursor` takes the model's value types in place of `unknown`, with its own wording for a possibly-`undefined` value. On MongoDB, `where(object)` gets the same refusal; the fields of an embedded document are typed `unknown`, so inside one only the run-time check applies.

**The compile errors must lead to the fix**, because most users meet this here. The one on `where` says in words that the value may be `undefined`; that a required value is checked before the query; that an optional filter goes in `with`, which then matches more rows; and that `null` matches rows that have no value. A required value comes first, because `with` on a delete by key deletes more rows when the key is missing. The one on a bulk write with no filter names `where` and `where(all())`, where today it prints only `HasWhere`.

**This was the riskiest assumption in the design**, so it was tested in the real client first. It holds with and without `exactOptionalPropertyTypes`, inside custom collection classes, include refinements, named namespaces, generic helpers and emitted declarations, and completion of field names is unchanged (relation filters gain it).

The cost, in type instantiations with TypeScript 5.9.3:

| | Before | As built in slice 1 |
| --- | --- | --- |
| Demo application | 1,356,643 | 1,208,680 (-10.9%) |
| Client package | 3,140,814 | 3,260,686 (+3.8%) |
| First `where({ … })` on a model | 1,330 | 1,687 |
| Each further `where({ … })` | 0 | 69 |

In the MongoDB client (slice 4), the first `where({ … })` on a model costs 343 more instantiations than before and each further one 62, and type-checking the `retail-store` example costs 1.7% more (111,296 to 113,233).

Every case of `test/type-perf` stays within its budget on TypeScript 5.9 and 7.0, with no anchor raised, and the cost does not grow with the schema. The demo is cheaper than before because the two relation mutator interfaces now declare their variance; without that it would cost 4.8% more. The type parameter that holds the given object is constrained to `object` and not to the filter type, because TypeScript evaluates the constraint as well, which cost about 4,000 instantiations for each model.

What stops compiling besides a possibly-`undefined` value is listed in the upgrade instruction, for example a generic wrapper around `with` whose result has no constraint, and `prepared[method]()` with a computed method name.

What the types cannot see, and the run-time check covers: an optional property, a variable annotated with the filter type, a value in a generic helper whose type parameter allows `undefined`, and `flag ? variable : {}`, which TypeScript reduces to `{}` before it checks the call.

### 4. A bulk or first-row write refuses to run without a filter

`updateAll`, `updateAndCount`, `deleteAll`, `deleteAndCount`, `updateFirst` and `deleteFirst` on a collection, in both ORMs, throw `ORM.WHERE_MISSING` before anything is sent, unless the collection holds at least one condition that is not trivially true, or was marked with `where(all())` (section 5).

- A condition is trivially true if it is an `AND` whose parts are all trivially true. That covers `and()`, `all()` and the nothing that `where({})` leaves behind, so a callback that returns `and(...conditions)` with an empty list is refused.
- `where({ tenantId }).where({}).deleteAll()` runs: the collection holds a real condition, and deletes what that condition names.
- On MongoDB, `where(all())` does not satisfy `updateFirst` and `deleteFirst`: the MongoDB ORM takes no `orderBy` before them (`#rejectWindowing`), so they could only pick an arbitrary document; this can be relaxed if the ORM gains a sort for them.
- A `variant(...)` condition does not count. A variant names a kind of row, not a filter the caller wrote, so `db.Task.variant('bug').deleteAll()` is refused like `db.Task.deleteAll()`, and deleting every bug is `db.Task.variant('bug').where(all()).deleteAll()`. `variant()` sets no `hasWhere` in the types either, so `variant(...).deleteAll()` is a compile error as well. This change was planned in the polymorphism project; this project makes it, because it must land before the release candidate.
- The SQL types already refuse a write on a collection that is not known to be filtered. That stays, and this check covers what the types cannot see.
- The check is one function per collection class, called first by each method. `deleteAll` and `updateAll` throw when called; the others, being async, reject before the ORM call is set up.

Upserts and creates:

- SQL `upsert` finds its row by the conflict columns, and a preceding `where` limits which rows it may write. It needs no filter and is not affected, except that `where({ tenantId: undefined }).upsert(...)` and `.create(...)` now refuse the `undefined`. Today the dropped filter also drops the check that the written rows are inside it.
- MongoDB `upsert` finds its document by the filter. It throws `ORM.WHERE_MISSING` unless the collection holds a condition beyond the `variant(...)` one; `where(all())` does not satisfy it. MongoDB's collection state gains a field that records the variant's condition, as SQL's has.

Nested writes on a to-many relation:

- `updateAll` and `deleteAll` without a `where` keep changing every row related to the parent, as documented: the parent is the filter. With a `where` that came out empty, such as `posts.where({}).deleteAll()`, they throw `ORM.WHERE_MISSING`, also after `variant(...)`, whose condition does not count once `where` was called; the relation mutator records that `where` was called, because today an empty one leaves no trace.
- `updateFirst` and `deleteFirst` keep their own refusal, which adopts the trivially-true rule and moves from `ORM.ARGUMENT_INVALID` with `problem: 'missing-where'` to `ORM.WHERE_MISSING`. A `variant(...)` condition does not count there, as today.

`ORM.WHERE_MISSING` has `meta: { model, method }`. Example: message "Cannot deleteAll Post: its filter has no condition"; why "deleteAll changes every row that matches the filter, and this filter has no conditions."; fix "Add a where with at least one condition. To change every row on purpose, write where(all()) before deleteAll()." Where `where(all())` is not available, the fix does not mention it: MongoDB's `updateFirst`, `deleteFirst` and `upsert`, and nested writes. A nested `where({}).deleteAll()` says to remove the `where` to change every related row.

Nested `connect` and `disconnect`, and `whereUnique`, keep their own errors for a missing or incomplete criterion: they name one row, so `where(all())` is no answer to them. An `undefined` field is reported first, as section 2 says.

### 5. Changing every row on purpose: `where(all())`

```ts
import { all } from '@prisma/orm-postgres/orm-client';

await db.Article.where(all()).deleteAll();
await db.Article.where(all()).updateAll({ archived: true });
```

- `all()` is the filter function the client already exports next to `and`, `or` and `not`. It now returns its own condition, which `where` recognises as "every row, on purpose" and records in the collection's state. An empty `and()`, `where({})` and a filter that came out empty stay "no condition", so a filter built from data never produces it: someone has to write `all()` in the code. Code can still choose it by mistake, for example by returning `all()` as the fallback of a condition, as the Better Auth adapter does for an empty `where`; such code then means every row, and the documentation warns against it. The key that marks the condition (a `Symbol.for` string) stays the same through 8.x, because two copies of the package must recognise each other's `all()`.
- `where(all())` is a `where`, so its type is `Filtered<Self>`, and `HasWhere` and `Filtered` keep meaning that a `where` was called. The compile error for a write with no filter names `where(all())`.
- It is allowed after another `where` or `variant(...)`, where it narrows nothing further: `db.Task.variant('bug').where(all()).deleteAll()` deletes every bug.
- In SQL it satisfies `updateFirst` and `deleteFirst`, choosing from every row: `Job.where(all()).orderBy((j) => j.createdAt.asc()).deleteFirst()` removes the oldest job.
- `all()` keeps working inside `or(...)`, as a condition that is always true.
- On MongoDB, `where(all())` sends `all()`'s own node, `_id $exists: true`, the same filter the query builder's unqualified writes send. It does not satisfy `updateFirst` and `deleteFirst` there, because the MongoDB ORM takes no `orderBy` before them (`#rejectWindowing`), so they could only pick an arbitrary document; this can be relaxed if the ORM gains a sort for them.

**Why not plain `Article.deleteAll()`?** It is the most natural way to write it, and Active Record's way. But a collection whose optional filter was skipped *is* the plain collection, in its type and at run time. Each of these is a compile error today, looks filtered, and would delete every article:

```ts
db.Article.with((q) => status && q.where({ status })).deleteAll();
(search ? db.Article.withTitle(search) : db.Article).deleteAll();   // the example in ADR 265
db.Article.withStatus(undefined).deleteAll();                       // withStatus(s?) { return s ? this.where({ status: s }) : this; }
```

Marking the result of a skipped `with` would cover only the first. Plain `deleteAll()` can be allowed later in 8.x if a way to tell them apart turns up; taking it away again could not be done.

**Why not `Article.all().deleteAll()`?** `all()` runs a read and returns its rows, so this would read as "load every article, then delete them".

**Why not a new method, such as `everyRow()`?** The project already says "all" for this: `all()`, `deleteAll`, `updateAll`. A method would add a second way to say which rows a write covers, next to `where`.

## Decisions this changes

- **ADR 259** (query fragments): `with` accepts a falsy result; its conditional examples get shorter. `when` and `where(undefined)` stay rejected.
- **ADR 265** (a collection keeps its class through the chain) leaves open whether to refuse a write with no condition at run time. This decides it, and widens what `hasWhere` means.
- **ADR 272** gains the guidance for authors in section 2, and **ADR 175** records that `with` joins the shared interface.
- **ADR 299** and its two entries in the ADR index (no `Prisma.skip`): the decision stands. It gives as its reason that skip "only made sense for Prisma 7's object-style queries", but Prisma 8 has object filters too, and it says that no document names what to use instead. It gains both: `with` is what to use, and the reason is that the test belongs in the user's JavaScript, not in a special value.
- **The SQL ORM client README**: the sentence "A collection's own `where({}).updateFirst()` is not refused" is reversed; the sections on the type state, `with` and nested writes are updated. The doc comment on `upsert` that says it is refused after `where()` is corrected.
- **The error reference**: `ORM.WHERE_MISSING` covers both ORMs and nested writes; `ORM.ARGUMENT_INVALID` lists the two new problems and drops `missing-where`; `ORM.CURSOR_VALUE_MISSING` covers a cursor with every field `undefined`.
- **The shipped `prisma-8` skill**: `queries-postgres.md` and `queries-mongo.md` teach optional filters with the side-by-side table, and `where(all())`; the passage on an empty cursor and the row for `missing-where` in `debug.md` are corrected. The upgrade notes gain the instruction below, and the rc.17 to rc.18 instruction that teaches `rows.where({}).updateAndCount(data)` is changed to `rows.where(all()).updateAndCount(data)`, which works in that release too.
- **The public documentation** (the prisma/web repository) needs the same table, findable by "optional filters", `Prisma.skip` and `strictUndefinedChecks`. That is a pull request there, tracked in the plan.

## What else changes in this repository

- `packages/9-public/@prisma/orm-better-auth` turns an empty Better Auth `where` into `all()` and runs its writes through it. Its empty `where` already becomes `all()`, which now means every row, so `updateMany` and `deleteMany` with no clauses keep working. `update` and `delete`, which are for one record, must not use it: with no clauses they are refused. A clause `not_in []` builds an always-true `and()` today, which the check would refuse; it becomes `notIn` with an empty list. 
- Tests that write after `where({})` use `where(all())`: `methods-updateManyAndReturn.test.ts` and `model-with-no-fields.types.test-d.ts`. `test/filters.test.ts` ("maps nulls, skips undefined") is inverted, and the nested `where({}).deleteFirst()` refusal in `single-row-writes-graph.test.ts` moves to the new code.

## What users change

- A filter value may no longer be `undefined`. Such a field used to be left out. For an optional filter, write `.with((q) => email !== undefined && q.where({ email }))`. To match rows with no value, pass `null`. The same holds for comparisons such as `eq(undefined)`, and for a cursor whose fields are all `undefined`.
- These are refused too: a relation filter or `disconnect` given `undefined`, a `where` callback that returns no condition, pgvector's `_nearest` given an `undefined` distance, and a prepared parameter bound to `undefined`. Leave the argument out, or add the call only when there is a value.
- A misspelled field or a value of the wrong type in the object form of a relation filter is now a compile error.
- The compiler does not find every case. An object typed with optional properties (`where(input)` with `input: { status?: string }`), a variable annotated with the filter type, and plain JavaScript fail only when the call runs. Search for `where(` and `first(` given a variable. Turning on `exactOptionalPropertyTypes` finds more of them, where the object is built.
- A write after `where({})` or a filter that came out empty throws `ORM.WHERE_MISSING`. To change every row on purpose, write `where(all())`.
- `ORM.ARGUMENT_INVALID` with `problem: 'missing-where'` is now `ORM.WHERE_MISSING`.

## Alternatives considered

- **`undefined` means "leave this field out", with a check on the write.** Prisma 7's default plus a guard. `first({ email: undefined })` still returns an arbitrary user, and `where({ tenantId: undefined, status: 'draft' }).deleteAll()` still deletes every tenant's drafts.
- **`undefined` means "is null".** Section 2.
- **A marker value: `where({ status: optional(status) })`, or `ifDefined(status)` after the Lit directive of that name.** The shortest to write, but it is `Prisma.skip` with the test built in, and it needs rules for what a half-empty relation filter means: with no `tag`, `some({ name: optional(tag) })` could mean "has any tag". `with` skips the whole condition, so the question does not come up.
- **A helper that returns an object to spread, or strips `undefined` from one.** It writes each field twice, or hides which filters are optional, and works only for equality.
- **A method such as `whereIfDefined(since, (a, since) => …)`**, as in Slick and Laravel. It moves control flow into the query API, which ADR 259 rejected.
- **Plain `if` with a reassigned query**, Kysely's answer. It still works, and it breaks the chain.
- **Refuse `where({})` in `where` itself, for reads too.** It would refuse filters built from data that are legitimately empty before a read.

## Acceptance criteria

1. Every row of the reproduction table, and its MongoDB equivalent, has a test that fails on `main` and passes after the change, and asserts that no statement or command was sent. So does every other refusal in sections 2 and 4, including `some(undefined)`, `disconnect(undefined)`, a `where` callback that returns `undefined`, `having` and `ilike` with `undefined`, a nested `where({}).deleteAll()`, a prepared parameter bound to `undefined`, and MongoDB `variant(...).upsert(...)` with no further filter.
2. Type tests show each accepted and refused form of section 3 in the SQL client, in a custom class, and in a project without `exactOptionalPropertyTypes`, and record the printed error messages.
3. Every Prisma 8 example in "At a glance" compiles, and returns the right rows with and without each value, including `false` and `0`. The same examples written with `input.<field>` are tested too, and any that does not compile is documented.
4. For `with`: each of `undefined`, `null`, `false` and `''` leaves the collection unchanged; a bulk write after a skipped filter is refused by the SQL types, and at run time in both ORMs; `0`, `0n` and a function that returns nothing do not compile; a terminal inside `with` keeps its type.
5. `where(all()).deleteAll()` and `where(all()).updateAll(...)` change every row against a real database in both ORMs, and an empty `and()` does not count as `all()`.
6. `variant(...).deleteAll()` is refused and `variant(...).where(all()).deleteAll()` runs, in both ORMs, and nested to-many `updateAll` and `deleteAll` without a `where` still run.
7. Better Auth's `updateMany` and `deleteMany` with no clauses, and `deleteMany` with an empty `not_in`, still work; `update` and `delete` with no clauses are refused.
8. The type-checking cost of sections 1 and 3 is measured and recorded in section 3, and type-checking the demo costs no more than 5% over the release before.
9. An agent given only the shipped skill and the error texts converts a Prisma 7 list endpoint, with an optional string, number and boolean filter, and the result filters correctly on `false` and `0`. Given a `where({ tenantId, id }).deleteAll()` whose `id` may be `undefined`, it adds a check and does not use `with`.
10. The documents in "Decisions this changes" are updated and the upgrade instruction is published.

## Open questions

None.

## References

- Linear TML-3425 and TML-3909. GitHub prisma/orm#30784 and prisma/orm#30994.
- ADR 175, 259, 265 and 299; `docs/reference/error-reference.md`.
