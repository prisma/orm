# Prisma 8 Demo

This example demonstrates **Prisma 8 in its native form**, using the Prisma 8 APIs directly without the compatibility layer.

## Purpose

This demo shows:

- Using Prisma 8's query lanes (SQL DSL, Raw SQL, etc.)
- Creating Plans and executing them via the Runtime
- Contract verification and contract signature management
- Native Prisma 8 patterns and best practices
- ORM client end-to-end examples using `@internal/sql-orm-client`
- **Two workflows**: Emit workflow (JSON-based) and No-Emit workflow (TypeScript-based)
- Client-generated UUID identifiers via `@internal/ids`

## Comparison

- **`prisma-8-demo`** (this example): Shows Prisma 8 native APIs
- **`prisma-orm-demo`**: Shows using Prisma 8 via the compatibility layer (mimics Prisma 7 API)

## Workflows

This demo includes two runtime implementations demonstrating different approaches:

### 1. Emit Workflow (Default)

Uses emitted `contract.json` and `contract.d.ts` files with the Postgres one-liner client. `src/prisma/db.ts` turns the emitted JSON into a typed value with `contractFromJson<Contract>(contractJson)` from `@prisma/orm-postgres/static`, and the client infers its types from it: `postgres({ contract, url })`.

- **Files**: `src/prisma/db.ts`, `src/main.ts`
- **Contract source**: `src/prisma/contract.json` (emitted from `src/prisma/contract.prisma`)
- **Usage**: `pnpm start -- [command]`
- **Benefits**:
  - Contract is validated and normalized at emit time
  - JSON can be loaded from external sources
  - Type definitions are separate from runtime code

**Setup**:

```bash
pnpm emit
pnpm db:init   # Creates schema + contract signature
pnpm seed
pnpm start -- users
```

#### Dual-mode emit validation (TS vs PSL)

This repo maintains two emit configs:

- **PSL emit (default)**: `prisma.config.ts`
- **TypeScript emit**: `prisma.config.contract-ts.ts`

To prove the demo test suite passes in both modes:

```bash
pnpm test:dual-mode
```

### 2. No-Emit Workflow

Uses contract directly from TypeScript:

- **Files**: `src/prisma-no-emit/runtime.ts`, `src/prisma-no-emit/context.ts`, `src/main-no-emit.ts`
- **Contract source**: `prisma/contract.ts` (direct import)
- **Usage**: `pnpm start:no-emit -- [command]`
- **Benefits**:
  - No emit step required - contract is used directly
  - Full type safety from TypeScript
  - Simpler workflow for development

**Usage**:

```bash
# No emit step needed - just run the app
pnpm start:no-emit -- users
```

## Architecture

```mermaid
flowchart LR
  Contract[Contract artifacts] --> Db[postgres(...)]
  Db --> Static[Static roots]
  Db --> Lazy[runtime()]
  Lazy --> Runtime[Runtime]
```

Contract artifacts are `contract.json` and `contract.d.ts`. Static roots are `sql`, `schema`, `orm`, `context`, and `stack`.

## Related Docs

- **[Query Lanes](../../docs/architecture%20docs/subsystems/3.%20Query%20Lanes.md)** — DSL and ORM authoring surfaces
- **[Runtime & Middleware Framework](../../docs/architecture%20docs/subsystems/4.%20Runtime%20&%20Middleware%20Framework.md)** — Runtime execution pipeline
- **[ADR 164 - Repository Layer](../../docs/architecture%20docs/adrs/ADR%20164%20-%20Repository%20Layer.md)** — Multi-query repository orchestration layer

## ORM Client Examples

The demo includes ORM client examples under `src/orm-client/`. `src/prisma/db.ts` registers the custom collection classes from `src/orm-client/collections.ts` on the client with `postgres({ contract, collections })`, so `db.orm.public` and every transaction's `tx.orm.public` have their methods. Each example takes that ORM as its `orm` argument: the CLI passes `db.orm.public`, and the tests pass the ORM of a client bound to their own database.

