---
type: Research
title: "What PostgreSQL had to pass to be GA, and where MongoDB stands"
description: "29 requirements checked for MongoDB, and an audit of its public API."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T06:50:00Z" }
stale_after: "2027-01-07"
---

# What PostgreSQL had to pass to be GA, and where MongoDB stands

Part of the inventory for MongoDB general availability. Written 2026-12-24 against main `a992a9c81c`. It states facts and does not decide scope. Stored formats and query behaviour belong to `contract-and-upgrade.md` and `queries.md`; this file only notes what it happened to find there.

## How this was checked

- **Run** means I ran it on 2026-12-24 with the built packages of another workspace (`old-records-backslashes`, branched from `a992a9c81c`), writing only under `wip/drive/mongodb-ga/scratch-gabar/`. **Read** means settled from code, a workflow file, a generated API list or a published page. **Ticket** means the claim is only in Linear or GitHub.
- Requirement sources: `planning/plan.md` (seven streams, 71 Must projects), `planning/rollout-8.0.md` and `planning/decisions.md` on `origin/planning/prisma-8-ga`; `projects/ga-compatibility/{spec,plan,maturity-levels}.md` on `origin/ga-compatibility`; the decision record "A maturity level is written in a package's version and an API's name"; `docs/oss/versioning.md` and `releasing.md`; and `lessons-from-postgres-ga.md`.
- `api.txt` means the generated API list in `packages/9-public/@prisma/<package>/`.
- "Breaking" means that doing it after GA would break user code, generated files or a database.

## Summary

- Of 29 requirements, 9 already hold for MongoDB, 8 hold in part and 12 do not hold.
- The largest gap is the public API. MongoDB skipped the clean-up PostgreSQL had: `@prisma/orm-family-mongo` publishes everything its workspace packages export.
- The API audit lists 20 points, nearly all breaking after GA. The four that shape the plan most: `db.query` means something else than on PostgreSQL; the syntax-tree types are closed, so no new pipeline stage or migration command could be added before Prisma 9; the type of a collection differs from PostgreSQL's; and the `mongodb` driver is tied to major 7 while 8 is already npm's `latest`.
- I found no silent data loss in this part. One new defect fails loudly: a field called `stage` cannot be used in the pipeline builder.
- Already good: MongoDB tests run on every pull request and block a merge, saved samples exist, and type checking is fast on a 500-model schema.

## 1. The requirements

### 1.1 The GA level itself

| # | Requirement | How PostgreSQL met it | MongoDB today | Evidence | What is left |
| --- | --- | --- | --- | --- | --- |
| 1 | Tests run on every release and a failing test stops it | Package and example tests on every pull request, integration tests in the merge queue, all behind the required check `Test`. The publish workflow runs no tests; it relies on `main` being green | **Holds.** The same jobs run the MongoDB tests | `.github/workflows/ci.yml` jobs `test-packages`, `test-examples`, `test-integration`; the first two download `mongod`. Required checks read from GitHub's rules for `main` | Nothing. The `orm init` journey runs nightly and blocks nothing, for both databases |
| 2 | The package passes the full test suite against its database | PostgreSQL's end-to-end suite (`test/e2e`), integration tests and ported Prisma 7 tests | **In part.** Integration tests under `test/integration/test/mongo` and MongoDB command-line journeys, but `test/e2e` has no MongoDB, and there is no codec test kit against a real server (PostgreSQL has `4-codec-testkit`) | Directory listings; TML-3733 (codec kit, Backlog) | Decide what "the full suite" is for MongoDB. Ported tests not yet looked at are counted in `queries.md` |
| 3 | The oldest supported version is tested | CI runs PostgreSQL 15, the stated minimum | **Does not hold.** The minimum is 8.0; every test runs one version, 8.2.6 | The "Version support policy" record says this must be settled before GA; `scripts/download-mongod-binary.mjs`; the cached binary. TML-4018, marked In Progress | Run 8.0 in CI, or raise the minimum. Raising it after GA is **breaking**. One pull request |
| 4 | A server that is too old or lacks a needed feature is refused clearly | `db sign`, `db verify` and migrations read the version and compare capabilities | **Does not hold.** `MONGO_MIN_SERVER_VERSION` is used only by `orm init`. No command reads the version or whether the server is a replica set | Read: only `9-facade/src/init/` uses the constant. TML-4180, Backlog | Refusing a server accepted today is **breaking**. Needs a design |
| 5 | Every package it is built from is GA | Platform packages, family and target went GA together | **Does not hold yet.** Three packages go together: `orm-mongo`, `orm-family-mongo`, `orm-target-mongo` | `levels.ts`; the release plan refuses a GA package that depends on one below GA | See section 4 |

