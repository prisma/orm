# MongoDB GA: status

Updated 2026-12-29 21:16 UTC. Work is halted since 28 December, except on [#31621](https://github.com/prisma/orm/pull/31621), [#31624](https://github.com/prisma/orm/pull/31624) and [#31629](https://github.com/prisma/orm/pull/31629).

**[Needs you](#what-needs-you):** 21 pull requests to approve, and 4 other things.

## How far from GA

All projects here are musts for GA. A project is done when all its tickets are, and a ticket when all its work has merged. The bar counts tickets: █ done, ▒ in progress, ░ not started.

| Stream | Projects done | Tickets done | Bar | Tickets in progress | Tickets not started |
| --- | --- | --- | --- | --- | --- |
| Foundations and breaking changes | 0 of 11 | 8 of 112 (7%) | `█▒▒▒▒▒▒▒▒░░░░░░░░░░░` | 44 | 60 |
| Upgrade path from Prisma 6 | 0 of 3 | 1 of 13 (7%) | `██▒▒▒▒▒▒▒▒▒░░░░░░░░░` | 6 | 6 |
| Query features | 0 of 2 | 0 of 3 (0%) | `▒▒▒▒▒▒▒░░░░░░░░░░░░░` | 1 | 2 |
| Docs and the new user's first hour | 0 of 1 | 0 of 5 (0%) | `░░░░░░░░░░░░░░░░░░░░` | 0 | 5 |
| Proof and release | 0 of 1 | 0 of 6 (0%) | `░░░░░░░░░░░░░░░░░░░░` | 0 | 6 |
| **All streams** | **0 of 18** | **9 of 139 (6%)** | `█▒▒▒▒▒▒▒▒░░░░░░░░░░░` | **51** | **79** |

**Progress** is a symbol, then the tickets done of all tickets: ✅ done · 🔄 in progress · ⏳ not started · ❓ needs a decision from you.

## Stream 1: Foundations and breaking changes

This stream decides the date: after GA, none of it can change before Prisma 9.

| # | Progress | Project | Pull requests | Next |
| --- | --- | --- | --- | --- |
| 1.1 | 🔄 1/11 | [The contract records each collection's fields](https://linear.app/prisma-company/project/mongodb-ga-the-contract-records-each-collections-fields-6435286e24fd) | Merged: [#31628](https://github.com/prisma/orm/pull/31628)<br>Waits for you: [#31626](https://github.com/prisma/orm/pull/31626), [#31647](https://github.com/prisma/orm/pull/31647), [#31652](https://github.com/prisma/orm/pull/31652) | Merge the new contract format, after [#31683](https://github.com/prisma/orm/pull/31683) |
| 1.2 | 🔄 1/18 | [Migration files hold every BSON value, and a stopped migration loses nothing](https://linear.app/prisma-company/project/mongodb-ga-migration-files-hold-every-bson-value-and-every-transform-a9792b776c1b) | Merged: [#31704](https://github.com/prisma/orm/pull/31704)<br>Approved: [#31703](https://github.com/prisma/orm/pull/31703)<br>Waits for you: [#31624](https://github.com/prisma/orm/pull/31624), [#31646](https://github.com/prisma/orm/pull/31646), [#31657](https://github.com/prisma/orm/pull/31657), [#31660](https://github.com/prisma/orm/pull/31660), [#31686](https://github.com/prisma/orm/pull/31686), [#31696](https://github.com/prisma/orm/pull/31696), [#31698](https://github.com/prisma/orm/pull/31698), [#31700](https://github.com/prisma/orm/pull/31700), [#31702](https://github.com/prisma/orm/pull/31702), [#31707](https://github.com/prisma/orm/pull/31707) | [#31624](https://github.com/prisma/orm/pull/31624) through Steward, then the fix for the loss of documents, [#31646](https://github.com/prisma/orm/pull/31646) |
| 1.3 | ⏳ 0/12 | [The pipeline builder encodes what it sends and decodes what it reads](https://linear.app/prisma-company/project/mongodb-ga-the-pipeline-builder-encodes-what-it-sends-and-decodes-what-e02e35693d0e) | Not started | Starts when 1.4 has settled the client API |
| 1.4 | 🔄 0/13 | [The client's API agrees with PostgreSQL's](https://linear.app/prisma-company/project/mongodb-ga-the-clients-api-agrees-with-postgresqls-2ffc6c9beb9f) | Waits for you: [#31621](https://github.com/prisma/orm/pull/31621)<br>In work: [#31633](https://github.com/prisma/orm/pull/31633) | Merge [#31621](https://github.com/prisma/orm/pull/31621), then the client names, [#31633](https://github.com/prisma/orm/pull/31633) |
| 1.5 | ⏳ 0/7 | [Polymorphic models are production-ready](https://linear.app/prisma-company/project/mongodb-ga-polymorphic-models-are-production-ready-469a7a83e6de) | Not started | Starts after 1.1 and 1.4 |
| 1.6 | 🔄 0/9 | [Reads tell the truth when a document differs from the contract](https://linear.app/prisma-company/project/mongodb-ga-reads-tell-the-truth-when-a-document-differs-from-the-b5d119db74fb) | In work: [#31620](https://github.com/prisma/orm/pull/31620) | [#31620](https://github.com/prisma/orm/pull/31620), once [#31624](https://github.com/prisma/orm/pull/31624) has merged |
| 1.7 | ⏳ 0/1 | [The packages publish only what we mean to keep](https://linear.app/prisma-company/project/mongodb-ga-the-packages-publish-only-what-we-mean-to-keep-82b9a2b6ba11) | Not started | Starts when 1.3, 1.4 and 1.5 are designed |
| 1.8 | 🔄 2/10 | [Driver and server versions we can stand behind](https://linear.app/prisma-company/project/mongodb-ga-driver-and-server-versions-we-can-stand-behind-for-all-of-da9765fd0742) | Merged: [#31622](https://github.com/prisma/orm/pull/31622), [#31630](https://github.com/prisma/orm/pull/31630)<br>Waits for you: [#31641](https://github.com/prisma/orm/pull/31641), [#31655](https://github.com/prisma/orm/pull/31655) | Version 8 of the `mongodb` driver |
| 1.9 | 🔄 0/15 | [No setting is accepted and then ignored](https://linear.app/prisma-company/project/mongodb-ga-no-setting-is-accepted-and-then-ignored-d2c821e53e8e) | Approved: [#31683](https://github.com/prisma/orm/pull/31683)<br>Waits for you: [#31695](https://github.com/prisma/orm/pull/31695) | A session of its own, when the open pull requests have merged |
| 1.10 | 🔄 3/5 | [ORM reads and writes that return or store the wrong data](https://linear.app/prisma-company/project/mongodb-ga-orm-reads-and-writes-that-return-or-store-the-wrong-data-921b9fab9c42) | Merged: [#31619](https://github.com/prisma/orm/pull/31619)<br>Waits for you: [#31629](https://github.com/prisma/orm/pull/31629) | Merge the UUID type, now in [#31629](https://github.com/prisma/orm/pull/31629) |
| 1.11 | 🔄 1/11 | [The indexes a schema implies are the ones it gets](https://linear.app/prisma-company/project/mongodb-ga-the-indexes-a-schema-implies-are-the-ones-it-gets-772e1627f483) | Merged: [#31637](https://github.com/prisma/orm/pull/31637)<br>Waits for you: [#31648](https://github.com/prisma/orm/pull/31648), [#31650](https://github.com/prisma/orm/pull/31650)<br>In work: [#31625](https://github.com/prisma/orm/pull/31625), [#31651](https://github.com/prisma/orm/pull/31651) | `@unique` on an optional field |

## Stream 2: Upgrade path from Prisma 6

Test: a real Prisma 6 application upgrades by following the guide.

| # | Progress | Project | Pull requests | Next |
| --- | --- | --- | --- | --- |
| 2.1 | 🔄 1/9 | [The Prisma 6 reader translates all that Prisma 8 can describe](https://linear.app/prisma-company/project/mongodb-ga-the-prisma-6-reader-translates-all-that-prisma-8-can-d1611246c654) | Merged: [#31623](https://github.com/prisma/orm/pull/31623)<br>Waits for you: [#31629](https://github.com/prisma/orm/pull/31629)<br>In work: [#31631](https://github.com/prisma/orm/pull/31631), [#31644](https://github.com/prisma/orm/pull/31644), [#31651](https://github.com/prisma/orm/pull/31651), [#31658](https://github.com/prisma/orm/pull/31658) | Merge [#31629](https://github.com/prisma/orm/pull/31629), with the UUID type |
| 2.2 | ⏳ 0/3 | [`contract print` writes a Prisma 8 schema from a Prisma 6 one](https://linear.app/prisma-company/project/mongodb-ga-contract-print-writes-a-prisma-8-schema-from-a-prisma-6-one-f5fd285b9f88) | Not started | Starts when there is room on the build machine |
| 2.3 | ⏳ 0/1 | [A real Prisma 6 application upgrades by following the guide](https://linear.app/prisma-company/project/mongodb-ga-a-real-prisma-6-application-upgrades-by-following-the-guide-1a5af268f213) | Not started | Choose the application |

## Stream 3: Query features

Chosen for GA, although they only add something.

| # | Progress | Project | Pull requests | Next |
| --- | --- | --- | --- | --- |
| 3.1 | ❓ 0/2 | [Transactions](https://linear.app/prisma-company/project/mongodb-ga-transactions-19cad6d99cc6) | In work: [#31627](https://github.com/prisma/orm/pull/31627), [#31643](https://github.com/prisma/orm/pull/31643) | You settle what Prisma says about nested transactions |
| 3.2 | ⏳ 0/1 | [Typed filters and refinable includes](https://linear.app/prisma-company/project/mongodb-ga-typed-filters-and-refinable-includes-a8847df2d4e7) | Not started | Starts when 1.4 has settled the client API |

## Stream 4: Docs and the new user's first hour

Test: an agent builds a MongoDB application from the docs, with no workarounds.

| # | Progress | Project | Pull requests | Next |
| --- | --- | --- | --- | --- |
| 4.1 | ⏳ 0/5 | [A new user or agent builds an app from the docs](https://linear.app/prisma-company/project/mongodb-ga-a-new-user-or-agent-builds-an-app-from-the-docs-with-no-078edf5899af) | Not started | Starts when the API has stopped changing |

## Stream 5: Proof and release

Test: it runs on the oldest supported server, on Atlas and on a sharded cluster.

| # | Progress | Project | Pull requests | Next |
| --- | --- | --- | --- | --- |
| 5.1 | ⏳ 0/6 | [Proven on the deployments we claim to support](https://linear.app/prisma-company/project/mongodb-ga-proven-on-the-deployments-we-claim-to-support-65edeb996e8f) | Not started | Trials on Atlas and on a sharded cluster |

## What needs you

### Pull requests to approve

Best from the top: those hold up the most other work. You can approve one before the one it merges after.

|  | Pull request | What changes | What to weigh | State | Order |
| --- | --- | --- | --- | --- | --- |
| 1 | [#31629](https://github.com/prisma/orm/pull/31629) | The Prisma 6 reader accepts ids of any type, and MongoDB gets a UUID type | **Your priority.** Reading a UUID from a `Bytes` field now fails, and some teams have to rewrite data with their programs stopped. An index on the id alone is refused. `Unsupported` fields become visible in the client. `Uuid` stays for all of Prisma 8. Steward stopped at its cost limit, with one point open: `migration plan` asks nothing when `Bytes` becomes `Uuid`, as for `DateTime` and `Date` today; TML-4396 closes that before GA | 🔄 Checks running. You can approve |  |
| 2 | [#31624](https://github.com/prisma/orm/pull/31624) | Migrations keep dates, ids and other special values | **Urgent:** [#31646](https://github.com/prisma/orm/pull/31646), the next one, waits for it. Steward has passed everything and only needs an owner; approving on GitHub settles it. Eight functions become public, and can still change until GA. How they are stored is final at GA. A database below GA may change its part of a file format without a new version number. One exception to a recorded decision (ADR 331): when 8.0.1 lost a value in a MongoDB migration, or Prisma can't evaluate its hand-written check, we advise to correct that migration, although it gets a new hash and some databases have applied it | ✅ Ready |  |
| 3 | [#31646](https://github.com/prisma/orm/pull/31646) | A second `db migrate` no longer repeats finished migrations | **Urgent:** in 8.0.1 the repeat can delete a collection's documents. A database that 8.0.1 has already stopped stays in danger until somebody corrects it by hand; the upgrade instructions say how. New: when a finished migration written by hand has copied a collection and a later one drops it, documents written after a stop are lost, because the copy isn't repeated any more | 🔧 Conflict, being fixed. You can still approve | Merges after [#31624](https://github.com/prisma/orm/pull/31624) |
| 4 | [#31648](https://github.com/prisma/orm/pull/31648) | `db migrate` waits for an unfinished index build before it signs | Has to ship in the same release as [#31646](https://github.com/prisma/orm/pull/31646). A database user with a custom role needs one more right, or the commands that read the schema stop. A database that 8.0.1 already signed without an index has to be checked once by hand. Changes recorded rules (ADR 188, ADR 038 and ADR 317). The bot Steward would reject it, because the MongoDB target writes a `migration plan` command itself, which the documents leave to the CLI. I would approve it anyway: nobody loses data by it, the repair needs a change to the framework, and TML-4626 has it | ✅ Ready | Merges after [#31646](https://github.com/prisma/orm/pull/31646) |
| 5 | [#31686](https://github.com/prisma/orm/pull/31686) | `db migrate` stops before it drops a collection that 8.0.1 already renamed into place | Has to ship in the same release as [#31646](https://github.com/prisma/orm/pull/31646). It also stops some healthy projects: a team that rebuilds a collection in two deploys has to rename one collection by hand. Some databases in danger are still not caught, mostly in projects without validators. `db migrate --dry-run` does not show this stop, so a preview can pass and the deploy then stops before it changes anything. The bot Steward asks whether that is allowed; [#31660](https://github.com/prisma/orm/pull/31660) writes it into ADR 349, and I think it is right | ✅ Ready | Merges after [#31648](https://github.com/prisma/orm/pull/31648) |
| 6 | [#31696](https://github.com/prisma/orm/pull/31696) | A MongoDB migration that stopped in the middle can be finished by running `db migrate` again, without losing documents | `db verify` fails on every MongoDB database after the upgrade until one command has changed it. Nobody may run `db migrate` of 8.0.1 while a migration is unfinished. `db sign`, `db update` and `db init` refuse while a migration of the application is unfinished. After some stops somebody has to do a step by hand. Rare losses remain with copies written by hand. One of them is new here, and [#31707](https://github.com/prisma/orm/pull/31707) fixes it, so both have to ship in the same release. Merges after [#31686](https://github.com/prisma/orm/pull/31686) and [#31683](https://github.com/prisma/orm/pull/31683) | 🔧 Conflict, being fixed. You can still approve | Merges after [#31686](https://github.com/prisma/orm/pull/31686) |
| 7 | [#31707](https://github.com/prisma/orm/pull/31707) | After a stopped migration, a hand-written update of a nested field no longer replaces a value that the application wrote | Has to ship in the same release as [#31696](https://github.com/prisma/orm/pull/31696), which brings this loss. Such updates now also stop the second run where no value is in danger, and the user makes the change by hand. Migrations that Prisma plans aren't affected | ✅ Ready | Merges after [#31696](https://github.com/prisma/orm/pull/31696) |
| 8 | [#31621](https://github.com/prisma/orm/pull/31621) | `upsert` stores the `create` values when it inserts | Existing code still compiles but stores different data. When two calls insert the same key at once, some can get an error from MongoDB, and the application decides what to do. Also stops `upsert` from overwriting some stored documents. Two things to judge: the field name `prisma_upsert_inserting` is reserved, and a stored document with nothing but its `_id` can count as new. Steward has nothing left against design or code, only two missing sentences in the description, which its author adds. Please approve it on GitHub | 🔧 Conflict, being fixed. You can still approve |  |
| 9 | [#31640](https://github.com/prisma/orm/pull/31640) | A Prisma 7 schema with `relationMode = "prisma"` can be read. PostgreSQL, from the session fionn-56 | Not MongoDB work, but two of our pull requests wait for it. Prisma 8 doesn't delete related rows as the Prisma 7 client does, and `contract emit` warns about that | ✅ Ready |  |
| 10 | [#31626](https://github.com/prisma/orm/pull/31626) | Works out which fields each collection's documents hold. Preparation for the contract format | One new public function | ✅ Ready |  |
| 11 | [#31695](https://github.com/prisma/orm/pull/31695) | `db init` leaves alone what no contract declares, and `db update` no longer says that a removed extension's collections stay | Corrects a recorded decision (ADR 212): `db update` keeps dropping what a removed extension created, and now says so, on every database. Merges after [#31683](https://github.com/prisma/orm/pull/31683) | ✅ Ready | Merges after [#31683](https://github.com/prisma/orm/pull/31683) |
| 12 | [#31702](https://github.com/prisma/orm/pull/31702) | `db update` says when it switches off a collection's change stream images, and how to keep them | It still doesn't ask. A project with a Prisma schema can't declare them yet; that is planned before GA. Merges after [#31695](https://github.com/prisma/orm/pull/31695) | ✅ Ready | Merges after [#31695](https://github.com/prisma/orm/pull/31695) |
| 13 | [#31647](https://github.com/prisma/orm/pull/31647) | The new contract format: Prisma notices when a stored field changes | The format is final at GA. Every MongoDB contract gets a new hash, and a team upgrades together. Has to ship in the same release as [#31683](https://github.com/prisma/orm/pull/31683) and merges after it. Adds rules to the design docs, most of them in the new ADR 360. The bot Steward would reject it until [#31624](https://github.com/prisma/orm/pull/31624) is in `main`, because only then may a format below GA change without a new version number | ✅ Ready | Merges after [#31626](https://github.com/prisma/orm/pull/31626) |
| 14 | [#31655](https://github.com/prisma/orm/pull/31655) | MongoDB 7.0 is the oldest server we support | Older servers are refused. A team that skips the upgrade notes may find out in a deploy. We then have to support 7.0 until 31 August 2027. Changes ADR 222 (oldest versions) and ADR 335 (how a server is checked). The bot Steward would reject it, because one rare error says how to repair the problem in a sentence and not in the structured `nextActions` that ADR 239 asks for. I would approve it anyway: other MongoDB errors have the same gap, closing it needs a change to the framework, and TML-4625 has it | 🔧 Conflict, being fixed. You can still approve |  |
| 15 | [#31641](https://github.com/prisma/orm/pull/31641) | Safer advice when a migration's copy loses its connection | Prisma prints instructions and doesn't find or end the copy itself. On Atlas Free and Flex only the instructions protect the data. Changes ADR 188 and ADR 198 | ✅ Ready |  |
| 16 | [#31652](https://github.com/prisma/orm/pull/31652) | `db update` accepts a renamed model in a shared collection | It offers less help when a model there loses a field | ✅ Ready | Merges after [#31626](https://github.com/prisma/orm/pull/31626) |
| 17 | [#31657](https://github.com/prisma/orm/pull/31657) | Data changes in migrations can use the typed query builder | `dataTransform` returns a promise from now on, final at GA. One aggregation workaround in ordinary queries gives another result, without an error | 🔧 Conflict, being fixed. You can still approve | Merges after [#31624](https://github.com/prisma/orm/pull/31624) |
| 18 | [#31650](https://github.com/prisma/orm/pull/31650) | An index filter can hold dates and ids | The stored form is final at GA. After the upgrade a unique index can be missing until repeated values are repaired. Merges straight after [#31647](https://github.com/prisma/orm/pull/31647), whose commits it contains, and has to ship with [#31646](https://github.com/prisma/orm/pull/31646) and [#31648](https://github.com/prisma/orm/pull/31648) | 🔧 Conflict, being fixed. You can still approve | Merges after [#31624](https://github.com/prisma/orm/pull/31624) |
| 19 | [#31660](https://github.com/prisma/orm/pull/31660) | Rules added by hand to a validator are reported, and `db migrate` stops before it removes one | A deploy can stop where 8.0.1 deleted the rule. The new option `removeConditions` is stored with a migration and is final at GA. `db update` still removes the rule, and prints it. Changes ADR 349: `db migrate --dry-run` leaves out checks that need the server or the application's own collections, so a preview can pass and the deploy then stops before it changes anything | ✅ Ready | Merges after [#31646](https://github.com/prisma/orm/pull/31646) |
| 20 | [#31700](https://github.com/prisma/orm/pull/31700) | When `db init` refuses, its advice says what else `db update` would drop, and names the dry run first | Only texts, but on every database, and in the framework folder. `db update` still drops an index without asking. A script that runs the first next action of `db init` now gets a dry run and no update | 🔧 Conflict, being fixed. You can still approve |  |
| 21 | [#31698](https://github.com/prisma/orm/pull/31698) | Collection names that begin with `prisma_` are reserved for Prisma on MongoDB, so that an older release never drops a collection a later one adds | A few projects have to rename a collection, and users of an extension with such a name wait for its author. In one case nobody is told that documents stayed in the old collection: the new application was deployed before `db update`, without a copy of the signed contract. Widens a recorded decision (ADR 339): within Prisma 8, Prisma may also add a collection of its own on MongoDB, as it may add tables on the other databases | ✅ Ready |  |

### Other things

| What | When |
| --- | --- |
| **Decide who fixes a loss of data on MySQL (TML-4479).** 8.0.1-ea.0 can delete rows the way it does on MongoDB: a second `db migrate` after a stop drops a table or column again. Run on MySQL 8.4. It is outside the MongoDB work, and nobody works on MySQL. I suggest that I start a session for it that builds on [#31646](https://github.com/prisma/orm/pull/31646). Answer in the chat "ringo-64". | Soon: it is in the released version |
| **Settle whether MongoDB can ever have nested transactions.** [#31627](https://github.com/prisma/orm/pull/31627) said that there are none, and you objected. The session vader-75 discusses it with you in its own chat (workspace `mongo-transactions`). [#31627](https://github.com/prisma/orm/pull/31627) and [#31643](https://github.com/prisma/orm/pull/31643) wait for it. | Soon: two pull requests wait |
| **Allow a one-line test change.** The rule that protects the framework folder made the permission check refuse it. In the chat "Take over slice 1" (workspace `mongo-relation-index`), send: *You may add `index` to the expected list in `completion-provider.attributes.test.ts`, commit it and push it to [#31625](https://github.com/prisma/orm/pull/31625).* | **Now:** [#31625](https://github.com/prisma/orm/pull/31625) is finished and waits only for this |
| **A CodeRabbit seat for `wmadden-electric`.** Without one, all our pull requests share a small review allowance: 25 messages an hour, and 10 reviews at a time. On 29 December it held up [#31624](https://github.com/prisma/orm/pull/31624) and [#31629](https://github.com/prisma/orm/pull/31629) for more than half an hour each. An admin of the CodeRabbit organization can assign it. | Soon: Steward waits for CodeRabbit each time |

## Pull requests: approved, on the way

| Pull request | What changes | State |
| --- | --- | --- |
| [#31683](https://github.com/prisma/orm/pull/31683) | `db update` no longer drops the collections of extensions | Held until [#31646](https://github.com/prisma/orm/pull/31646), [#31648](https://github.com/prisma/orm/pull/31648) and [#31686](https://github.com/prisma/orm/pull/31686) have merged: its instructions are only true with them |
| [#31703](https://github.com/prisma/orm/pull/31703) | `db sign` and `db verify` say that a collection with a reserved name is there, and how to rename it | Merges after [#31698](https://github.com/prisma/orm/pull/31698) |

## Pull requests: not ready yet, nothing to do

| Pull request | What changes | State |
| --- | --- | --- |
| [#31633](https://github.com/prisma/orm/pull/31633) | The agreed client names: `db.orm.User`, `db.mql`, `db.query(plan)` | Takes in [#31621](https://github.com/prisma/orm/pull/31621) first, then it is ready for you |
| [#31627](https://github.com/prisma/orm/pull/31627) | Transactions in the MongoDB runtime | Waits for your answer about nested transactions, see above |
| [#31620](https://github.com/prisma/orm/pull/31620) | A read fails when a stored value doesn't match its type | Passed my check. Waits for [#31624](https://github.com/prisma/orm/pull/31624) to merge |
| [#31625](https://github.com/prisma/orm/pull/31625) | Each relation gets an index | Waits for your permission above |
| [#31643](https://github.com/prisma/orm/pull/31643) | `db.transaction()` with the ORM | Waits for your answer about nested transactions, see above, and for [#31621](https://github.com/prisma/orm/pull/31621), [#31627](https://github.com/prisma/orm/pull/31627) and [#31633](https://github.com/prisma/orm/pull/31633) |
| [#31631](https://github.com/prisma/orm/pull/31631) | The Prisma 6 reader accepts `onDelete` and `onUpdate`, with a warning | In work |
| [#31644](https://github.com/prisma/orm/pull/31644) | Many-to-many relations over a list of ids | In work |
| [#31651](https://github.com/prisma/orm/pull/31651) | Indexes on fields inside embedded documents | In work |
| [#31658](https://github.com/prisma/orm/pull/31658) | Generated ids, such as `uuid()` and `cuid()` | In work |

## Pull requests: merged

| Pull request | What changes | Merged |
| --- | --- | --- |
| [#31637](https://github.com/prisma/orm/pull/31637) | Indexes work on collections with a default collation | 2026-12-27 |
| [#31619](https://github.com/prisma/orm/pull/31619) | `include` no longer repeats documents, and an update no longer loses operations | 2026-12-27 |
| [#31622](https://github.com/prisma/orm/pull/31622) | `db update` works on collections with a collation, and CI tests MongoDB 9.0 | 2026-12-27 |
| [#31628](https://github.com/prisma/orm/pull/31628) | Each model is stored in exactly one place | 2026-12-27 |
| [#31704](https://github.com/prisma/orm/pull/31704) | Two clearer sentences of the command line: what to do after a failed migration, and why an apply skipped operations | 2026-12-27 |
| [#31623](https://github.com/prisma/orm/pull/31623) | Creating a document requires an id when MongoDB can't generate it | 2026-12-24 |
| [#31630](https://github.com/prisma/orm/pull/31630) | Our published types don't depend on the driver version | 2026-12-24 |

---

This page follows GitHub every few minutes. The plan is in [planning/mongodb-ga](https://github.com/prisma/orm/blob/planning/mongodb-ga/planning/index.md), and the tickets are in [Linear](https://linear.app/prisma-company/initiative/3a7fd42e-8f59-4ec3-81d8-e27d820aced8).