- `ormClientGetUsers(limit, orm)` — list users using ORM client API
- `ormClientGetAdminUsers(limit, orm)` — filter through a custom collection scope
- `ormClientFindUserByEmail(email, orm)` — `first()` with collection helpers
- `ormClientGetUserPosts(userId, limit, orm)` — fetch user posts with collection filters + ordering
- `ormClientLockUserPosts(userId, orm)` — **a custom class method under a row lock**: `orm.Post.forUser(userId).newestFirst().select('id', 'title').forUpdate().all()`. Its caller opens the transaction and passes the transaction's ORM, `db.transaction((tx) => ormClientLockUserPosts(userId, tx.orm.public))`, so the `PostCollection` methods run in the transaction and `FOR UPDATE` holds the selected rows until it commits. The function runs on any ORM, including `db.orm.public`, but its row lock holds only inside a transaction: outside one, each statement commits at once and the lock is released immediately.
- `ormClientGetUserProfile(userId, orm)` — **`Shape`-declared response type**: `UserProfile` is `Shape<Models.public_User, { '-': 'email'; posts: { '+': 'id' | 'title' | 'tags' } }>`; the nested include (`User → posts → tags`) is an implementation detail the compiler checks at the `return`
- `ormClientGetDashboardUsers(emailDomain, postTitleTerm, limit, postsPerUser, orm)` — compound `and/or/not` filters + relation filters + `select()` and `include()` composition
- `ormClientGetPostFeed(postTitleTerm, limit, orm)` — to-one include (`post -> user`) with projected fields
- `ormClientGetUserTaskBoard(limit, orm)` — **polymorphic-target include**: `User.include('tasks')` where `Task` is a discriminated base; each included row is decoded into its variant shape (`Bug` → `severity`/`stepsToRepro`, `Feature` → `priority`/`targetRelease`) in a single read
- `ormClientGetUserBugTriage(severity, limit, orm)` — `.variant('bug')`-narrowed include filtered by the Bug-only `severity` column
- `ormClientGetFeatureRoadmap(targetRelease, limit, orm)` — `.variant('feature')`-narrowed include filtered by the Feature-only `targetRelease` column (a multi-table-inheritance variant column reached through the variant join)
- `ormClientGetPostTags(postId, orm)` — **many-to-many include**: `Post.include('tags', …)` traversing the `post_tag` junction transparently
- `ormClientGetTagPosts(tagId, orm)` — the same junction walked from the other side (`Tag.include('posts', …)`)
- `ormClientGetPostsByTagFilter(mode, label, orm)` — `some`/`none`/`every` relation filter predicates on the N:M `tags` relation (EXISTS through the junction)
- `ormClientConnectPostTags(postId, tagIds, orm)` — `updateFirst({ tags: (t) => t.connect([…]) })` inserting junction rows
- `ormClientDisconnectPostTags(postId, tagIds, orm)` — `updateFirst({ tags: (t) => t.disconnect([…]) })` deleting junction rows
- `ormClientCreatePostWithTags(input, orm)` — nested `create`: insert a post + new tags + junction rows in one mutation
- `ormClientCreatePostConnectTags(input, orm)` — nested `connect` in the create flow: insert a post and link existing tags
- `ormClientGetUsersByIdCursor(cursor, limit, orm)` — cursor pagination with `orderBy()` + `cursor()`
- `ormClientGetLatestUserPerKind(orm)` — `distinctOn()` with deterministic ordering
- `ormClientGetUserInsights(limit, orm)` — `include().combine()` metrics and latest related row
- `ormClientGetUserKindBreakdown(minUsers, orm)` — `groupBy().having().aggregate()` breakdown
- `ormClientGetPostEngagement(limit, orm)` — the three engagement counters side by side, one per integer representation (`BigInt(as: number)`, `BigInt`, `BigInt(storage: numeric)`)
- `ormClientGetEngagementPrecision(orm)` — `count`/`sum`/`avg` beside `countBigInt`/`sumBigInt`/`avgDecimal`, including the bare `sum` that raises rather than rounding
- `ormClientGetEngagementSpread(orm)` — an extension-contributed `stddev` aggregate, called like a built-in
- `ormClientUpsertUser(data, orm)` — `upsert()` for create-or-update by primary key
- `ormClientFindUserByIdCached(id, orm, options?)` — opt-in cached `first({ id })` lookup via `cacheAnnotation({ key: userCacheKey(id), bypass? })` from `@internal/middleware-cache`
- `ormClientGetUsersCached(limit, orm, options?)` — opt-in cached `User.all()` listing, with optional explicit cache-key override
- `ormClientUpdateUserEmailInvalidatingCache(id, email, orm)` — `updateFirst({ email })` annotated with `invalidateAnnotation({ keys: [userCacheKey(id)] })`, which removes the cached lookup once the update commits
- `ormClientGetRecentPosts(since, orderBy, direction, limit, orm)` — **query fragments**: `createdSince` (`db.fragment`, a scope for any model with a `createdAt` field), `orderByField` (a field to order by, named in the request and checked at run time) and `postSummary` (`db.orm.public.Post.fragment`, the shared `select` and `include` of a post), from `src/orm-client/fragments.ts`
- `ormClientGetFilteredPosts({ userId?, before? }, limit, orm)` — **a conditional query with `with`**: `orm.Post.with((posts) => (input.userId !== undefined ? posts.where({ userId: input.userId }) : posts))` applies a filter only when the input names it, and `createdBefore` is a row fragment for any model with a `createdAt` field, run with `where` and typed with `CodecField` in `src/orm-client/fragments.ts`
- `ormClientGetRecentUsers(since, limit, orm)` — the same `createdSince` on users and on their included posts, which `postSummary` shapes inside the include refinement
- `ormClientSearchPostsByTitle(query, limit, orm)` — **full-text search**: `p.title.fullTextMatches(websearchToTsquery(query))` filtered and `p.title.fullTextRank(websearchToTsquery(query)).desc()` ordered, over the GIN index `@@fullTextIndex([title])` declares