### 1.2 The promise not to break users

| # | Requirement | How PostgreSQL met it | MongoDB today | Evidence | What is left |
| --- | --- | --- | --- | --- | --- |
| 6 | Exports minimized before they are frozen | About 676 names removed from four platform packages (134 framework, 234 SQL family, 101 target, 207 toolchain) in prisma/orm#31361, #31426, #31431 and #31435 | **Does not hold.** See section 2.1 | `shells.ts` lists `subpaths` for only one of the 15 workspace packages in `orm-family-mongo`; the others publish every path they export. The test that forces a decision for each path names only the framework, SQL family, PostgreSQL target and toolchain (`shells.test.ts:95`) | **Breaking.** Several pull requests |
| 7 | CI catches API breaks against the last release | `API compatibility` and `API changes named` are required checks | **Holds.** The check compares Early Access packages too and fails on an unrecorded break | One MongoDB record exists since 8.0.1, for `compileMongoQuery` (`orm-family-mongo/api-breaks.json`). TML-3977 asks to stop failing below GA; not done | Today a MongoDB break passes when recorded. After GA a record of kind `break` is an exception to the promise |
| 8 | Query result types are checked too | The last release's example apps compile against the build | **Holds.** `mongo-demo`, `retail-store` and `mongo-blog-leaderboard` are examples | `scripts/public-api/api-examples.mjs`; `examples/` | Nothing |
| 9 | Sets of values that may grow say so | `value-sets.json` | **Holds in form.** Every MongoDB set has a status. But the closed ones block additions we may want, see 2.3 | `packages/9-public/value-sets.json` | Review the closed ones. **Breaking** |
| 10 | A name we add never hides a name a user chose | `db.fragment` moved off `db.orm`; decision record of that title | **Does not hold** in the pipeline builder, see 2.3 | Run | **Breaking.** One pull request |
| 11 | No published name says "internal" | Lint | **Holds** | No match in the three lists | Nothing |
| 12 | Deprecated names removed before GA | Ten type names removed | **Holds** for MongoDB's `Int64` | prisma/orm#31474 | Anything renamed on the way to GA must drop its old name before GA |
| 13 | Later releases read stored files and records | Format versions, and saved samples written by 8.0.1 | **Holds.** Samples `mongo` and `mongo-db-update` were written by 8.0.1 and every later build is tested against them | `test/integration/test/fixtures/cli/cli-e2e-test-app/fixtures/stored-by-release/8.0.1/` | The samples hold no project read from a Prisma 6 schema and no extension. Save samples again when a format changes |
| 14 | An upgrade from an earlier release works on a real database | rc.25 to rc.28 rehearsed | **Holds in part.** The same rehearsal ran on MongoDB (rollout item 0.1). I found no later one | Rollout checklist; I did not rerun it | Rehearse from the last Early Access release to GA. Users must also edit `package.json`: `~8.x.0-ea.0` never becomes `^8.y.0` by itself |
| 15 | Prisma's own tables stay up to date | A contract space the framework applies first | **Holds** | `packages/3-targets/mongo/1-target/migrations/`, `prisma-collections-upgrade.mongo.e2e.test.ts` | Nothing |
| 16 | No known defect that loses data or whose fix breaks users | Swept in stream 6 | **Does not hold** | `queries.md`, `contract-and-upgrade.md` | See those files |

### 1.3 Speed, drivers and deployments

