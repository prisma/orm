# Prisma 8 — Queries (Postgres)

> Load this guide when `db.ts` imports from `@prisma/orm-postgres/runtime`.

Shared concepts (result consumption, script teardown, cross-target pitfalls, capability gaps) live in [`queries.md`](./queries.md).

## Key Concepts

**Postgres** (`postgres({ contract, ... })` from `@prisma/orm-postgres/runtime`):

- **`db.orm.<ns>.<Model>`** — ORM, PascalCase model name (`db.orm.public.User`). Fluent `.where(...).select(...).orderBy(...).all()`, fully typed against `Contract`. Default lane for CRUD with relations.
- **`db.sql.<ns>.<table>`** — SQL builder, lowercase storage name (`db.sql.public.user`). Produces a *plan*. A plan that returns rows (`select`, or a write with `.returning(...)`) runs through `db.query(plan)`; a write with no `RETURNING` runs through `db.execute(plan)`, which resolves `{ affectedRows }`. Use when the ORM is too high-level — explicit `JOIN`, computed projections, row locks on a plan. The SQL builder has no set operations (`UNION`, `INTERSECT`, `EXCEPT`), no window functions (`OVER (...)`) and no `WITH`; write those as raw SQL with ``db.raw.sql`…` `` (see *A raw-SQL lane* in [`queries.md`](./queries.md)).

Reach for the ORM first; drop to `db.sql` when the ORM can't express the shape. Lane choice is local — one query function picks one lane, not the whole app.

**Lane decision table:**

| Need | Choose | Why |
| --- | --- | --- |
| Standard CRUD with relations | **ORM (`db.orm.<ns>.<Model>`)** | Highest ergonomics; fully typed; model-shaped. |
| Eager-load related records | **ORM `.include(...)`** | Composes with `.where` / `.select` / `.orderBy` / `.limit` per branch. |
| Aggregate (count, sum, avg) | **ORM `.aggregate(...)`** | Typed result; works with grouping (`.groupBy(...).aggregate(...)`). |
| `INSERT ... RETURNING` / `UPDATE ... RETURNING` typed result | **ORM mutations** (returns updated rows) or **`db.sql.<ns>.<t>.insert(...).returning(...)`** | ORM returns inserted/updated rows; SQL builder exposes `.returning(...)` explicitly. |
| Computed projection (e.g. `ST_Distance(location::geography, point::geography) AS meters`) alongside model fields | **SQL builder (`db.sql.<ns>.<t>`)** | The ORM projects model fields; arbitrary expression projection is the SQL builder's seam. |
| Complex `JOIN` | **SQL builder** | The ORM doesn't express arbitrary joins. |
| Postgres-specific feature (`LATERAL` joins, `DISTINCT ON`, row locks, custom aggregates) | **SQL builder**, falling back to extension operators when the extension provides them | DSL first; extensions can contribute operators (`postgis`, `pgvector`). |
| Set operation (`UNION`, `INTERSECT`, `EXCEPT`), window function (`ROW_NUMBER() OVER (...)`), `WITH`, aggregate `FILTER (WHERE ...)` | **Raw SQL (``db.raw.sql`…` ``)** | Neither the ORM nor the SQL builder expresses them. Declare the result columns with `.returnsRow({ ... })` so the rows stay typed. |

## Workflow — ORM reads

The concept: `db.orm.<ns>.<Model>` returns a *collection* you compose method-by-method. Each call returns a new collection (immutable chaining); the terminal verb (`.all()` / `.first()` / `.aggregate(...)`) issues the query. There is no `.count()` terminal on the collection — `count()` is an `include` reducer and an `aggregate(...)` operation (both below). Predicates are lambdas over a field proxy: `u.field.<op>(value)`.

```typescript
// src/queries/users.ts — one directory deep under src/, so the import is '../prisma/db'
import { db } from '../prisma/db';

// Find one record by primary key shorthand.
const user = await db.orm.public.User.first({ id: userId });
// Returns the full row or `null`.

// Find one matching a predicate.
const alice = await db.orm.public.User
  .where((u) => u.email.eq('alice@example.com'))
  .first();

// Find many with projection, sort, and limit.
const recentUsers = await db.orm.public.User
  .select('id', 'email', 'createdAt')
  .orderBy((u) => u.createdAt.desc())
  .limit(10)
  .all();
```

**Predicates** (`.where(...)`) come in two forms:

```typescript
// Lambda form — full expression power.
db.orm.public.User.where((u) => u.email.eq('alice@example.com'));

// Shorthand object form — equality on the named fields.
db.orm.public.User.where({ kind: 'admin' });
```

**Optional filters.** For equality filters that apply only when there is a value, pass them to `optionalFilters` inside `.with(...)`. It filters on each value that is set and skips each that is `undefined`; `null`, `0`, `false` and `''` are values to filter by:

```typescript
import { optionalFilters } from '@prisma/orm-postgres/orm-client';

const { status, stock, published } = input; // each may be undefined

const articles = await db.orm.public.Article
  .where({ tenantId })
  .with(optionalFilters({ status, stock, published }))
  .all();
```

Its types refuse a field the model does not have and a value of the wrong type, as `where` does. When every value is `undefined`, the collection is unchanged. Inside a method of a collection class, where the collection is `this`, the fields are checked only when the query runs, with `ORM.FIELD_UNKNOWN`.

**Name the fields you allow; never pass a request object.** `optionalFilters(req.query)` would let the caller filter on any field of the model, including ones the endpoint does not expose, so the types refuse an object typed `any` or with an index signature. Destructure the fields first, as above.

**Keep a required filter in `.where(...)`, never in `optionalFilters`.** `.where` refuses `tenantId` when it is missing; `optionalFilters({ tenantId, status })` would drop it and return every tenant's rows.

For anything other than equality (a range, text search, a list, a relation condition), write the test yourself inside `.with(...)`, which leaves the collection unchanged when the function returns `undefined`, `null`, `false` or `''`:

```typescript
const { status, published, since, search, tag } = input; // destructure first; each may be undefined

const articles = await db.orm.public.Article
  .where({ tenantId })
  .with(optionalFilters({ status, published }))
  .with((q) => since && q.where((a) => a.createdAt.gte(since)))
  .with((q) => search && q.where((a) => a.title.ilike(`%${search}%`)))
  .with((q) => tag && q.where((a) => a.tags.some({ name: tag })))
  .all();
```

Which test to write:

- **`value !== undefined && …` is always right.** It keeps `null`, `''`, `0` and `false` as values to filter by, as Prisma 7 did. Use it for identifiers, numbers and booleans.
- **`value && …`** is the short form for text and dates where a blank means "no filter", such as a search box.
- **`flag === true && …`** is for an optional boolean that decides whether to add another filter, as in `onlyMine === true && q.where({ authorId: me })`.

The compiler refuses the short form for a number and for an optional boolean. Destructure the input first: TypeScript forgets a check on `input.since` inside a nested function.

**A filter object may not hold `undefined`.** Prisma 7 left such a field out. Here it throws `ORM.ARGUMENT_INVALID` when it runs, and does not compile when the type shows it: "this value may be undefined; if it is required, check it before the query; if the filter is optional, use with(), which then matches more rows; to match rows that have no value, pass null". Choose by what the value means:

- **Required:** check it before the query, and stop when it is missing.
- **Optional filter:** `.with(optionalFilters({ … }))` for equality, `.with(...)` for anything else. There is no `Prisma.skip`.
- **Rows that have no value:** pass `null`.

**Never put a required value in `.with(...)` or `optionalFilters`.** `.where({ tenantId }).with(optionalFilters({ id })).deleteAll()` deletes everything the tenant has when `id` is missing.

Coming from Prisma 7:

| Prisma 7 | Prisma 8 |
| --- | --- |
| `deleteMany({ where: { tenantId, id } })`, `id` required but typed optional | `if (id === undefined) throw …`, then `.where({ tenantId, id }).deleteAll()` |
| `deleteMany()` | `.where(all()).deleteAll()`, or `.where(all()).deleteAndCount()` for the number ([every row](#workflow--orm-writes)) |
| `where: { authorId: null }` | `.where({ authorId: null })` |
| `where: { tenantId, status, authorId }`, the last two optional | `.where({ tenantId })`<br>`.with(optionalFilters({ status, authorId }))` |
| `where: { createdAt: { gte: since, lte: until } }` | `.with((q) => since && q.where((a) => a.createdAt.gte(since)))`<br>`.with((q) => until && q.where((a) => a.createdAt.lte(until)))` |
| `where: { title: { contains: search, mode: 'insensitive' } }` | ``.with((q) => search && q.where((a) => a.title.ilike(`%${search}%`)))`` |
| `...(search && { OR: [{ title: … }, { body: … }] })` | ``.with((q) => search && q.where((a) => or(a.title.ilike(`%${search}%`), a.body.ilike(`%${search}%`))))`` |
| `status: { in: statuses }` | `.with((q) => statuses && q.where((a) => a.status.in(statuses)))` |
| `tags: tag ? { some: { name: tag } } : undefined` | `.with((q) => tag && q.where((a) => a.tags.some({ name: tag })))` |
| `published` (boolean or `undefined`) | `.with(optionalFilters({ published }))` |
| `cursor: { id: lastId }, skip: 1`, `lastId` optional | `.with((q) => lastId !== undefined && q.cursor({ id: lastId }))`, with no `skip`: the page starts after the cursor's row |
| `include: { comments: { where: { approved } } }` | `.include('comments', (c) => c.with(optionalFilters({ approved })))` |

`.with(...)` applies or skips a whole condition. Optional parts inside `or(...)` or a relation filter are plain JavaScript, which the compiler does not check for a lost `0` or `false`, so write `!== undefined`:

```typescript
.with((q) => (title !== undefined || slug !== undefined) && q.where((a) => or(
  ...(title !== undefined ? [a.title.eq(title)] : []),
  ...(slug !== undefined ? [a.slug.eq(slug)] : []),
)))
```

With neither value this returns every row. To return none, stop before the query.

**A comparison or a callback may not drop a condition either.** `a.status.eq(undefined)`, `fns.eq(a.status, undefined)`, `a.title.ilike(undefined)`, an `undefined` item in `.in([...])` and a comparison in `having` given `undefined` throw `ORM.ARGUMENT_INVALID` (`problem: 'undefined-comparison-value'`); pass `null` to `eq` or `neq` for "has no value". A `where` callback that returns no condition, such as `(a) => status && a.status.eq(status)`, throws `problem: 'not-a-condition'`; put the test in `.with(...)` and return a condition. When the types show them, both are compile errors: "if this value may be undefined, check it before the query, or put the whole where inside with()" for `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like`, `in` and `notIn`, and "the function must return a condition; if the filter is optional, move the test into with()" for a callback. A prepared statement run with a parameter set to `undefined` throws `RUNTIME.PREPARE_MISSING_PARAM`; for a value to write, pass `null`.

Operators on the field proxy include `.eq`, `.neq`, `.lt`, `.lte`, `.gt`, `.gte`, `.like`, `.ilike`, `.in([...])` (or a prepared list parameter, see *Prepared `in` with a list parameter*), `.isNull()`, `.isNotNull()`. Extensions add target-specific operators on extension-typed columns (`postgis`'s `.stWithin(...)`, `.stCovers(...)`, `.stDistance(...)`, `.stDistanceMeters(...)`, `.stDwithinMeters(...)` and the rest, listed in `node_modules/@prisma/orm-extension-postgis/README.md`), and `pg_trgm` adds trigram operators on every text field (`.trgmSimilar(...)`, `.trgmDistance(...)`; in the SQL builder, `fns.trgmSimilar(f.title, q)`), as do `unaccent` (`fns.ilike(fns.unaccent(p.name), fns.unaccent(q))`) and `fuzzystrmatch` (`.fuzzyLevenshtein(...)`, `.fuzzySoundex()`). PostGIS also adds the aggregates `stExtent` (`null` over zero rows), `stUnion` and `stCollect`, usable in `.aggregate(...)`, `.groupBy(...).aggregate(...)` and as include reducers. On a `pgvector` column: the distances `.cosineDistance(v)`, `.cosineSimilarity(v)`, `.l2Distance(v)`, `.negativeInnerProduct(v)`, `.innerProduct(v)` and `.l1Distance(v)`, each taking `{ precision: 'half' }` as an optional last argument, and `.vectorDims()`, `.vectorNorm()`, `.l2Normalize()`, `.subvector(start, count)` and `.binaryQuantize()`; `avg` and `sum` over a vector field aggregate element-wise. An operation's result in the ORM is a field of its codec, with that type's comparisons and operations; to pass one as another's argument, use the callback's `fns`: `where((p, { fns }) => fns.lt(fns.l2Distance(fns.l2Normalize(p.embedding), v), 1))`. The `Operations` section of `node_modules/@prisma/orm-extension-pgvector/README.md` lists them all. An extension's operations, aggregates and `using` methods exist only when the client registers its runtime: `postgres({ contract, url, extensions: [postgis] })`, with `postgis` from `@prisma/orm-extension-postgis/runtime`, and `pgvector` the same way from `@prisma/orm-extension-pgvector/runtime`.

**An operation's result is typed `T | null` when PostgreSQL can return null for it.** That is when a column or value you pass can be null: `fns.cosineDistance(f.embedding, v)` is `number | null` if `embedding` is nullable and `number` if it is required. PostGIS's `stDistance`, `stDistanceSphere` and `stDistanceMeters` are always `number | null`, because a distance to an empty geometry is null. A full-text search over several columns is never null. After an outer join, pass the joined column rather than an index over one column, with the index's `language`: `fns.fullTextRank(f.posts.body, q, { language: 'german' })`. The index does not know about the join, so its result is typed as never null; the column does not know the index's language, and without it `'english'` is used. In a `where`, a null condition leaves the row out. When you select a result, handle the null, or leave out those rows with `.where((f, fns) => fns.ne(f.embedding, null))`; the type stays `| null` after such a filter.

**Full-text search** is built into the Postgres target, on any text column: `.fullTextMatches(q)` is the predicate, `.fullTextRank(q)` scores a row so you can order by relevance, and `.fullTextHeadline(q)` returns the text with `<b>` around the matches. The argument `q` is a `tsquery`, built with a helper from `@prisma/orm-postgres/target/full-text`. A bare string is a type error, because Postgres would read it as `tsquery` syntax without lowercasing or stemming it. Pick the helper by where the text comes from:

- A search box: `websearchToTsquery(input)`. `"an exact phrase"`, `-excluded` and `or` work, and it never errors. `plaintoTsquery` requires every word; `phrasetoTsquery` requires the words in order.
- User input inside operator syntax, such as typeahead: the `tsquery` tag, `` tsquery`${term}:*` ``. The literal parts are trusted `tsquery` syntax you write. Each interpolated value becomes exactly one quoted term, so user input cannot add operators or break the syntax; an empty value adds no words, like a stop word. A value with several words becomes a phrase: `` tsquery`${'new y'}:*` `` gives `'new':* <-> 'y':*`, so the words must be adjacent and in order, and `:*` applies to each word. Do not put quotes around the interpolation yourself: `` tsquery`'${term}':*` `` is a syntax error for every input. Postgres `to_tsquery` then lowercases and stems every word. `` tsquery({ language: 'german' })`...` `` picks the configuration.
- Operator syntax you write in full: `toTsquery("'zebra' & !'graze'")`. Malformed text fails at execution, so never pass user input to it; use the `tsquery` tag for that.

The four parsers are also `fns` members in the SQL builder. Each takes the text (a string, or a text column of any kind, `varchar` included) and `{ language? }`, and binds the text as a parameter. The `tsquery` tag is an import in both the ORM and the SQL builder. A `tsquery` value read back from a query can be passed straight back as the query.

Each operation takes an options object as its second argument. `language` (default `'english'`) is the configuration for the column's `to_tsvector`, the expression the index covers; the parser's or tag's own `language` governs the query side, and the two normally match. It only accepts the configurations a stock PostgreSQL server ships with (`'simple'`, `'german'`, `'french'`, …); `fullTextRank` also takes `normalization` (the `ts_rank` bitmask, 0 to 63) and `coverDensity` (for `ts_rank_cd`); `fullTextHeadline` also takes `startSel`, `stopSel`, `maxWords`, `minWords` and `highlightAll`. Every one of them is written into the SQL as a literal, so anything invalid throws `RUNTIME.ARGUMENT_INVALID` when the query is built.

```typescript
import { tsquery, websearchToTsquery } from '@prisma/orm-postgres/target/full-text';

// ORM: filter by the search-box query, order by relevance. Build the query once and reuse it.
const q = websearchToTsquery(query);
const hits = await db.orm.public.Message
  .select('id', 'text')
  .where((m) => m.text.fullTextMatches(q))
  .orderBy((m) => m.text.fullTextRank(q).desc())
  .limit(20)
  .all();

// ORM: typeahead, the typed text as a prefix term.
const suggestions = await db.orm.public.Message
  .select('id', 'text')
  .where((m) => m.text.fullTextMatches(tsquery`${term}:*`))
  .all();

// SQL builder: the same query filters and highlights, so the snippet marks what selected the row.
const snippets = db.sql.public.message
  .select('id')
  .select('snippet', (f, fns) =>
    fns.fullTextHeadline(f.text, q, { startSel: '<mark>', stopSel: '</mark>', maxWords: 20 }),
  )
  .where((f, fns) => fns.fullTextMatches(f.text, q))
  .build();
```

Without an index Postgres recomputes `to_tsvector` for every row, and it only uses one whose expression is the same `to_tsvector` over the same configuration literal and the same column. `@@fullTextIndex` declares that index for you — pass it the field and, if you use one, the same language:

```prisma
@@fullTextIndex([text], name: "message_text_search")
@@fullTextIndex([text], where: sql`archived_at IS NULL`, name: "message_text_search_live")
```

Give the index and the operation the same `language`: a mismatch raises no error, the query silently falls back to a sequential scan.

In a TypeScript contract, the same helper from `@prisma/orm-postgres/contract-builder`:

```typescript
model('Message', { fields: { id, text } }).sql(({ cols }) => ({
  indexes: [fullTextIndex(cols.text, { name: 'message_text_search' })],
}));
```

**Searching several columns with weights.** One index can cover several columns. Each top-level item of the list is a weight group, strongest first; fields in a nested list share a weight:

```prisma
@@fullTextIndex([[title, subtitle], body], name: "post_search")
```

**Searching an index in the ORM: `using`.** Every collection has a method under `using` for each full-text index of its model's table, named after the index. It filters to the matching rows and orders them by relevance, best first, and returns the same collection, so it chains like `where`:

```typescript
const q = websearchToTsquery(query);
const posts = await db.orm.public.Post.select('id', 'title').using.post_search(q).limit(20).all();
const mine = await db.orm.public.Post.where({ userId }).using.post_search(q).all();
const users = await db.orm.public.User
  .include('posts', (posts) => posts.using.post_search(q).limit(3))
  .all();
```

The relevance order is added where the method is called: an `orderBy` before it sorts first, one after it breaks ties. A custom collection class stays the class, so `this.using.post_search(q)` works in a class method. A model with no full-text index has no full-text methods, and a misspelled name is a type error. Pass an optional argument only when there is a value (see `references/debug.md` for the error). `using` is reserved: a custom class cannot define its own `using`.

With pgvector registered in the client (`postgres({ ..., extensions: [pgvector] })`), `using` also has `<field>_nearest(vector, maxDistanceOrOptions?)` for each vector field: nearest first, by cosine distance unless the options name another. `embedding_nearest(v, 0.5)` keeps rows within cosine distance 0.5; `embedding_nearest(v, { distance: 'l2', maxDistance: 2 })` orders by Euclidean distance (`distance` is `'cosine'`, `'l2'`, `'innerProduct'` or `'l1'`). `{ precision: 'half' }` compares at half precision, and uses an index only on a `halfvec` expression index whose dimension is the column's, such as `` sql`("embedding"::halfvec(1536)) halfvec_cosine_ops` `` for `pgvector.Vector(1536)`. With a `where` on another column, a search through an HNSW index can return fewer rows than the limit; see `Nearest within a filter`. That section, `Nearest-neighbour search in the ORM` and `Indexes` of `node_modules/@prisma/orm-extension-pgvector/README.md` have the details.

With the PostGIS extension, `using` has `<field>_nearest(geometry, maxDistance)` or `<field>_nearest(geometry, { maxDistance })` for each geometry field, such as `db.orm.public.Cafe.using.location_nearest(here).limit(5)`: nearest first by the `<->` operator, which a GiST index on the field serves. Its `maxDistance` is in the units of the column's SRID, so degrees for SRID 4326; for a limit in metres, filter with `.where((c) => c.location.stDwithinMeters(here, metres))` before it.

**Searching an index by hand: name it.** For anything `using` does not do, such as another order or `fullTextHeadline`, name the full-text index and pass it to `fns.fullTextMatches` and `fns.fullTextRank` in place of a column. The operation searches the document the index was built over, with the index's weight groups and language, so the query always matches the index, Postgres uses it, and a title match ranks above a body match. The index states its language, so passing `language` with one is a type error. An index of another type, or a name the model's table does not have, is a type error too.

In the ORM, every `where` and `orderBy` callback receives a second argument `{ fns, indexes }`: `fns` is the SQL builder's functions, and `indexes` holds the indexes of the model's table under the name the contract gave each, `name:` or `map:`. A value from `fns`, such as a rank, has `.asc()` and `.desc()`:

```typescript
const q = websearchToTsquery(query);
const posts = await db.orm.public.Post
  .select('id', 'title')
  .where((_p, { fns, indexes }) => fns.fullTextMatches(indexes.post_search, q))
  .orderBy((_p, { fns, indexes }) => fns.fullTextRank(indexes.post_search, q).desc())
  .limit(20)
  .all();
```

The same argument reaches the callbacks inside an include refinement, a fragment and a relation filter (`some`, `every`, `none`), where the index's columns follow the alias the ORM gives the related table. A condition from `fns` combines with the ORM's `and`, `or` and `not`. The body of a fragment for any model (`db.fragment(fields, body)`) gets `fns` but no indexes.

In the SQL builder, a table's `indexes` holds the same references:

```typescript
const post = db.sql.public.post;
const posts = post
  .select('id', 'title')
  .where((_f, fns) => fns.fullTextMatches(post.indexes.post_search, q))
  .orderBy((_f, fns) => fns.fullTextRank(post.indexes.post_search, q), { direction: 'desc' })
  .build();
```

An index read from an aliased table searches that alias's columns, so `post.as('p').indexes.post_search` works in a self-join.

To search several columns that no index covers, build the document with `fullTextDocument` from `@prisma/orm-postgres/target/full-text`, which takes the weight groups of columns, and pass the language in the options: `fns.fullTextMatches(fullTextDocument([[f.title, f.subtitle], [f.body]]), q, { language: 'english' })`. Postgres uses an index only for a query over the same document, so a document with another grouping, order or language than an index runs without it, and raises no error. `fullTextHeadline` stays per column. One column, `fns.fullTextMatches(f.title, q)` or `row.title.fullTextMatches(q)`, searches that column and uses a single-field index with the same language.

**There is no `.between(a, b)` operator.** Express ranges either as two chained `.where(...)` clauses (the idiomatic form — clauses AND-compose) or with the `and(...)` combinator inside one clause:

```typescript
// Chained .where() — each clause AND-composes with the previous one.
await db.orm.public.Sale
  .where((s) => s.day.gte(start))
  .where((s) => s.day.lte(end))
  .all();

// Equivalent with an explicit `and(...)` inside one clause.
import { and } from '@prisma/orm-postgres/orm-client';
await db.orm.public.Sale
  .where((s) => and(s.day.gte(start), s.day.lte(end)))
  .all();
```

The two forms emit the same SQL. Pick chained `.where()` when each clause adds a separate condition that reads as its own thought; pick `and(...)` when one logical predicate happens to have two parts and you want the visual grouping. Don't reach for a `between` helper — there isn't one.

**Combinators** (`and`, `or`, `not`) compose predicates, and **relation predicates** (`.some(...)`, `.none(...)`, `.every(...)`) recurse into a relation. `.some()` and `.none()` take an optional predicate — `u.posts.none()` means "has no posts", `u.posts.some()` means "has at least one" — while `.every(...)` requires one: `u.posts.every((p) => p.published.eq(true))`. The combinators are exported from the database package's `orm-client` subpath:

```typescript
import { and, or, not } from '@prisma/orm-postgres/orm-client';

await db.orm.public.User
  .where((u) =>
    and(
      or(u.kind.eq('admin'), u.email.ilike('%@example.com')),
      not(u.posts.none((p) => p.title.ilike('%draft%'))),
    ),
  )
  .all();
```

**Sorting and pagination.** `.orderBy(...)` accepts a single lambda or an array of lambdas. Each calls `.asc()` / `.desc()` on a field, an extension-operation result, a to-one relation's field, or a to-many relation's `count(...)`. Every `.asc()` / `.desc()` takes `{ nulls: 'first' | 'last' }`. `.limit(n)` limits; `.offset(n)` offsets.

```typescript
await db.orm.public.Post
  .where((p) => p.authorId.eq(userId))
  .orderBy([(p) => p.createdAt.desc(), (p) => p.id.desc()])
  .limit(20)
  .all();
```

**Cursor pagination.** Call `.cursor({ field: lastValue })` after `.orderBy(...)` to resume from a known position. `.cursor(...)` and `.distinctOn(...)` require a prior `orderBy` — the type system enforces this on the collection they are called on, so a cast on the argument does not get past it. Direction (forward or backward) follows the sort: ascending order means "greater than the cursor value", descending means "less than".

```typescript
const page1 = await db.orm.public.Post
  .orderBy((p) => p.createdAt.desc())
  .limit(20)
  .all();

const last = page1[page1.length - 1]!;
const page2 = await db.orm.public.Post
  .orderBy((p) => p.createdAt.desc())
  .cursor({ createdAt: last.createdAt })
  .limit(20)
  .all();
```

**Ordering by a relation.** A to-one relation (`1:1`, `N:1`) exposes the related model's orderable fields; a to-many relation (`1:N`, `N:M`) exposes `count(predicate?)`, through the junction for `N:M`. One hop only. Each lowers to a correlated scalar subquery, so the main query gains no join.

```typescript
await db.orm.public.Post
  .orderBy([(p) => p.author.name.asc(), (p) => p.id.asc()])
  .all();

await db.orm.public.User
  .orderBy((u) => u.posts.count((p) => p.views.gt(10)).desc())
  .all();

await db.orm.public.User
  .orderBy((u) => u.tags.count().desc())
  .all();

await db.orm.public.User
  .orderBy((u) => u.invitedBy.name.desc({ nulls: 'last' }))
  .all();
```

A missing related row (null foreign key) orders as `NULL`. To-one relations have no `count`; to-many relations expose no fields.

Cursor keys must match fields in the active `orderBy`. For a composite `orderBy`, pass a value for each ordering column — a partial cursor seeks only on the columns you supply, which gives an incomplete keyset. An empty cursor object is a no-op: you get the unfiltered first page back. A field whose value is `undefined` throws `ORM.CURSOR_VALUE_MISSING`; for a cursor the first page does not have, write `.with((q) => lastId !== undefined && q.cursor({ id: lastId }))`. `cursor()` keys on plain columns only: it throws `ORM.ARGUMENT_INVALID` when an active order is a relation field, a relation `count(...)`, an extension-operation result (`fullTextRank`, vector distance) or sets `nulls`. `distinctOn()` throws the same only when one of its leading orders, as many as there are `distinctOn` columns, is not a plain column; relation, count and operation orders after them are fine. Paginate those orders with `.limit(n).offset(n)`.

**`.first()` vs `.first({ pk })` vs `.all()`.** Use `.first()` for a single row (issues a `LIMIT 1`); use `.first({ pk })` for primary-key lookups; reserve `.all()` for the genuine many case (no implicit `LIMIT`).

## Workflow — Eager-loading relations (`.include`)

The concept: `.include('<relation>', (branch) => branch.<chain>)` adds a relation branch to the parent query. The branch is its own collection — compose `.where` / `.select` / `.orderBy` / `.limit` on it just like the parent.

```typescript
await db.orm.public.User
  .select('id', 'email')
  .include('posts', (post) =>
    post
      .select('id', 'title', 'createdAt')
      .orderBy((p) => p.createdAt.desc())
      .limit(5),
  )
  .limit(10)
  .all();
// → Array<{ id, email, posts: Array<{ id, title, createdAt }> }>
```

**Reduce a to-many relation to a scalar.** A refinement callback may return a *reducer* — `count()`, `sum(field)`, `avg(field)`, `min(field)`, `max(field)`, plus the lossless `countBigInt()`, `sumBigInt(field)`, and `avgDecimal(field)` — instead of a collection. The parent's relation field then carries that one value rather than an array. Reducers exist only inside an `include(...)` callback; calling one elsewhere throws.

```typescript
await db.orm.public.User.include('posts', (posts) => posts.count()).all();
// → Array<{ ...user, posts: number }> — a parent with no posts reads 0

await db.orm.public.User.include('posts', (posts) => posts.sum('views')).all();
// → Array<{ ...user, posts: number | null }>

await db.orm.public.User.include('posts', (posts) => posts.avg('views')).all();
// → Array<{ ...user, posts: number | null }>

await db.orm.public.User.include('posts', (posts) => posts.min('views')).all();
await db.orm.public.User.include('posts', (posts) => posts.max('views')).all();
// → Array<{ ...user, posts: number | null }>

// The lossless form, for a total that may outgrow a JS number:
await db.orm.public.User.include('posts', (posts) => posts.sumBigInt('views')).all();
// → Array<{ ...user, posts: bigint | null }>

// Several sub-views of one relation at once:
await db.orm.public.User.include('posts', (posts) =>
  posts.combine({ recent: posts.limit(3), total: posts.count() }),
).all();
// → Array<{ ...user, posts: { recent: Post[]; total: number } }>
```

A reducer's result type is the one the target declares for that aggregate — the same types *Workflow — Aggregates* tabulates below, including the `null` a field-taking reducer answers for a parent with no related rows. The reducer set is read from the contract, so an operation a target or extension contributes shows up as a reducer under its own name, with no client change.

Nested includes (e.g. `User → posts → comments`) need no setup. On Postgres, SQLite and MySQL the ORM loads a read and all its includes in one statement. On a database whose adapter does not report the `jsonAgg`, `outerReferencesInDerivedTables` and `jsonAggWithoutTruncation` capabilities (MariaDB), it runs one statement per relation instead; `limit`, `offset`, `distinct` and reducers still run in SQL per parent there, but a `.prepared` read with includes is refused with `ORM.CAPABILITY_MISSING`.

**`operator does not exist: uuid = text`** (or `text = uuid`) from an `include` or a filter over a relation: the relation's two columns have types PostgreSQL cannot compare. A Prisma 7 schema with `relationMode = "prisma"` allows that, and Prisma 7's own `include` works there. Read the related rows with a second query, such as `db.orm.public.User.where({ id: post.authorId }).first()`.

## Workflow — ORM writes

```typescript
// Create — returns the inserted row.
const user = await db.orm.public.User.create({ id, email, displayName, kind, createdAt });

// Create with selected return — narrows the return shape.
const summary = await db.orm.public.User
  .select('id', 'email', 'kind')
  .create({ id, email, displayName, kind, createdAt });

// Update the first row the filter matches.
await db.orm.public.User.where({ id }).updateFirst({ email: newEmail });

// Update with selected return.
await db.orm.public.User
  .where({ id })
  .select('id', 'email', 'kind')
  .updateFirst({ email: newEmail });

// Delete the first row the filter matches.
await db.orm.public.User.where({ id }).deleteFirst();

// Upsert — typed by the create branch's shape.
await db.orm.public.User
  .select('id', 'email', 'kind', 'createdAt')
  .upsert({
    create: { id, email, displayName, kind, createdAt: new Date() },
    update: { email, displayName, kind },
  });
```

The ORM returns inserted / updated rows by default. The `.returning(...)` selector lives on the SQL builder (next section), where you build a plan and execute it explicitly.

**A write needs a filter on every code path.** `updateFirst`, `updateAll`, `updateAndCount`, `deleteFirst`, `deleteAll` and `deleteAndCount` compile only on a collection that is known to be filtered. A collection that is filtered on one path and not on another is not:

```typescript
const posts = search ? db.orm.public.Post.where({ title: search }) : db.orm.public.Post;
await posts.deleteAll(); // error: The 'this' context of type '...' is not assignable to method's 'this' of type 'CallWhereFirstOrPassAllToWhereForEveryRow & …'
```

Make the write only where the filter was applied, or filter on every path:

```typescript
if (search) {
  await db.orm.public.Post.where({ title: search }).deleteAll();
}
```

The same holds for an `if` with an early return, a `switch`, a loop, a reassigned `let`, and a filter inside `.with(...)` that may be skipped.

To change every row on purpose, say so with `.where(all())`, importing `all` from the ORM client as you import `and` and `or`. `deleteAndCount()` and `updateAndCount(...)` resolve to the number of rows, where Prisma 7's `deleteMany` and `updateMany` gave `{ count }`. A later filter narrows it, which is how to write a bulk write whose filter is optional:

```typescript
await db.orm.public.Session.where(all()).deleteAll();
await db.orm.public.Article.where(all())
  .with(optionalFilters({ status }))
  .updateAll({ archived: true });
```

Do not add `.where(all())` to get past the compile error: check first that the code is meant to change every row. An empty `and()` and `.where({})` do not say that every row is meant. Do not return `all()` as the fallback of a condition, as in `.where(filter ?? all())`: when the fallback is taken, it says every row. For an optional filter, use `.with(...)`, or `optionalFilters` inside it.

**A filter that came out empty is refused when the write runs.** After `.where({})`, a filter object built from data with no fields, or a callback that returns `and()` of an empty list, the write throws `ORM.WHERE_MISSING` before anything is sent. `.where({ tenantId }).where({})` still runs. A `.variant(...)` is not a filter: `.variant('bug').deleteAll()` does not compile, and is refused at run time, and `.variant('bug').where(all()).deleteAll()` deletes every bug. In a relation callback, `posts.deleteAll()` and `posts.updateAll(data)` without `.where` change every related row, and after a `.where` with no conditions they are refused; leave the `.where` out to mean every related row.

**A write refuses what it would ignore.** `updateAll`, `updateAndCount`, `deleteAll` and `deleteAndCount` change every row that matches the filter, and throw `ORM.ARGUMENT_INVALID` on a collection with a `limit`, an `offset`, a `cursor`, `distinct` or `distinctOn`; an `orderBy` is accepted. To change a page of rows, read their ids first and filter on them. `updateFirst` and `deleteFirst` change the one row `first()` returns, so the order, offset, cursor, `distinct` and `distinctOn` choose it; after `limit(0)` they change nothing and return `null`. `updateFirst` with a relation callback finds its row by the filter alone and throws on any of these and on an order.

**Setting values from SQL: the callback form.** `updateFirst`, `updateAll` and `updateAndCount` also take a callback `(model, { fns, indexes })`, the arguments of a `where` callback, that returns the values to set. It runs at most once per call, not once per row (`updateFirst` does not call it when a middleware answers the call), and its values go into one `UPDATE`:

```typescript
await db.orm.public.Post.where({ published: false }).updateAll((p, { fns }) => ({
  slug: p.title,
  title: 'Draft',
  views: fns.raw`${p.views} + 1`.returns('pg/int4@1'),
}));
```

A value is a plain value, another field of the same codec, an `fns` result of the field's codec, or `fns.raw` with `.returns(codecId)`; there are no arithmetic functions, so an increment uses `fns.raw`. The values returned to `updateFirst` may sit beside relation callbacks, as in its object form. Inside a relation callback, the nested `updateFirst` and `updateAll` take the callback too, with the related model's fields; `upsert` takes the object form only. The object form of `updateFirst`, `updateAll` and `updateAndCount`, and of the nested `updateFirst` and `updateAll`, takes the same values as the callback, expressions too; `upsert` takes plain values only. A value must match the field's codec and nullability and, for a copy of another field, its input type, or the call is a type error. A field comparison such as `p.views.gt(100)` is a value for a Boolean field. The full rules and limits are in the ORM client's README, section [Updating with expressions](https://github.com/prisma/orm/blob/main/packages/3-extensions/sql-orm-client/README.md#updating-with-expressions).

### Deletes and key changes without foreign keys

This applies when `contract` in `prisma.config.ts` is `prisma7Schema(...)` and that schema's `datasource` has `relationMode = "prisma"` (or `referentialIntegrity = "prisma"`). The database has no foreign keys, and Prisma 8 does not carry out `onDelete` or `onUpdate` as the Prisma 7 client does: a delete succeeds and leaves the related rows. Carry the actions out yourself, in one `db.transaction(...)`.

1. In the Prisma 7 schema, find every relation field with `fields:` whose type is the model you change, `@ignore` ones and those of `@@ignore` models included. Do the same for each model whose rows you will delete, and for each whose foreign key you will write or clear if another relation's `references:` names that field. For that other relation, writing or clearing the key is a key change, also during a delete, because the row it points at stays: use its `onUpdate`, not its `onDelete`. With `Cascade`, write the same value into its rows, which may be null. The warning of `contract emit` names these fields and their actions, but not the model they point at. Leave out fields in a `view` with `Cascade` or `SetNull`: a view has no rows of its own to change. For one with `Restrict`, Prisma 7 refused while the view had a row, so check the view for one if the application relies on that.
2. Take the action the field writes, or the default: `onDelete` is `Restrict` when any field in `fields:` is required and `SetNull` when all are optional; `onUpdate` is `Cascade`.
3. First check that the row itself exists, and throw if it does not. Then check every `Restrict`, at every level, and throw if it has related rows. Only a throw rolls the transaction back: if you just skip the delete, the changes made before it are committed.
4. Then change the related rows, those furthest from the row first, and the row itself last:

| Action | Before a delete (`onDelete`) | Before a key change (`onUpdate`) |
|---|---|---|
| `Cascade` | Delete the related rows. | Write the new key into their foreign key fields. |
| `SetNull` | Set their foreign key fields to null. | Set their foreign key fields to null. |

For example, `Profile.user` is `Restrict`, `Post.author`, `Attachment.post` and `Audit.user` are `Cascade`, `Comment.author` is `SetNull`, and `Audit` is `@@ignore`, so it is not in `tx.orm` and is changed through its table in `tx.sql`:

```typescript
await db.transaction(async (tx) => {
  const { User, Post, Attachment, Comment, Profile } = tx.orm.public;

  if (!(await User.where({ id }).first())) {
    throw new Error(`User ${id} does not exist`);
  }
  if (await Profile.where({ userId: id }).first()) {
    throw new Error(`User ${id} has a profile`);
  }

  const posts = await Post.where({ authorId: id }).select('id').all();
  const postIds = posts.map((post) => post.id);
  await Attachment.where((attachment) => attachment.postId.in(postIds)).deleteAndCount();
  await Post.where({ authorId: id }).deleteAndCount();

  const audits = tx.sql.public.Audit.delete()
    .where((f, fns) => fns.eq(f.userId, id))
    .build();
  await tx.execute(audits);

  await Comment.where({ authorId: id }).updateAndCount({ authorId: null });
  await User.where({ id }).deleteAndCount();
});
```

`.in([])` matches no row, so an empty list needs no check. An id is set like any other field: `User.where({ id }).updateAndCount({ id: newId })`.

That still misses a row another transaction adds at the same time, which a foreign key would refuse. A row whose parent is gone gives `null` from `include`, even where the type has no `null`.

## Workflow — Polymorphic models

A base model with `@@discriminator` has variants, models with `@@base`. `references/contract.md` shows how to declare them. Here `Bug` is stored in `Task`'s table, and `Feature` has a table of its own.

| Collection | Rows |
| --- | --- |
| `db.orm.public.Task` | every task, typed as the union of the variants |
| `db.orm.public.Bug` | only bugs, with `Task`'s fields and relations and `Bug`'s own |
| `db.orm.public.Task.variant('bug')` | the same collection as `db.orm.public.Bug`; the argument is the value in `@@base(Task, "bug")` |

```typescript
const { Task, Bug, Feature } = db.orm.public;

for (const task of await Task.all()) {
  if (task.type === 'bug') console.log(task.severity); // narrowed by the discriminator
}

await Bug.where({ severity: 'high', title: 'Crash' }).all();
await Bug.create({ title: 'Crash', severity: 'high' });
await Feature.where({ id }).updateAll({ title: 'Later', priority: 4 }); // writes both tables
await Feature.where({ id }).deleteAll(); // deletes the row in both tables
```

**Reading**

- Do not add a filter on the discriminator to `Bug`, and do not call `.variant(...)` on it: that is a compile error.
- The variant's own fields work wherever a field does: `where`, `select`, `orderBy`, `groupBy` and `having`, `distinct`, `distinctOn`, `cursor`, aggregates, include reducers, `orderByField`, `optionalFilters`, update data and the declared fields of `db.fragment`. `updateFirst` also takes the variant's own relations.
- `.select(...)` and `.include(...)` before `.variant(...)` stay in the result type.
- A relation to a variant, such as `features Feature[]` on `Person`, is narrowed the same way in includes, relation filters and nested writes.

**Creating**

- **Create only through a variant:** `Bug.create(...)` or `Task.variant('bug').create(...)`. `create`, `createAll`, `createAndCount` and `upsert` on `Task` do not compile, and throw `ORM.VARIANT_REQUIRED`. A default on the discriminator does not change that.
- In a nested write, name the variant too: `tasks: (tasks) => tasks.variant('bug').create({ ... })`. A relation to a variant needs no `.variant(...)`: `features: (features) => features.create({ ... })`.
- Leave the discriminator out of the data. The client sets it.
- Give every field the variant declares required, unless it has a default or a relation callback supplies it. Without it the call does not compile, and throws `ORM.FIELD_REQUIRED`.
- On a variant with its own table, `createAndCount` and the `onConflict` option are refused (`ORM.OPERATION_UNSUPPORTED`). Use `createAll` and count the rows.
- `upsert` creates or updates a row of the variant. When a row of another variant holds the key, it throws `ORM.VARIANT_KEY_CONFLICT` and leaves that row unchanged. Create values that break a constraint of the base table can fail with the database's own error first.

**Updating and deleting**

- A variant is not a filter: `Bug.deleteAll()` does not compile. Add a `.where(...)`, or `.where(all())` for every bug, with `all` from `@prisma/orm-postgres/orm-client`. In a nested write, `tasks.variant('bug').deleteAll()` needs none, because it changes only the parent's rows.
- On `Task`, an update takes only `Task`'s own fields. A delete removes the whole row, also in a variant's own table, through that table's cascading foreign key.
- In an update on a variant with its own table, a value can read only fields of the table it is written to. `Feature.where({ id }).updateAll((f) => ({ priority: f.id }))` throws `ORM.OPERATION_UNSUPPORTED`, because `priority` is in `features` and `id` is in `tasks`. Read the value first and pass it.
- Setting a field of either table applies the update defaults of both, the values the contract generates on update, such as a `temporal.UpdatedAt` field in each. The ORM client's README, section [Updating rows of a variant](https://github.com/prisma/orm/blob/main/packages/3-extensions/sql-orm-client/README.md#updating-rows-of-a-variant), has the one exception.

**Changing a row's variant.** The client does not do this: update data that sets the discriminator is a type error and throws `ORM.FIELD_IMMUTABLE`. Do one of these in a `db.transaction(...)`:

- **Delete the row and create it again** through the new variant, with the same key. Check first which rows reference it: a cascading foreign key deletes them, and a restricting one refuses the delete.
- **Write SQL with `tx.raw`**, which keeps the base row and what references it. Set the discriminator and the new variant's required fields in one `UPDATE` of the base table, and set to NULL the old variant's columns there that the new variant does not use. A column both variants map gets the new variant's value, once. When the old variant has its own table, delete its row there. When the new one has its own table, insert its row there with the same key. Rows that reference the old variant's own table are affected when you delete its row, so check them first.

```typescript
// A bug becomes a feature.
await db.transaction(async (tx) => {
  const { affectedRows } = await tx.execute(
    tx.raw.sql`UPDATE tasks SET type = 'feature', severity = NULL WHERE id = ${id} AND type = 'bug'`.affectedCount().build(),
  );
  if (affectedRows !== 1) throw new Error(`Task ${id} is not a bug`); // rolls back
  await tx.execute(
    tx.raw.sql`INSERT INTO features (id, priority) VALUES (${id}, ${priority})`.affectedCount().build(),
  );
});
```

## Workflow — Custom collection classes

A custom collection class gives a model its own named queries. Extend `Collection` and pass the class to the client with the `collections` option. `db.orm` then returns the class for that model, and so does `tx.orm` inside `db.transaction(...)`:

```typescript
import { Collection, type Filtered, type Ordered, type QueryFragment } from '@prisma/orm-postgres/orm-client';
import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './prisma/contract.d';
import contractJson from './prisma/contract.json' with { type: 'json' };

class PostCollection extends Collection<Contract, 'Post'> {
  byAuthor(userId: string) {
    return this.where({ userId });
  }

  newestFirst() {
    return this.orderBy((p) => p.createdAt.desc());
  }
}

export const contract = contractFromJson<Contract>(contractJson);
export const db = postgres({ contract, url: process.env['DATABASE_URL']!, collections: { Post: PostCollection } });

const { Post } = db.orm.public;
```

`postgresServerless({ contract, collections })` takes the same option, and every connection it opens uses the classes. The client's type carries the classes as its second type parameter: `PostgresClient<Contract, { Post: typeof PostCollection }>`. A parameter typed `PostgresClient<Contract>` still accepts a client with classes.

Class methods chain with each other and with the built-in methods, in any order, and after `.include(...)`:

```typescript
await Post.byAuthor(userId).newestFirst().limit(20).all();
await Post.where({ title }).byAuthor(userId).all();
await Post.include('user').newestFirst().all();
```

After `.select(...)` or `.variant(...)` the class methods are gone: those return the base `Collection` type. Call class methods before them. Inside an include refinement, the related collection is the base `Collection` type, not its registered class.

A variant model (declared with `@@base`) takes no class: `collections: { Bug: BugCollection }` is a type error, and the client throws `ORM.ARGUMENT_INVALID` when it is created. Register the class for its base model and call its methods before `.variant(...)`. That class can only hold methods that use the base model's fields; a query that uses the variant's own fields, such as `severity` on `Bug`, is a fragment made from the variant's collection and applied with `with`: `const critical = db.orm.public.Bug.fragment((bugs) => bugs.where({ severity: 'critical' }))`, then `db.orm.public.Bug.with(critical).all()`.

Inside a class body, a class method called on the result of another call loses what that call established. So a class method whose body chains two class methods loses the first call's facts for every caller: with `latest() { return this.byAuthor(id).newestFirst(); }`, `Post.latest()` is known to be ordered but not filtered. The same holds for `.prepared` after `.include(...)` inside the class: it describes the class's row without the included relation. Inside the class, follow a class method with built-in methods (`this.byAuthor(id).orderBy(...)`), or chain the class methods from outside the class, where they keep every fact.

`with(fn)` calls a function with the collection and returns its result. The function is a query fragment, described in Workflow — Query fragments below, of type `QueryFragment<In, Out>`, so a query can be written once and applied to any collection of that class:

```typescript
const newest: QueryFragment<PostCollection, Ordered<PostCollection>> = (posts) => posts.newestFirst();
await Post.with(newest).limit(20).all();
```

What a chain has established is part of its type. Write a filtered collection as `Filtered<C>` and an ordered one as `Ordered<C>`; `Filtered<C>` is `C & HasWhere`. A function that takes `Filtered<PostCollection>` accepts only a collection that is filtered, which may be with `.where(all())`:

```typescript
function deleteMatching(posts: Filtered<PostCollection>) {
  return posts.deleteAll();
}

await deleteMatching(Post.byAuthor(userId)).toArray();
```

## Workflow — Query fragments

A piece of a query used in several places is a function. Do not build a filter object and spread it into each query; write a function and pass it to `.where(...)`, `.orderBy(...)` or `.with(...)`. A **row fragment** is a function of the model accessor, and `.where(...)` and `.orderBy(...)` take it. A **query fragment** (a **fragment** for short) is a function from a collection to a collection, and `.with(...)` runs it. A **scope** is a fragment that only imposes conditions on the query, such as `createdSince` below, and is also run with `.with(...)`. When the condition is a function of one row and needs no declared fields, pass a row fragment to `.where(...)`. When the same condition should apply to every model that has some fields, write a scope: it declares the fields, checks them at run time, and returns the collection with the `Filtered` fact. `.with(...)` also runs what `.where(...)` cannot express, such as a shared `select` and `include`, an order, a limit or offset, or a variant.

**The same filter on several models.** Define a scope with `db.fragment(fields, body)`, on the client and on `tx`; the method is named `fragment` because it cannot know whether the body only filters. Declare each field the fragment needs with the same builder the schema uses, from the `field` and `type` that `@prisma/orm-postgres/contract-builder` exports, adding `.optional()` for a field that may be null. The body sees only those fields:

```typescript
import { field, type } from '@prisma/orm-postgres/contract-builder';

const createdSince = (since: Temporal.Instant) =>
  db.fragment({ createdAt: field.column(type.TimestamptzTemporal()) }, (rows) =>
    rows.where((r) => r.createdAt.gte(since)),
  );

await db.orm.public.User.with(createdSince(since)).all();
await db.orm.public.Post.with(createdSince(since)).deleteAll();
```

Pick the builder whose codec matches the field's codec in `contract.d.ts`: a PSL `TimestamptzTemporal` is `field.column(type.TimestamptzTemporal())` (`pg/timestamptz-temporal@1`), a `String` is `field.column(type.String())` (`pg/text@1`), a `Uuid` is `field.column(type.Uuid())` (`pg/uuid@1`). `field.column(columnType)` is the explicit form. A package that offers a fragment and does not import the database package writes `{ codecId: 'pg/text@1', nullable: false }`, with a codec of the contract. For a list field such as `String[]`, add `.many()` to the builder or `many: { elementNullable: false }` to the object; for a `String?[]`, whose elements may be null, add `.many({ elementsNullable: true })` or `many: { elementNullable: true }`. Without it the declaration does not match a list field, and with it the element nullability must match too. A list of value objects such as `Address[]` is stored as one `jsonb` value and is still a list: `field.column(jsonbColumn).many()`. The body may call `where`, `orderBy`, `limit` and `offset`. The result keeps the collection's class and records the filter, so `updateFirst` and `deleteFirst` are allowed after a fragment that filters. `updateAll`, `deleteAll` and their `AndCount` forms change every matching row and throw `ORM.ARGUMENT_INVALID` when the chain has a `limit`, `offset`, `cursor`, `distinct` or `distinctOn`, so do not put a limit in a fragment that will be followed by one of them. `updateFirst` and `deleteFirst` change the one row `first()` returns, so the order, offset, cursor, `distinct` and `distinctOn` choose it, and after `limit(0)` they change nothing and return `null`; `updateFirst` with a relation callback throws on an order, a limit, an offset, a cursor, `distinct` or `distinctOn`, because it finds its row by the filter alone. A model without the field, or with the field under another codec or nullability, is a compile error, and a run-time `ORM.FIELD_UNKNOWN`. A custom collection class carries no namespace in its type, so at compile time it matches only a field that every model of that name has, with the same codec and nullability, and its real namespace is checked at run time. The codec, the nullability, whether the field is a list and the nullability of its elements are compared; the column type's parameters are not, so `field.column(type.Char(36))` (`char(36)`) also matches a `char(10)` field.

For a filter used inside a larger `where`, a plain function of the row works too. Type the field with `CodecField<Contract, CodecId, Nullable>`, the type of any field with that codec:

```typescript
import { and, type CodecField } from '@prisma/orm-postgres/orm-client';

type CreatedAt = CodecField<Contract, 'pg/timestamptz-temporal@1'>;
const created = (since: Temporal.Instant) => (row: { createdAt: CreatedAt }) => row.createdAt.gte(since);

await db.orm.public.Post.where((p) => and(created(since)(p), p.title.ilike('%orm%'))).all();
```

Both forms check values against the codec's type, not the field's. For a field that narrows its codec's values, such as an enum stored as `pg/text@1`, they accept values the field would refuse: `row.kind.eq('superuser')` compiles even when `kind` has no such member. Write a filter on such a field inline, on the model, where the field's own type checks the value.

**The same `select` and `include` in several queries.** Define it once with `.fragment(...)` on the model's root collection, such as `db.orm.public.Post`, run it with `.with(...)`, and name its row with `CollectionRowOf`:

```typescript
import type { CollectionRowOf } from '@prisma/orm-postgres/orm-client';

const postSummary = db.orm.public.Post.fragment((posts) =>
  posts.select('id', 'title', 'createdAt').include('tags'),
);
type PostSummary = CollectionRowOf<ReturnType<typeof postSummary>>;

await db.orm.public.Post.where({ userId }).with(postSummary).limit(20).all();
await db.orm.public.User.include('posts', (posts) => posts.with(postSummary)).all();
```

The body receives the plain collection of the model, without a custom class's methods. Apply the fragment before `.select(...)`: it is refused on a collection `select` narrowed. A fragment made from a collection of the model is refused on a collection narrowed by `.variant(...)`; one made from `.variant('bug')` or from `Bug` applies to collections of that variant only, whichever way they were reached, and is refused elsewhere at run time with `ORM.ARGUMENT_INVALID`. Its result is always typed as the plain collection, even when the body keeps the row, so a custom class's methods are gone after it, and a filter or order applied before it is not recorded, although an earlier `.where(...)` still runs. `updateFirst` and `deleteFirst` are refused after it unless the body itself calls `where`, and `cursor` unless the body calls `orderBy`. For a filter on one model, use a class method or `db.fragment`. A fragment for one model refuses a collection of another model or namespace at run time with `ORM.ARGUMENT_INVALID`. Calling `.fragment(...)` on a collection with chained calls other than `.variant(...)` throws `ORM.ARGUMENT_INVALID`, because the fragment is built from the model alone; a filter, an order or an include before it, or a receiver typed by a type parameter such as `this` in a class method, is a compile error. Inside a class method, chain on `this` directly instead.

**A field to order by, from a request.** Pass the request's string to `orderByField` with the fields the endpoint allows. Do not index the field proxy with the raw string:

```typescript
import { orderByField } from '@prisma/orm-postgres/orm-client';

await db.orm.public.Post
  .orderBy(orderByField(db.orm.public.Post, input.orderBy, input.direction, ['title', 'createdAt']))
  .limit(20)
  .all();
```

Pass the request's direction string as it is; `undefined` means `'asc'`. The allowed list is required: without it a request could order by a secret field and learn its values from the order of the results. A name outside the list, a relation, a field that cannot be ordered, or a direction other than `'asc'` or `'desc'` throws `ORM.ARGUMENT_INVALID` before the query runs; answer it as a bad request. After `.variant(...)`, the variant's own fields can be named too: with `const features = db.orm.public.Task.variant('feature')`, `features.orderBy(orderByField(features, input.orderBy, input.direction, ['title', 'priority']))`.

## Workflow — Aggregates

```typescript
const totals = await db.orm.public.User.aggregate((aggregate) => ({
  totalUsers: aggregate.count(),
}));

const adminTotals = await db.orm.public.User
  .where({ kind: 'admin' })
  .aggregate((aggregate) => ({
    adminUsers: aggregate.count(),
  }));

// Group-by + aggregate.
const byKind = await db.orm.public.User
  .groupBy('kind')
  .having((having) => having.count().gte(minUsers))
  .aggregate((aggregate) => ({
    totalUsers: aggregate.count(),
  }));
```

`aggregate` exposes `.count()`, `.sum(field)`, `.avg(field)`, `.min(field)`, `.max(field)`, and the lossless `.countBigInt()`, `.sumBigInt(field)`, `.avgDecimal(field)`. Project the aggregates into named result keys; the result type narrows accordingly.

**The bare operations answer as JS numbers. The suffixed ones answer losslessly.** An aggregate's type is the one its target declares and its nullability matches SQL semantics, both read from the contract. On PostgreSQL:

| Aggregate | Type | Empty result |
| --- | --- | --- |
| `count()` | `number` | `0` |
| `countBigInt()` | `bigint` | `0n` |
| `sum(field)` over `int2` / `int4` / `int8` / `BigInt(as: number)` | `number \| null` | `null` (SQL `SUM` over zero rows is `NULL`) |
| `sumBigInt(field)` over any integer | `bigint \| null` | `null` |
| `sum(field)` over `float4` / `float8` | `number \| null` | `null` |
| `sum(field)` over a `Decimal` | `BigNumber \| null`; decimal `string \| null` over `Decimal(as: string)` | `null` |
| `sum(field)` over `BigInt(storage: numeric)` | `bigint \| null` — that column's own family | `null` |
| `avg(field)` over any integer | `number \| null` | `null` |
| `avg(field)` over a `Decimal` | `BigNumber \| null`; decimal `string \| null` over `Decimal(as: string)` | `null` |
| `avgDecimal(field)` over any integer or `numeric` | decimal `string \| null` | `null` |
| `avg(field)` over a float | `number \| null` | `null` |
| `sum(field)` / `avg(field)` over a pgvector vector | `number[] \| null`, summed or averaged element by element | `null` |
| `min(field)` / `max(field)` | the column's own type `\| null` — `text` where the column is `varchar` | `null` |

**`count()`, and `sum` over an integer column, throw outside ±(2^53 − 1) — they never round.** Those two are the results a guarded integer codec produces. The rows above the guard does not reach: `sum` over `numeric`, `BigInt(storage: numeric)`, or a float column, and every `avg`, which is a fraction already. The error is `RUNTIME.DECODE_FAILED` (`… value must be an integer within the safe integer range, got …`), and it fires on the include path too. That is the trade the defaults make: a `number` you can compare, serialise, and do arithmetic with, and a loud failure instead of a quietly wrong total. Switch that one call to `sumBigInt` / `countBigInt` where the magnitude is real.

**Float and Decimal columns keep their own family.** `sum` over `numeric` answers in the column's own codec, a `BigNumber` for a bare `Decimal` and decimal text for `Decimal(as: string)`, and `sum` over `float8` is still a `number` — the defaults policy is about integers, and a column whose author chose `numeric` already chose its representation.

**SQLite states the same policy.** `count`, `sum` over integers, and `avg` all read as `number`; `countBigInt` and `sumBigInt` are there too. There is no `avgDecimal` — SQLite has no exact decimal type, so the method does not exist on a SQLite contract.

**The ORM's `having(...)` stays a `number`.** Its comparand is typed `number` outright, whatever result type the aggregate carries, so `having.count().gte(minUsers)` takes a plain number — the value is inlined as a SQL literal and compared inside the database. Only the aggregate's *result*, the value that reaches your code, carries its target's type. The lossless variants are projection-only and have no HAVING method at all.

**The SQL builder types its comparands differently.** `fns.gt(a, b)` types both operands from one codec, so a literal compared against an aggregate follows that aggregate's result codec — `fns.gt(fns.count(), 1)`, not `1n`. That applies in `having(...)`, in `where(...)`, and inside any larger expression.

Nullability isn't a typing bug — it's faithful to what the database returns. Coalesce client-side when you want zero-fill:

```typescript
const revenue = await db.orm.public.Sale
  .where((s) => s.day.gte(start))
  .aggregate((a) => ({ total: a.sum('amount') }));
// revenue.total: number | null

const safe = revenue.total ?? 0;   // ← apply at the consumption site, not in the aggregate spec.
```

If `?? 0` is showing up on every aggregate, that's a signal you're calling `sum` (or peers) over potentially-empty filters — which is exactly when SQL returns NULL. The pattern is correct; the typing is honest.

## Workflow — SQL builder (`db.sql.<ns>.<table>`)

The concept: `db.sql.<ns>.<table>` is a table-shaped builder that produces a *plan*. The plan is a serialisable description of the query (AST + parameters); you run it through the client. Pick the method by the result the plan declares: `db.query(plan)` for rows (it returns the same `AsyncIterableResult` as `.all()`, so `await` it for an array), `db.execute(plan)` for a write with no `RETURNING` (it resolves `{ affectedRows }` and returns no rows). The builder gives you the lanes the ORM doesn't express — explicit `JOIN`, arbitrary expression projection, target-specific operations through extension helpers — without dropping to raw SQL.

```typescript
// src/queries/posts.ts — adjust the relative import to match file depth.
import { db } from '../prisma/db';

// Select with predicate and limit.
const plan = db.sql.public.post
  .select('id', 'title', 'userId', 'createdAt')
  .where((f, fns) => fns.eq(f.userId, userId))
  .limit(limit)
  .build();

const rows = await db.query(plan);
```

The `.where(...)` callback receives `(fields, fns)` — `fields` is the field proxy (column references), `fns` is the operator namespace (`fns.eq`, `fns.ne`, `fns.gt`, …). Extensions inject extension-shaped helpers into the same `fns` namespace (`fns.stDistanceSphere`, `fns.cosineDistance`, etc.).

### Prepared `in` with a list parameter

A prepared statement (see *Prepared statements* in [`queries.md`](./queries.md)) can take a whole list as one parameter. Declare it with `many: { elementNullable }`; the value is an array, and one statement serves every list length. Use it for "rows whose id is in this list" instead of a fixed list of placeholders, which fixes the length in the SQL. When a list's length or values matter to the query plan, a literal `IN` list may plan better.

The example uses the demo schema's ids, `Uuid` in its Prisma schema (`pg/uuid@1`); use your id column's codec id, which must match the column's exactly.

```typescript
const ids = { codecId: 'pg/uuid@1', many: { elementNullable: false } } as const;

// SQL builder: in / notIn take a list expression of the left operand's codec.
const postsByUser = await db.prepare({ ids }, (p) =>
  db.sql.public.post.select('id', 'title').where((f, fns) => fns.in(f.userId, p.ids)).build(),
);

// ORM: in / notIn on a scalar field take the same list parameter.
const usersExcept = await db.prepare({ ids }, (p) =>
  db.orm.public.User.where((u) => u.id.notIn(p.ids)).select('id', 'email').prepared.all(),
);

const rows = await postsByUser.query(db.runtime(), { ids: userIds });
```

- It renders `= ANY($1::uuid[])` for `in` and `<> ALL($1::uuid[])` for `notIn`, with the same results as `IN` / `NOT IN`; an empty array matches no row for `in` and every row for `notIn`.
- The SQL builder also takes a list column on the right: `fns.in(p.tag, f.tags)`, with `p.tag` a scalar parameter declared `{ tag: 'pg/text@1' }` and `tags` a hypothetical `String[]` column (the demo schema has none). The left operand must be an expression (a column or a parameter), not a plain value.
- The SQL builder's `fns.eq` / `fns.ne` compare a list column with a list parameter, another list of the same element type, or an array: `fns.eq(f.tags, p.tags)`.
- The ORM takes a list parameter only on a scalar field, and only when neither the list nor its elements may be null (`nullable` absent or `false`, `elementNullable: false`); anything else is a compile error. At run time a nullable or element-nullable list parameter, one on a list field and one in a comparison other than `in` / `notIn` fail with `ORM.FILTER_UNSUPPORTED`; the codec match is checked by the types only.
- A list parameter needs `db.scalarList` in the contract's required capabilities (`postgres15` to `postgres18` all include it); without it `prepare` throws `ORM.CAPABILITY_MISSING`. SQLite, MySQL and MariaDB have no list parameters.
- Passing a value that is neither an array nor `null` fails when the statement runs, with `RUNTIME.ENCODE_FAILED`. `null` is not checked at run time, as for a single-value parameter: it binds SQL `NULL` and matches no row.
- A list of enum values uses the enum column's codec. The demo's `user_type` enum is stored as text (`@@type("pg/text@1")`), so a list of `User.kind` values is `{ codecId: 'pg/text@1', many: { elementNullable: false } }`. A native PostgreSQL enum column (`pg/enum@1`) also names its database type in `typeParams`, as the column does: for a native enum type `user_type`, `{ codecId: 'pg/enum@1', typeParams: { typeName: 'user_type' }, many: { elementNullable: false } }` renders `= ANY($1::"user_type"[])`.
- A list of `char(n)` values is cast to `bpchar[]`, PostgreSQL's `character` with no length, so no element is cut short.

### `INSERT` / `UPDATE` / `DELETE` with `RETURNING`

```typescript
// Insert and return selected columns. `insert()` takes an array of rows.
const plan = db.sql.public.user
  .insert([{ email, displayName, kind }])
  .returning('id', 'email')
  .build();
const [row] = await db.query(plan);

// Update with predicate and returning.
const updatePlan = db.sql.public.user
  .update({ email: newEmail })
  .where((f, fns) => fns.eq(f.id, userId))
  .returning('id', 'email')
  .build();
const rows = await db.query(updatePlan);

// Delete with predicate, no RETURNING — `execute` resolves the affected count.
const deletePlan = db.sql.public.user
  .delete()
  .where((f, fns) => fns.eq(f.id, userId))
  .build();
const { affectedRows } = await db.execute(deletePlan);
```

Each row must include every column that is not nullable and has no default; leaving one out is a type error that names the column. A value typed `T | undefined` for such a column is also an error, so narrow it first.

`.returning(...)` requires the contract to require `db.returning`. `postgres15` to `postgres18` list it.

### Computed projections and joins

```typescript
// Project a computed expression alongside model fields. Ordering by distance (the <-> operator) lets a GiST index on location serve the order; distance is in the SRID's units, so away from the equator its order can differ from the order in metres.
const plan = db.sql.public.cafe
  .select('id', 'name')
  .select('meters', (f, fns) => fns.stDistanceMeters(f.location, point))
  .orderBy((f, fns) => fns.stDistance(f.location, point), { direction: 'asc' })
  .orderBy((f) => f.id, { direction: 'asc' })
  .limit(limit)
  .build();
const rows = await db.query(plan);

// Self-join: alias both sides, and read each side through its alias.
db.sql.public.post
  .as('p1')
  .innerJoin(db.sql.public.post.as('p2'), (f, fns) => fns.ne(f.p1.userId, f.p2.userId))
  .select((f) => ({ first: f.p1.id, second: f.p2.id }))
  .build();
```

The SQL builder's `.orderBy(column, { direction, nulls })` takes the same null placement: `.orderBy('invited_by_id', { direction: 'asc', nulls: 'first' })` renders `ORDER BY "invited_by_id" ASC NULLS FIRST`.

## Workflow — Transactions

The concept: `db.transaction(fn)` opens a transaction and passes a `tx` context to the callback. `tx` offers the client's query members with the same types, and each runs inside the transaction: `sql`, `orm` (with the client's custom collection classes), `raw`, `prepare`, `query(plan)` (rows) and `execute(plan)` (affected count), plus `toSql`, `enums` and `nativeEnums`. A prepared statement runs on what it is given, so `ps.query(tx, params)` runs inside the transaction. See *Workflow — Transactions* in `references/runtime.md` for raw SQL and `tx.prepare`. The transaction commits on the callback's successful return and rolls back on any thrown error.

```typescript
await db.transaction(async (tx) => {
  const user = await tx.orm.public.User.create({ id, email });
  await tx.orm.public.Post.create({ userId: user.id, title: 'hello' });

  // SQL-builder plan inside the transaction — no RETURNING, so `execute`.
  const plan = tx.sql.public.post.update({ status: 'archived' })
    .where((f, fns) => fns.lt(f.createdAt, cutoff))
    .build();
  const { affectedRows } = await tx.execute(plan);

  // If anything throws, all three operations roll back.
});
```

The callback's return value passes through `db.transaction(...)`. Capture inserted ids out of the callback and use them downstream after commit.

`tx.transaction(async (inner) => ...)` runs work in a savepoint inside the transaction, to any depth; `inner` has the same members as `tx`. If its callback throws, only its work rolls back, the error is rethrown, and `tx` can go on: below, the user is committed and the post is not. Await it before using `tx` again: while it runs, `tx` rejects work with `RUNTIME.TRANSACTION_SUSPENDED`. It takes no options.

```typescript
await db.transaction(async (tx) => {
  await tx.orm.public.User.create({ id, email });
  await tx
    .transaction(async (inner) => {
      await inner.orm.public.Post.create({ userId: id, title: 'draft' });
      throw new Error('discard the post');
    })
    .catch(() => {});
});
```

Do the same for a statement that may fail, such as an insert that can hit a unique constraint. Catch the error outside the nested call, continue only for the failure you expect, and rethrow the rest:

```typescript
await db.transaction(async (tx) => {
  try {
    await tx.transaction((inner) => inner.orm.public.User.create({ id, email }));
  } catch (error) {
    // Your constraint's name: <table>_<column>_key unless the schema or a migration names it.
    // The table has the model's name, case included, unless @@map sets another.
    const emailTaken = error instanceof Error && 'constraint' in error && error.constraint === 'User_email_key';
    if (!emailTaken) throw error;
  }
  await tx.orm.public.Post.create({ userId: authorId, title: 'welcome' });
});
```

Catching the error of a statement sent directly on `tx`, or inside the nested callback, does not work. On `tx`, PostgreSQL has aborted the transaction, so later statements on `tx` fail too, nothing is stored and `db.transaction(...)` rejects with `RUNTIME.TRANSACTION_COMMIT_FAILED`. Inside the nested callback, the nested call rejects with that code.

After a nested call rejects, `tx` can still be used, unless undoing the nested work failed too: then `tx` rejects with `RUNTIME.TRANSACTION_CLOSED`. For several statements that may each fail, await one nested call before starting the next: `Promise.allSettled` over them hides that all but the first were refused with `RUNTIME.TRANSACTION_SUSPENDED`.

To read a row and then write it without another transaction changing it in between, lock it when you read it. The lock lasts until the transaction ends; outside a transaction it is released when the statement ends.

```typescript
await db.transaction(async (tx) => {
  // ORM: locks only the model's own rows (`FOR UPDATE OF "product"`).
  const product = await tx.orm.public.Product.where({ id }).forUpdate().first();

  // SQL builder: the same lock on a plan.
  const [row] = await tx.query(
    tx.sql.public.product.select('id', 'stock').where((f, fns) => fns.eq(f.id, id)).forUpdate().build(),
  );

  // Work queue: claim the next unclaimed job, skipping jobs other workers hold.
  const job = await tx.orm.public.Job.where({ state: 'queued' })
    .orderBy((j) => j.createdAt.asc())
    .forUpdate({ skipLocked: true })
    .first();
});
```

The four methods are `forUpdate()`, `forNoKeyUpdate()`, `forShare()` and `forKeyShare()`, each with `{ nowait: true }` or `{ skipLocked: true }`. On the ORM a lock cannot be combined with `include`, `groupBy`, `aggregate`, `distinct`, `distinctOn` or a mutation terminal (`ORM.LOCK_INCOMPATIBLE`).

## Namespace-aware accessors

On Postgres both `db.sql` and `db.orm` are keyed by storage namespace (the Postgres schema) — always, not only when a contract declares more than one. A model outside any `namespace { }` block is in `public`:

```typescript
// db.sql.<namespace>.<table>
const plan = db.sql.public.user.select('id', 'email').build();
const authPlan = db.sql.auth.users.select('id', 'token').build();
const rows = await db.query(plan);

// db.orm.<namespace>.<Model>
const user = await db.orm.public.User.create({ id: 1, email: 'a@x.io' });
const authUser = await db.orm.auth.User.create({ id: 2, token: 'tok' });
```

There is no flat `db.sql.user` / `db.orm.User` on the Postgres package (`Db` is "one facet per storage namespace, and nothing else"); reaching for one is a type error. The flat spelling belongs to SQLite, whose database package exposes its single unbound namespace directly — see `references/queries.md` § *Namespace-aware accessors*.

Cross-namespace relations (e.g. `public.Profile` → `auth.User`) follow the same `.include()` syntax; the ORM resolves the correct schema-qualified join automatically.

## Common Pitfalls (Postgres)

1. **Reaching for the lower-level lane when the ORM would have done.** The ORM covers most CRUD shapes; drop to `db.sql` only for shapes the ORM can't express. Default to the ORM.
2. **Using `.all()` when you wanted one row.** `.all()` issues no implicit limit. Use `.first()` or `.first({ pk })`.
3. **Coalescing `count()` with `?? 0` "just in case".** `count()` is `number`, not `number | null` — SQL answers an empty set with `0`. The `?? 0` belongs on `sum` / `avg` / `min` / `max`, and its zero should match the aggregate's own type (`0` for an integer sum, `0n` for `sumBigInt`, `'0'` where the result is a decimal string).
4. **Reaching for `.between(a, b)` on a field proxy.** It doesn't exist. Either chain `.where((m) => m.field.gte(a)).where((m) => m.field.lte(b))` or use `and(m.field.gte(a), m.field.lte(b))` inside one `.where()` clause.
5. **Importing `and` / `or` / `not` from an internal package.** They are exported from `@prisma/orm-postgres/orm-client`; do not import them from a platform package such as `@prisma/orm-family-sql`.
6. **Trying to `db.sql.from(tables.user)`.** That surface does not exist. The builder is table-shaped: `db.sql.<ns>.<tableName>.select(...)`. There is no `db.schema.tables` either.
7. **Reading rows with `execute`.** Plans run through the client: `db.query(plan)` for rows, `db.execute(plan)` for a non-returning write (`{ affectedRows }`). Inside a transaction, `tx.query(plan)` / `tx.execute(plan)`. `execute` never yields rows — a `select` or `.returning(...)` plan passed to it gives you statistics, not data.
8. **Setting `capabilities: { lateral: true }` in `prisma.config.ts`.** The ORM config (`ormConfig({...})`) does not take `capabilities`. The contract lists every capability it requires, usually `+postgres18` and `+postgresDriver` in a Prisma schema's `capabilities` block, or `[...postgres18, ...postgresDriver]`; `postgres18` includes `db.lateral`, `db.jsonAgg` and `db.returning`. To require one more, add its key where the list is written: a Prisma 8 schema in its `capabilities` block, or, if the project keeps it in the config (until 9.0), in `requiredCapabilities` beside the contract path; a Prisma 7 schema in the `requiredCapabilities` of its `prisma7Schema` options; a TypeScript contract in `defineContract`. A schema's list is in the block or the config, never both (see `references/contract.md`).
9. **Confabulating a TypedSQL or `.stream()` surface.** Neither exists. Raw SQL does: the client's raw lane, ``db.raw.sql`…` ``. Reusable statements do: `db.prepare(...)` (see *Prepared statements* in [`queries.md`](./queries.md)). Streaming: `for await` over a read terminal or `runtime.query(plan)` — with the caveats in *Streaming* in [`queries.md`](./queries.md).
10. **Mixing the ORM mutation return with `db.query(plan)` / `db.execute(plan)`.** ORM terminals issue the query themselves and return rows. `query` and `execute` are for plans.
11. **Adding a `cursor()` to a relation, count, operation or `nulls` order.** It throws `ORM.ARGUMENT_INVALID`. Use `.limit(n).offset(n)`, or order by plain columns.
12. **Ordering grouped rows by an aggregate metric.** The grouped collection supports `.orderBy(...)` on group keys plus `.limit(...)` / `.offset(...)`, but it cannot order by an aggregate alias such as `SUM(amount)`. Sorting the materialized aggregate result in JS is fine at small cardinalities; for large grouped result sets, drop to `db.sql.<ns>.<table>`.
13. **Locking a parent row with `forUpdate()` while other transactions write rows that reference it.** Every insert or update of a row with a foreign key to the locked row takes `FOR KEY SHARE` on it to check the key, and `FOR KEY SHARE` conflicts with `FOR UPDATE`, so those writes wait and can deadlock. Use `forNoKeyUpdate()`: it still blocks writes to the row, but not the foreign-key check.

14. **Wrapping a required value in `.with(...)` or `optionalFilters` because the compiler names it.** Check a required value before the query. `.with(...)` and `optionalFilters` are for a filter that may be left out; see *Optional filters* for which to use.

## Reference Files

- Example queries under [`examples/prisma-8-demo/src/orm-client/`](https://github.com/prisma/orm/tree/main/examples/prisma-8-demo/src/orm-client) and [`examples/prisma-8-demo/src/queries/`](https://github.com/prisma/orm/tree/main/examples/prisma-8-demo/src/queries) — canonical ORM and SQL-builder shapes.
- ORM client source under `packages/3-extensions/sql-orm-client/src/`.
- SQL builder source under `packages/2-sql-family/4-lanes/sql-builder/src/`.

## Checklist

- [ ] Chose the right lane (ORM by default; `db.sql` for shapes the ORM doesn't express).
- [ ] Used `.first()` / `.first({ pk })` for single-row reads — not `.all()`.
- [ ] Coalesced `sum` / `avg` / `min` / `max` results at the consumption site when zero-fill is desired, with a zero of the aggregate's own type — did NOT coalesce `count()`, which is `number` and never null.
- [ ] Reached for `countBigInt` / `sumBigInt` / `avgDecimal` where the value can outgrow a JS number or the exact decimal matters — `count()` and `sum` over an integer column throw `RUNTIME.DECODE_FAILED` outside ±(2^53 − 1) rather than rounding, and `avg` rounds as any double does.
- [ ] Compared and serialised aggregate *results* as what they are — a `bigint` from a suffixed variant needs `0n` literals and `String(value)` rather than bare `JSON.stringify` — leaving the ORM's `having(...)` operands as numbers, and matching each SQL-builder comparison literal to the aggregate's own result codec (`fns.gt(fns.count(), 1)`).
- [ ] Expressed ranges as chained `.where(...)` clauses or a single `and(...)` clause — did NOT reach for a non-existent `.between(...)` operator.
- [ ] Checked each required value before the query, and wrote each optional filter inside `.with(...)`: `optionalFilters({ … })` for equality, otherwise `value !== undefined && …`, or `value && …` for text and dates where a blank means no filter.
- [ ] Used `.where(all())` only where the code is meant to change every row.
- [ ] For cursor pagination, used `.orderBy(...).cursor({ field: lastValue }).limit(n).all()` — did NOT hand-write a `.where(p => p.field.lt(cursor))` workaround when the `.cursor()` API serves the same purpose.
- [ ] For ORM combinators, imported `and` / `or` / `not` from `@prisma/orm-postgres/orm-client`.
- [ ] Wrote a query piece shared between places as a function: a query fragment from `db.fragment(fields, body)` or `collection.fragment(body)` run with `.with(...)`, a `where` callback typed with `CodecField`, or `orderByField` for an order parameter from a request.
- [ ] Ran SQL-builder plans via `db.query(plan)` when they return rows and `db.execute(plan)` only for non-returning writes (`tx.query` / `tx.execute` inside a transaction). Passed `insert()` an array of rows.
- [ ] Wrapped multi-statement work in `db.transaction(async (tx) => { ... })` where atomicity matters.
- [ ] For top-N grouped aggregates at meaningful scale, dropped to `db.sql.<ns>.<table>` rather than JS-side sort + slice over `groupBy(...).aggregate(...)`.
- [ ] Did NOT confabulate TypedSQL, `.stream()`, `db.batch`, `.between(...)`, a collection-level `.count()`, a `capabilities` field on the config, or a `db.sql.from(tables.user)` API — routed to *What Prisma 8 doesn't do yet* / `references/feedback.md` instead. Raw SQL is spelled `db.raw.sql`, not `db.sql.raw`.