Run from the CLI:

```bash
pnpm start -- repo-users 5
pnpm start -- repo-admins 5
pnpm start -- repo-user admin@example.com
pnpm start -- repo-posts user_001 10
pnpm start -- repo-lock-posts user_001
pnpm start -- repo-dashboard example.com post 10 2
pnpm start -- repo-post-feed post 10
pnpm start -- repo-recent-posts 2024-01-01T00:00:00Z title asc 10
pnpm start -- repo-list-posts - 2025-01-01T00:00:00Z 10
pnpm start -- repo-task-board 10
pnpm start -- repo-bug-triage critical 10
pnpm start -- repo-feature-roadmap v2.0 10
pnpm start -- repo-users-cursor user_001 5
pnpm start -- repo-latest-per-kind
pnpm start -- repo-user-insights 5
pnpm start -- repo-kind-breakdown 1
pnpm start -- repo-upsert-user 00000000-0000-0000-0000-000000000099 demo@example.com user
# Shape-declared response type (see src/orm-client/get-user-profile.ts; user ids are printed by the seed)
pnpm start -- orm-user-profile <userId>
# Many-to-many (post and tag ids are printed by the seed)
pnpm start -- repo-post-tags <postId>
pnpm start -- repo-tag-posts <tagId>
pnpm start -- repo-posts-with-tag-some typescript
pnpm start -- repo-posts-with-tag-none typescript
pnpm start -- repo-posts-with-tag-every typescript
pnpm start -- repo-connect-post-tags <postId> <tagId>
pnpm start -- repo-disconnect-post-tags <postId> <tagId>
pnpm start -- repo-create-post-with-tags <newPostId> <userId> 'Title' label1 label2
pnpm start -- repo-create-post-connect-tags <newPostId> <userId> 'Title' <tagId>
# Integer representations and aggregate precision
pnpm start -- integer-representations
pnpm start -- aggregate-precision
pnpm start -- aggregate-stddev
```