| # | Requirement | How PostgreSQL met it | MongoDB today | Evidence | What is left |
| --- | --- | --- | --- | --- | --- |
| 17 | Type checking measured on large schemas, before types freeze | `test/type-perf`, 10 and 500 models, seven causes of slowness removed | **Holds in part.** Nothing in the repository measures it. My measurement shows no problem, see section 3 | `test/type-perf` has no MongoDB case. Run | Add MongoDB cases before the types freeze. One pull request. `Type Performance` is not among the required checks on `main`, for either database |
| 18 | Runtime speed measured | `prisma/prisma-orm-benchmarks` rerun before GA | **Does not hold.** The benchmark is PostgreSQL only | Its README and file list | Not breaking to fix later. Needs a small design: against the plain driver and Prisma 6 |
| 19 | Bundle size watched | `examples/bundle-size` | **Holds** | It builds a MongoDB entry | Nothing |
| 20 | A driver range that can last the major | `pg ^8.22.0` | **Does not hold.** `mongodb ^7.0.0`; 8.0.0 became npm's `latest` on 21 December | `orm-mongo/package.json`; TML-4265 | **Breaking**, see 2.4. Needs a design |
| 21 | It works where users deploy | PostgreSQL has a serverless client, a Cloudflare example tested in CI, and a local Supabase stack in CI | **Does not hold.** See section 5 | Every database test I found starts a `MongoMemoryReplSet` | Decide what we claim, then test it |
| 22 | Transactions, and what the client does when one fails | `db.transaction()`, nested transactions | **Does not hold.** No `db.transaction()` | `9-facade/src/runtime/mongo.ts`; TML-2875 open, TML-3757 to TML-3759 cancelled | Adding a method is additive. See `queries.md` |

### 1.4 The new user and the documentation

| # | Requirement | How PostgreSQL met it | MongoDB today | Evidence | What is left |
| --- | --- | --- | --- | --- | --- |
| 23 | The getting-started check passes nightly | Quickstart script plus three agent runs a night | **Holds in part.** The quickstart script passes. No agent test uses MongoDB | Section 6.1 | An agent scenario on MongoDB |
| 24 | The first command works with each package manager | Fixed for pnpm 11 and 12, Bun and Yarn 4 | **Holds in part.** The fixes are in shared code | prisma/orm#31558, #31562. I did not run `orm init` for MongoDB under each | Run it once |
| 25 | Docs do not work around our own defects | Stream 5, rows 5 and 10 | **Does not hold** | Section 6.4 | Several pull requests |
| 26 | The shipped skill promises only what exists | Corrected in November | **Holds in part.** Two wrong statements | Section 6.3 | One pull request |
| 27 | An upgrade guide that was walked through | PostgreSQL's was | **Holds in part.** The guide is detailed and shows real output, but eight kinds of schema feature need an edit first, and some edits change the Prisma 6 app | Section 6.4 | See `contract-and-upgrade.md` |
| 28 | Errors help a user | One code per situation, clear wording | **Holds in part** | Section 7 | One pull request. Message wording may change in 8.x, codes may not |
| 29 | A database for local development | `create-db`, `prisma dev`, Prisma Studio | **Does not hold.** Docker or Atlas only, and no Studio | Section 5 | Additive. Needs a design |

Checked and not a separate row: CLI `--json` shapes and exit codes are shared by all databases and already promised at 8.0. The default logger prints warnings on MongoDB too (rollout item 17). Convenience date and time types were built for MongoDB before 8.0. `Json` storing what `JSON.stringify` would is agreed and additive (TML-3778).

## 2. Audit of the public API: what we could not change after GA

### 2.1 What is published

| Package | Import paths | Names, counted once per path | Compare |
| --- | --- | --- | --- |
| `@prisma/orm-mongo` | 29 | 19 of its own; most other paths forward a whole path of the family, target, framework or toolchain | `orm-postgres`: 33 paths, 78 of its own |
| `@prisma/orm-family-mongo` | 32 | 829 | `orm-family-sql`: 58 paths, 1,429 names, after its clean-up |
| `@prisma/orm-target-mongo` | 18 | 251 | `orm-target-postgres`: 28 paths, 272 names, after its clean-up |

A path that repeats others counts twice: `./query-ast` holds what `./query-ast/control` and `./query-ast/execution` hold.