## Polymorphic Includes

The `Task` model is a discriminated base (`@@discriminator(type)`) with two
variants stored in their own tables: `Bug` (`severity`, `stepsToRepro`) and
`Feature` (`priority`, `targetRelease`). `User.tasks` points at that base, so
including it is a **polymorphic-target include** — the read joins the variant
tables and decodes each row into the shape its discriminator selects.

The task-board include takes the **default projection** (no `select(...)`), so
each included row comes back in its full default shape: the shared `Task`
columns plus the columns of whichever variant the discriminator selects:

```bash
pnpm start -- repo-task-board 10
```

```jsonc
[
  {
    "id": "…", "displayName": "Alice", "kind": "admin",
    "tasks": [
      // Bug rows carry the shared Task columns + the Bug columns…
      { "id": "…", "title": "Login crashes on Safari", "description": null,
        "status": "open", "type": "bug", "userId": "…",
        "createdAt": "2024-03-01T00:00:00+00:00", "severity": "critical",
        "stepsToRepro": "Open Safari → click \"Sign in\" → blank white screen" },
      // …Feature rows carry the shared Task columns + the Feature columns,
      // all from one query.
      { "id": "…", "title": "Dark mode", "description": null,
        "status": "open", "type": "feature", "userId": "…",
        "createdAt": "2024-03-02T00:00:00+00:00", "priority": "P1",
        "targetRelease": "v2.0" }
    ]
  }
]
```

`.variant(...)` narrows the include to a single variant so the refinement's
`where` can filter on that variant's own columns — even when, as with
`Feature`, those columns live in a separate table reached through the variant
join:

```bash
# Only critical bugs, per user.
pnpm start -- repo-bug-triage critical 10

# Only features targeting a release, per user.
pnpm start -- repo-feature-roadmap v2.0 10
```

The source files: `src/orm-client/get-user-task-board.ts`,
`get-user-bug-triage.ts`, and `get-feature-roadmap.ts`.

## Many-to-Many Examples

The PSL source authors a `Post ↔ Tag` many-to-many as an explicit junction
model: `PostTag` carries a composite `@@id` over its two FK columns plus the
two N:1 `@relation`s, and both side models declare bare list fields
(`Post.tags`, `Tag.posts`). The interpreter lowers that shape to navigable
`N:M` relations, so the ORM client traverses the junction transparently:

```bash
# Include in both directions (ids are printed by the seed).
pnpm start -- repo-post-tags <postId>
pnpm start -- repo-tag-posts <tagId>

# some/none/every relation filters — EXISTS through the junction.
pnpm start -- repo-posts-with-tag-some typescript
pnpm start -- repo-posts-with-tag-none typescript
pnpm start -- repo-posts-with-tag-every typescript

# Nested writes via the callback mutator: junction INSERT / DELETE,
# and create flows that insert targets + links in one mutation.
pnpm start -- repo-connect-post-tags <postId> <tagId>
pnpm start -- repo-disconnect-post-tags <postId> <tagId>
pnpm start -- repo-create-post-with-tags <newPostId> <userId> 'Title' label1 label2
pnpm start -- repo-create-post-connect-tags <newPostId> <userId> 'Title' <tagId>
```

The M:N relation API shown here is available because `PostTag` is a *pure*
junction (its only columns are the two foreign keys). When a junction carries
a required non-FK payload column, the relation sugar cannot populate it, so
nested `create`/`connect` on that relation are disabled at the type level
(their inputs become `never`) and rejected at runtime; populate such junctions
through the junction model's own relations or the SQL builder instead. There
is deliberately no runnable example of that guard — the type-level gate makes
it uncompilable.

The source files: `src/orm-client/get-post-tags.ts`, `get-tag-posts.ts`,
`get-posts-by-tag-filter.ts`, `connect-post-tags.ts`, `disconnect-post-tags.ts`,
`create-post-with-tags.ts`, and `create-post-connect-tags.ts`.

## Integer Representations and Aggregate Precision

`Post` carries three engagement counters, one per integer representation the
PostgreSQL target offers. All three are integers in the database; each arrives
in application code as a different JavaScript value.

| Column | Type | Codec | Storage | Reads as |
| --- | --- | --- | --- | --- |
| `viewCount` | `BigInt(as: number)` | `pg/int8number@1` | `int8` | `number`, throwing outside ±(2^53 − 1) |
| `impressionCount` | `BigInt` | `pg/int8@1` | `int8` | `bigint` |
| `reachScore` | `BigInt(storage: numeric)` | `pg/unboundedint@1` | unconstrained `numeric` | `bigint`, exact at any magnitude |

```bash
pnpm start -- integer-representations
```

```text
First Post
  viewCount        12500 (number)
  impressionCount  4503599627370496n (bigint)
  reachScore       18446744073709551616n (bigint)
```

Two of the seeded `reachScore` values are past 2^63, where an `int8` column
would already have overflowed.

### The guard, and the way round it

The bare aggregate operations answer in the type a JavaScript developer
expects. Where a total cannot be a `number`, the codec raises instead of
handing back a rounded one, and the suffixed variants are the exact answers.

The seed makes that concrete: no single `impressionCount` is near the
safe-integer range, but the three of them total 2^53 + 1000.

```bash
pnpm start -- aggregate-precision
```

```text
impressionCount — BigInt, and the total is 2^53 + 1000:
  sum('impressionCount')        refused — this is the guard working:
    RUNTIME.DECODE_FAILED: pg/int8number@1 value must be an integer within the safe integer range, got 9007199254741992
    A number cannot hold that total exactly, so the codec raises rather
    than rounding. Reach for the lossless variant instead:
  sumBigInt('impressionCount')  9007199254741992n (bigint)

reachScore — BigInt(storage: numeric), so even the bare sum is exact:
  sum('reachScore')             27670116110564327467n (bigint)
  sumBigInt('reachScore')       27670116110564327467n (bigint)
```

The guard is about the value the aggregate produces, not the values it read.
`sum` over `reachScore` needs no guard at all: a column whose author already
chose an exact representation keeps it.

### An aggregate an extension contributed

The aggregate vocabulary is a contribution, not a fixed list.
`src/extensions/engagement-stats.ts` is a local extension whose whole content is
one `stddev` descriptor: an input match, an output codec, and a `lower` hook
that builds `stddev_samp(...)` because `stddev` is not one of the five names
the SQL aggregate alphabet knows.

It is composed on both planes — the control descriptor in
`prisma.config.ts`, so `contract emit` writes the operation into the
emitted types, and the runtime descriptor in `src/prisma/db.ts`, so the registry
can resolve it. Nothing in the ORM client or the query lane knows the name.

```bash
pnpm start -- aggregate-stddev
```

```text
  count()                       3 (number)
  avg('viewCount')              8470.666666666666 (number)
  stddev('viewCount')           '4833.113006472467' (string)
  stddev('impressionCount')     '2600154457184077' (string)
```

The result is a decimal string because that is the codec the descriptor
declares — the declared output is the only thing that says how a result reads.

Reference: [integer representation types](../../docs/reference/integer-representation-types.md)
and the [aggregate descriptor guide](../../docs/reference/aggregate-descriptor-guide.md).

## Cache Middleware Examples

The demo wires `@internal/middleware-cache` into the Postgres client in `src/prisma/db.ts`. The cache middleware is **opt-in per query**: it caches only reads that carry a `cacheAnnotation`, and removes entries for writes that carry an `invalidateAnnotation`. An annotated ORM call is cached as a whole: the annotation is on the call, and the key is the annotation's `key` or the call's content hash. An annotated SQL builder query is cached as the rows of its statement. The default store keeps each entry for 60 seconds. Three CLI commands run a query twice and report the latency of each call so the cache hit is visible:

```bash
# ORM client first({ id }) cached for 60s.
pnpm start -- cache-demo-user 00000000-0000-0000-0000-000000000001

# ORM client User.all() listing cached for 60s.
pnpm start -- cache-demo-users 5

# SQL DSL .annotate(cacheAnnotation({})) on a select.
pnpm start -- cache-demo-sql 5
```