A1. **Internals are published.** Examples: `compileMongoQuery` and `createMongoCollection` (also through `@prisma/orm-mongo/orm`); all of `./wire`, the command classes we hand the driver; `lowerFilter` and `lowerPipeline`; `flattenMongoParamRefs`; dozens of helpers in `./contract` such as `hasOwnFieldStoredAs`; `mergeRedundantIndexes`; `FilterEvaluator`; the planner, the runner and one class per migration operation (`CreateIndexCall`). The PostgreSQL target publishes no planner, runner or operation class. `compileMongoQuery` has already had a breaking change recorded since 8.0.1. State: read. Breaking: yes, removing a name. Size: several pull requests; the rule is recorded in "A package publishes what someone outside it uses, and only a facade passes on another package's names".

A2. **The aggregate entries mix application code with migration code.** `@prisma/orm-target-mongo/target` re-exports what `target/control` does, so importing it can bundle the planner. PostgreSQL's target dropped `./target` and `./adapter`; MongoDB still has `./target`, `./adapter`, `./driver`, `./query-ast`, `./family` and `./contract-ts`. TML-3392. State: read. Breaking: yes, removing a path. Size: one, with A1.

### 2.2 The client

| # | What is wrong | Evidence and state | Breaking after GA? | Size |
| --- | --- | --- | --- | --- |
| A3 | **`db.query` builds a query on MongoDB and runs one on PostgreSQL.** On PostgreSQL, `db.query(plan)` and `db.execute(plan)` run a plan. On MongoDB `db.query` is the pipeline builder, and running a plan is `(await db.runtime()).query(plan)`. The skill lists `db.execute(plan)` as a common mistake. Later we could add `db.execute`, but `db.query` is taken | `mongo.ts` interface `MongoClient`; `RuntimeScope` in the SQL family. Read | Yes, renaming the builder. It is in every pipeline example | Needs a design, then several |
| A4 | **`db.runtime()` returns a promise, and what it returns can be closed.** PostgreSQL returns a runtime directly, without `close()`, `prepare()` or `telemetry()`. On MongoDB, code given the runtime can close it behind the client. `connect()` returns the same type | `projects/orm-api-ga-questions/deferred.md`, which says both should land before MongoDB is GA. Read. I found no ticket | Yes | One |
| A5 | **The collection type has a different shape.** PostgreSQL's chain keeps a custom class through the chain and holds what has been set in one state type. MongoDB's is an interface with five positional type parameters, `MongoCollection<Contract, Model, Includes, Variant, Selected>`, no custom collection classes, and no `collections` option | `api.txt` `./orm`; TML-3427, TML-2213. Read | Yes for anyone who writes the type | Needs a design |
| A6 | **An update or delete with no filter compiles.** It throws `ORM.WHERE_MISSING` when run. On the SQL databases it does not compile | `collection.ts` doc comments; the docs page "Writing data". Read | Yes, code would stop compiling | One, with A5 |
| A7 | **`include()` records only `true` for a relation.** `MongoIncludeSpec` is `{ relation?: true }`, so a filter or limit on an included relation has no place in the type | `api.txt`. Read | Likely, if the published helper types change. The method itself could gain an argument | Settle with A5 |
| A8 | **`orderBy({ field: 1 })` against `orderBy((row) => row.field.asc())`**, and `where()` takes an object or an expression class where PostgreSQL also takes a callback | `api.txt`; TML-4214. Read | No, a callback form can be added beside it | Later |
| A9 | **`url` and `uri` do the same thing with different rules.** `uri` requires `dbName`; `url` takes it from the path. The options type of `mongo()` also accepts any mix and fails when run | `binding.ts`. Read | Yes, removing `uri` or narrowing the options | One |
| A10 | **Two different things are called `MongoClient`.** `@prisma/orm-mongo/runtime` exports our client type; `@prisma/orm-mongo/bson` exports the driver's class. A user who passes their own client needs both | `exports/runtime.ts`, `exports/bson.ts`. Read | Yes, a rename. PostgreSQL's is `PostgresClient` | One |

### 2.3 The pipeline builder and syntax tree