A representative run looks like:

```text
Demonstrating opt-in caching with cacheAnnotation...
Calling User.first({ id: 00000000-... }) twice — second call should hit cache.

First call (cache miss):  4.71ms
Second call (cache hit):  0.18ms
Speedup: 26.2x faster
```

The corresponding source files:

- `src/orm-client/find-user-by-id-cached.ts` — `orm.User.first({ id }, (meta) => meta.annotate(cacheAnnotation({ key: userCacheKey(id), bypass })))`
- `src/orm-client/get-users-cached.ts` — `orm.User.limit(n).all((meta) => meta.annotate(cacheAnnotation({ key? })))`
- `src/queries/get-users-cached.ts` — `db.sql.public.user.select(...).annotate(cacheAnnotation({})).build()`
- `src/orm-client/update-user-email-invalidating-cache.ts` — `db.User.where({ id }).updateFirst({ email }, (meta) => meta.annotate(invalidateAnnotation({ keys: [userCacheKey(id)] })))`: the write removes the entry `ormClientFindUserByIdCached` stored under `user:<id>` once it has committed, or, inside a transaction, once that transaction commits.

Relevant points:

- The `cacheAnnotation` handle declares `applicableTo: ['read']`. Passing it to a write terminal is rejected at both the type and runtime levels — a `as any` cast cannot smuggle it past one without failing at the other.
- On a cache hit for an ORM call no statement runs, so `lints`, `budgets` and the slow-query warning do not run for it.
- The default cache key of an ORM call is the call's content hash, a digest of the terminal method and the statement it sends first. The default key of a SQL builder query is `ActivityContext.contentHash(exec)`, a SHA-512 digest of the post-lowering SQL plus parameters. Different parameters land in different cache slots; identical executions hit. Schema migrations rotate `meta.storageHash`, which feeds into `contentHash`, so cached entries do not leak across migrations.
- An explicit `key`, such as the `user:<id>` key of `ormClientFindUserByIdCached`, does not change with `meta.storageHash`, so after a migration it can serve an entry cached under the old schema until it expires. With a store shared across deploys, prefix the key with something tied to the schema, such as the storage hash.
- Errors from the store during a write's invalidation go to the client's log. `src/prisma/db.ts` passes no `log`, so they are written to `console.error`, which in Node is standard error. To send them to your own logger, pass it: `postgres({ contract, url, middleware: [...], log: logger })`.
- The default in-memory store is per-process. For shared caching across replicas, supply a custom `CacheStore` (for example a Redis-backed implementation) via `createCacheMiddleware({ store })`.
- Connection-scoped (`runtime.connection().execute(...)`) and transaction-scoped (`runtime.transaction(...)`) executions bypass the cache regardless of annotation, so transactional read-after-write coherence is preserved.

## Setup

1. Install dependencies:

   ```bash
   pnpm install
   ```

2. Set up your database connection:
   - Create a `.env` file
   - Add your PostgreSQL connection string: `DATABASE_URL=postgresql://user:pass@localhost:5432/prisma_8_demo?schema=public`
   - **Note**: This demo uses the pgvector extension. Your PostgreSQL server must have pgvector available. The contract declares the extension (`extension vector {}` in `src/prisma/contract.prisma`, which means schema `public`), so `db init` creates it there before the tables that use its `vector` type. Replayed from an empty database, the migrations do the same: the first one creates the extension, with no schema named, before any table, and the last one declares it in `public`, which skips the creation because the extension already exists.

3. Emit contract and initialize database:

   ```bash
   pnpm emit
   pnpm db:init
   ```

4. Seed the database:

   ```bash
   pnpm seed
   ```

5. Run tests:

   ```bash
   pnpm test
   ```

## Browser Visualization