| # | What is wrong | Evidence and state | Breaking after GA? | Size |
| --- | --- | --- | --- | --- |
| A11 | **A field called `stage` or `rawPath` cannot be used.** The callback argument mixes the model's fields with our own members, and ours win. `match((f) => f.stage.eq('won'))` compiles and throws `TypeError: f.stage.eq is not a function`. `updateMany((f) => [f.stage.set('lost')])` compiles and throws `expr.accept is not a function` when it is prepared for the driver. `f.stage.unset()` produces an empty `$project`. `stage` is a likely field name, such as in a sales pipeline. `f.rawPath('stage')` works | **Run**, `stage` only. `createFieldAccessor` in `query-builder/src/field-accessor.ts`. It contradicts the decision "A name we add never hides or breaks a name a user or an extension chose". No ticket found | Yes, moving our members elsewhere. Any member added later would hide another user field | One |
| A12 | **No new pipeline stage, expression, filter kind or command before Prisma 9.** `MongoPipelineStage`, `MongoAggExpr`, `MongoFilterExpr`, `AnyMongoCommand` are declared closed, most because their published visitors have one required method for each kind. MongoDB keeps adding stages. `$unset` and `$documents`, for example, have no class today. `pipe()` accepts only our stage classes, so one unknown stage forces the whole query into a raw command | `value-sets.json`: "the set changes only in a major version". Read. PostgreSQL's syntax tree is closed too, but there extensions add operations and raw SQL fits inside a query | Yes. Options are a raw stage and a raw expression node before GA, unpublished visitors, or optional visitor methods | Needs a design |
| A13 | **No new migration command before Prisma 9.** `AnyMongoDdlCommand` is closed at six: create, drop, rename and modify a collection, create and drop an index. Search and vector indexes, views and sharding a collection could not be added as typed commands. The builder has `$vectorSearch`, but no typed migration command creates the index it needs | `value-sets.json`; `api.txt` `./query-ast/control`. Read | Yes, same reason as A12 | With A12 |
| A14 | **`insertOne` and `insertMany` of the builder accept any document.** `db.query.from('Project0').insertOne({ nonsense: true, wrong: 1 })` compiles | **Run** | Yes, typing them. Same for the operands of `eq` and the others, which `queries.md` covers | Several |
| A15 | **Number results are typed as `double` whatever goes in.** `fn.multiply`, `fn.add` and the rest give a double, also for a `Decimal` or `BigInt` field, while `acc.sum` keeps the field's type | The type **run**; the value that comes back not checked | Yes, result types change | One |
| A16 | **Some stages give up the document's type.** `bucket`, `bucketAuto`, `facet`, `geoNear`, `graphLookup` and `setWindowFields` return a shape with no known fields. `bucket` spells an option `default_` | `api.txt`. Read | Possibly. A more exact type can stop code that relied on the loose one | Several |
| A17 | **`MongoValue` leaves out BSON values** such as `ObjectId` and `Decimal128`, though filters and updates send them. The builder accepts them through a cast | `mongo-value/src/values.ts`; GA plan stream 6 row 28. Read. No ticket found | Yes; the earlier audit estimated about 410 recorded API changes | One large |
| A18 | **Bookkeeping members are public.** `PipelineChain.__updateCompat`, `CollectionHandle._modelName`, `FilteredCollection._filters`, and public constructors of all three classes | `api.txt`. Read. The SQL builders have similar members | Yes, removing them | One, with A1 |

### 2.4 The driver in our types

A19. **Our public types contain the driver's.** `MongoBinding`, the `mongoClient` option, `./bson` and the control driver's `db` are classes from `mongodb` 7. The recorded rule on drivers supports one major at a time and calls a driver bump a breaking release. So with GA on `^7.0.0`, MongoDB users could not use driver 8 until Prisma 9. The compatibility policy's draft says a minor release adds support for new versions, and the two do not fit together here. Options: go GA on 8, accept 7 and 8 through structural types, or accept the limit. TML-4265, TML-4102. State: read. Breaking: yes. Size: needs a design.

A20. **`@prisma/orm-family-mongo` lists `mongodb` as an ordinary dependency at `^7.4.0`,** while the other two packages list it as a peer at `^7.0.0`. An application on 7.0 to 7.3 could get two copies, and our types would then name a different copy's classes. The family imports only types from it (`mongo-value/src/exports/mongodb-types.ts`, `mongo-lowering/src/driver-types.ts`). State: read; the double install is not tried. Breaking: raising the peer to 7.4 after GA would be. Size: one.

### 2.5 Looked at and found acceptable

- Method names match PostgreSQL's where both exist: `createAll`, `updateFirst`, `deleteAndCount`, `firstOrThrow`, `with`, `variant`, `limit`, `offset`.
- `upsert()` works through `where(...)` instead of `conflictOn`. This was decided for a reason: on MongoDB the filter's values find the document.
- `db.orm` and `db.enums` hold only the contract's names, so a member added to the client hides nothing.
- `MongoMiddleware` has only optional members, so hooks can be added. Adding `whereUnique`, `cursor`, `distinct`, nested writes, cache options or `transaction()` is additive.
- `MongoMigrationRunnerErrorCode` has the catch-all member that lets us add codes.
- Codec ids are stored in contracts, so their spelling is fixed at GA. The styles are mixed: `mongo/int64Number@1` and `mongo/objectId@1` beside `mongo/date-instant@1`.

## 3. Type checking on a large schema (run)

I generated MongoDB schemas of 10 and 500 models with relations and embedded documents, and counted TypeScript's work the way `test/type-perf` does. The figures are type instantiations, with one TypeScript version and one run. The last column subtracts the client-only program.

| Program | 10 models | 500 models | Added by the query, 10 → 500 |
| --- | --- | --- | --- |
| Client only | 2,432 | 55,744 (0.29 s check time) | |
| `where`, `orderBy`, `limit` | 3,599 | 56,911 | 1,167 → 1,167 |
| `include` and `select` | 4,522 | 57,834 | 2,090 → 2,090 |
| `updateFirst` with a dot path | 6,547 | 59,859 | 4,115 → 4,115 |
| Pipeline `match`, `group`, `sort` | 4,703 | 58,015 | 2,271 → 2,271 |
| Pipeline `lookup` | 5,127 | 58,439 | 2,695 → 2,695 |
| One `create` | 7,417 | 67,197 (0.48 s) | 4,985 → 11,453 |
| The same plus a second `create` | 8,137 | 68,309 | the second adds 720 → 1,112 |

- Reads, updates and pipelines cost the same whatever the size of the schema. PostgreSQL's client program costs 75,969 at 500 models, though its schema and its client program differ.
- `create()` grows a little with the schema. PostgreSQL's check allows a query no growth. Not a problem today; worth a check before the types freeze.
- `contract emit` took 3.9 s for 500 models, and `contract.d.ts` is 2.7 MB. Polymorphic models were not measured.

## 4. What promoting MongoDB changes

- **`packages/0-shared/publish-surface/src/levels.ts`:** three entries go from `ea` to `ga`. The plan refuses `orm-mongo` alone, because a GA package may depend only on GA packages.
- **In the same pull request** (`docs/oss/releasing.md`, "Changing a package's level"): the three READMEs, the table in `docs/oss/versioning.md`, the root README, `levels.test.ts`, the expected versions in `release-plan-packages.test.ts`, then `set-version.ts` and the lockfile. In prisma/web: the policy page and everything that names the level.
- **The test of published paths** should cover MongoDB: `shells.test.ts:95` names its four packages by hand.
- **It cannot be undone.** Within a minor a level cannot go down even before it is published, and a GA package never goes below GA within Prisma 8.
- **It goes out with the next minor,** and `latest` still names the Early Access versions until that release is promoted.
- **For users:** every Prisma line moves from a tilde to a caret, by hand. pnpm wrote exact versions for the three Early Access packages, and those never move.
- **Release Candidate** exists as a level in between: the same tests and "only fixes go in", with no promise. PostgreSQL's soft launch played that part.

## 5. Deployments and local databases

| Deployment | Tested? | What the docs say |
| --- | --- | --- |
| Replica set with one member | Yes, every database test I found and the nightly quickstart, without login or TLS | Supported |
| Standalone server | No test found. The Docker page sets one up | "A standalone server is enough for this quickstart" |
| Replica set with several members, failover | No | Nothing found |
| Sharded cluster | No. In the code I found sharding only in one migration message, which says a `$out` stage cannot write into a sharded collection | Nothing found |
| MongoDB Atlas | No test found | Listed as working: "Any MongoDB deployment reachable with a `mongodb://` or `mongodb+srv://` URL" (`supported-databases`) |
| Amazon DocumentDB, Azure Cosmos DB | No | Nothing found, yet that sentence includes them. prisma/orm#13205 asks for DocumentDB, for earlier Prisma versions |
| Serverless and edge | No MongoDB entry like `@prisma/orm-postgres/serverless`, no example, no test | No MongoDB guide found. A user can pass their own `MongoClient` |