Run `pnpm dev` for the Vite app that visualizes the contract. It renders directly from the constructed Contract (the descriptor's `contractSerializer.deserializeContract` output) using React, with HMR when contract.json is re-emitted. See `src/app/`.

## Key Files

- `src/prisma/contract.prisma` - Prisma schema (source of truth for emitted workflow)
- `prisma/contract.ts` - TypeScript contract (used by no-emit workflow)
- `src/prisma/contract.json` - Emitted contract (emit workflow only)
- `src/prisma/contract.d.ts` - Emitted types (emit workflow only)
- `src/prisma/db.ts` - One-liner Postgres client + query roots (emit workflow)
- `src/prisma-no-emit/context.ts` - Env-free execution stack/context + query roots (no-emit workflow)
- `src/prisma-no-emit/runtime.ts` - Connects a client with the custom collection classes and returns its runtime and ORM (no-emit workflow)
- `src/orm-client/collections.ts` - Custom collection classes, registered on the client in `src/prisma/db.ts`
- `src/orm-client/*.ts` - End-to-end ORM client query examples
- `src/extensions/engagement-stats.ts` - Local extension contributing the `stddev` aggregate operation
- `src/main.ts` - App entrypoint with arktype config validation (emit workflow)
- `src/main-no-emit.ts` - App entrypoint with arktype config validation (no-emit workflow)
- `src/app/` - React browser visualization (validates contract, renders from constructed Contract)
- `scripts/seed.ts` - Database seeding (includes vector embeddings)
- `src/queries/similarity-search.ts` - Example vector similarity search query
- `src/queries/full-text-search.ts` - Example full-text search over the `post_title_search` index with `fullTextMatches`, `fullTextRank` and `fullTextHeadline`
- `test/` - Integration tests demonstrating Prisma 8 usage

## Features Demonstrated

- **Vector Similarity Search**: The demo includes a `similarity-search.ts` query that demonstrates cosine distance operations using the pgvector extension pack. Through the ORM, `src/orm-client/search-posts-by-embedding.ts` calls `orm.Post.using.embedding_nearest(vector, maxDistance)`, the collection method the pgvector package contributes for each vector field: the posts nearest to the vector by cosine distance, nearest first.
- **Full-Text Search**: `Post` declares `@@fullTextIndex([title], name: "post_title_search")` (the TypeScript twin is `fullTextIndex(cols.title, { name: 'post_title_search' })`), which emits a GIN index over `to_tsvector('english', "title")`. `src/orm-client/search-posts-by-title.ts` searches through the ORM with `fullTextMatches` and `fullTextRank`; `src/queries/full-text-search.ts` searches the same index through the SQL DSL, read from the table as `post.indexes.post_title_search`, so the query searches the document the index was built over, and adds the rank and a `<mark>`-highlighted `fullTextHeadline`. The query argument is a `tsquery`: both files wrap the search string in `websearchToTsquery` (imported from `@prisma/orm-postgres/target/full-text` in the ORM file, a `fns` member in the DSL file), which binds it as a parameter and parses it with `websearch_to_tsquery`, so `"an exact phrase"`, `-excluded` and `or` work as in a search box. A bare string is a type error; for a typeahead prefix match, `` tsquery`${term}:*` `` from the same import quotes the typed text as one term. Try `pnpm start -- repo-search-posts-text second` and `pnpm start -- full-text-search "first or second"`.
- **Weighted Full-Text Search**: `Post` also declares `@@fullTextIndex([title, body], name: "post_search")`: one search document over the title (weight A) and the body (weight B). `src/orm-client/search-posts.ts` searches it with `orm.Post.using.post_search(q)`, the collection method the Postgres package contributes for each full-text index, named after the index. It filters to the matching posts and orders them by relevance, searching the document the index was built over, so a title match ranks above a body match and Postgres uses the index. Try `pnpm start -- repo-search-posts-weighted "second or third"` after `pnpm seed`.
- **Extension Packs**: Shows how to configure and use extension packs (pgvector) in `prisma.config.ts`. The pgvector package brings the `vector` type, its codecs and query operations; the application's contract declares the PostgreSQL extension itself.