- What a user sees on a sharded cluster is not verified. Updates that do not name the shard key, unique indexes and renaming a collection have special rules there, so this needs a trial, not reading.
- What rights an Atlas user needs for `db sign` and migrations is not written down. Not verified.
- **Local database.** PostgreSQL users get a temporary database with `create-db`, and a local one from `prisma dev`. MongoDB users run Docker themselves, or sign up for Atlas. The documented Docker setup is standalone, where MongoDB refuses transactions, and the page sends those users to Atlas. TML-2313 (To-do) asks for a local replica set.
- Prisma Studio does not support MongoDB. PRS-1572 asks for a clear error for `mongodb://` addresses.
- Composer does not provision MongoDB. `dev:composer` starts a database for a PostgreSQL app, while a MongoDB app must be given `MONGODB_URL`.

## 6. The new user's first hour

### 6.1 The nightly check

- The MongoDB quickstart passed in 19 of the last 20 reports, 7 to 24 December. The one failure, 19 December, was the check's own: the site had added commands for another package manager and the script ran them. It passed again the same day.
- Last run: `create prisma` took 57 s, the whole page 66 s, four commands. `prisma` 8.0.1, `orm-mongo` 8.0.1-ea.0, `mongodb` 7.10.1.
- The friction reports say nothing about MongoDB, because the three agent runs build a PostgreSQL app. So "few steps, no workarounds" has been tested for MongoDB only as "the commands on the page work".
- The check starts a replica set, while the docs show a user without a server how to start a standalone one. Nothing tests that path.

### 6.2 Creating a project

| What a user sees | State | Breaking? | Size |
| --- | --- | --- | --- |
| `create prisma` with MongoDB ends with "Set MONGODB_URL", then the scripts `dev:composer` and `deploy`. It never mentions `DATABASE_URL`, `migration:plan` or `migrate`, which the quickstart needs. The docs explain the difference away | Confirmed in last night's log and `src/tasks/prisma-setup/presentation.ts` in create-prisma | No | One, in create-prisma |
| The PostgreSQL quickstart has a path with no database to install; MongoDB's has none | Read | No | Needs a design |
| `prisma-8.md`, written by `orm init`, says a user row has `id: ObjectId`. It is a string. It also shows `posts` on a row that did not include them | Confirmed: `init-quick-reference.md:25` against the output the docs show | No | One |
| The same file says transactions are tracked in a Linear ticket, with a link most users cannot open, and speaks of a "facade" | Read, same file | No | Same |
| If the project has `src/index.ts` and no README, `orm init` writes one that tells the user to run `db:up` and other scripts. I found nothing in `init` that writes those scripts; the docs say it adds `contract:emit` | Read: `init-readme.md`, `init-scaffold.ts:414`. Not run | No | One |
| The TypeScript starter contract has no unique index on `email`; the PSL one has. The docs mention it | Read: `templates.ts` | No | Same |
| `orm init` in a Prisma 6 MongoDB project prints four false warnings | TML-4284, a defect of 8.0.1. The docs tell users to ignore them | No | One |
| prisma/create-prisma#112, a failed install of MongoDB templates, is open but no longer happens | Already fixed, per its last comment and the nightly run | | |

### 6.3 The shipped skill

- **Wrong:** `quickstart.md:104` and `runtime.md:66` say a model without `@@map` is reached by its lower-cased name. It is the model name exactly as written: `db.orm.Task0` and `db.query.from('Project0')` compiled for models without `@@map` (run). `queries-mongo.md` calls the names "lowercased plurals", true only of the examples.
- **Misleading:** `queries-mongo.md` shows filtering by an `ObjectId` field in the builder without saying the value must be an `ObjectId` instance (found by the queries agent).
- **Honest about gaps:** transactions, `aggregate()`, include callbacks and Studio are listed as missing.
- There is no separate Prisma 6 upgrade skill in this repository; `quickstart.md` links to the guide. TML-2973 tracks one in prisma/skills and is marked In Review.
- TML-2443, "scalar types should be assignable to JS primitives", looks fixed for `mongo/string@1` and `mongo/objectId@1`, whose published output type is `string`. The ticket is still open.

### 6.4 The docs site

Passages that work around a defect or gap of ours. "Gap" means a missing feature.

| Page | What it tells the user | Behind it |
| --- | --- | --- |
| Upgrade guide, step 1 | "Ignore" four warnings | Defect, TML-4284 |
| Upgrade guide, step 1.3 | Eight kinds of schema feature must be edited, and some edits change the running Prisma 6 app, such as removing `@default(false)`, `onDelete` or a many-to-many relation | Gaps: TML-4182, TML-3339 and others. See `contract-and-upgrade.md` |
| Upgrade guide, step 1.4 | Do not follow the `prisma db update` that the message of `db verify` suggests while Prisma 6 owns the schema | Defect: the advice is wrong for this setup. No ticket found |
| Upgrade guide 2c, pipeline reference, "Switch from Mongoose" | Wrap ids in `new ObjectId(...)`, or the filter "silently matches nothing" | Defect in the builder, prisma/orm#30782 |
| Upgrade guide 2d, "Transactions" | Use the driver's sessions | Gap. The guide opens a second `MongoClient` in 2d and shares one in 2e, while the Transactions page advises sharing |
| Upgrade guide 4.3 | Install again after removing Prisma 6, or `npx prisma` runs another copy | Effect of the two command-line tools sharing a name |
| Pipeline reference | After `lookup` or `group` every value comes back raw | Defect, TML-4104 |
| Data modeling, pipeline reference | Pass `Decimal128`, not `BigNumber`, to `match()`; write `$$KEEP` through `f.rawPath` | Defect and gap |
| Data modeling | To match a field inside an embedded document, use the pipeline builder | **Looks outdated.** The skill says `where(MongoFieldFilter.eq('address.city', ...))` works. I did not run it |
| Cache middleware | It can be registered on MongoDB and does nothing | Gap, TML-4213; TML-4216 is a defect in its way |
| "Existing MongoDB database" | The user writes the contract to describe their collections | Gap: `contract infer` does not work on MongoDB (TML-3735) |

Missing or wrong:

- **No page found for:** deploying a MongoDB app or running it serverless; sharding, read preference and TLS; the rights a database user needs. "Set up Prisma ORM from scratch" uses PostgreSQL only. For a replica set, the docs link to MongoDB's manual.
- **Hidden limit:** `supported-versions` says every `prisma db` command refuses a MySQL, MariaDB or SQLite server that is too old, and does not say that MongoDB is not checked.
- **Too broad:** "any MongoDB deployment", section 5. After GA this sentence is a promise.
- **Repository README:** `packages/9-public/@prisma/orm-mongo/README.md` shows `mongo(url)`; the function takes one options object.
- At GA every page that says Early Access, or gives `~8.0.1-ea.0` ranges, changes on one day. Items 18, 26 and G1 of the PostgreSQL rollout checklist are the pattern.

## 7. Errors

- I found no plain `Error` thrown from the MongoDB packages' source. 71 lines raise the error that means "this is our bug". I did not check whether a user can reach each. A11 shows a path that reaches a bare `TypeError`.
- Internal words in messages a user can see: "Mongo binding not configured. Pass url/uri+dbName/mongoClient+dbName/binding" (`mongo.ts:158`), "Mongo driver already connected. Call close() before reconnecting with a new binding", and "MongoLoweredDraft" and "wire command" in the content hash error, which middleware authors see.
- How an Atlas or driver error looks when it passes through is not verified.

## 8. Not verified

- Behaviour on Atlas, on a sharded cluster, on a standalone server and on MongoDB 8.0.
- `orm init` for MongoDB under Yarn, pnpm and Bun; the README it writes.
- Whether driver 8 works with our code.
- Which of the published names an outside user needs, which decides what A1 may remove.
- Two installed copies of `mongodb` (A20).
- The upgrade rehearsal from 8.0.1-ea.0 to a later build.
- Where I say no ticket was found, I searched Linear by a few keywords only.
