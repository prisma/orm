# MongoDB GA: status

Updated 2027-01-02 11:05 UTC. You lifted the halt for all work on 2 January, and everything goes through Steward before it comes to you.

**[Needs you](#what-needs-you):** 0 pull requests to approve, and 5 other things.

## How far from GA

All projects here are musts for GA. A project is done when all its tickets are, and a ticket when all its work has merged. The bar counts tickets: █ done, ▒ in progress, ░ not started.

| Stream | Projects done | Tickets done | Bar | Tickets in progress | Tickets not started |
| --- | --- | --- | --- | --- | --- |
| Foundations and breaking changes | 1 of 11 | 13 of 122 (10%) | `██▒▒▒▒▒░░░░░░░░░░░░░` | 32 | 77 |
| Upgrade path from Prisma 6 | 0 of 3 | 2 of 16 (12%) | `██▒▒▒▒▒▒▒▒░░░░░░░░░░` | 6 | 8 |
| Query features | 0 of 2 | 0 of 3 (0%) | `▒▒▒▒▒▒▒░░░░░░░░░░░░░` | 1 | 2 |
| Docs and the new user's first hour | 0 of 1 | 0 of 5 (0%) | `░░░░░░░░░░░░░░░░░░░░` | 0 | 5 |
| Proof and release | 0 of 1 | 0 of 6 (0%) | `░░░░░░░░░░░░░░░░░░░░` | 0 | 6 |
| **All streams** | **1 of 18** | **15 of 152 (9%)** | `██▒▒▒▒▒░░░░░░░░░░░░░` | **39** | **98** |

**Progress** is a symbol, then the tickets done of all tickets: ✅ done · 🔄 in progress · ⏳ not started · ❓ needs a decision from you.

## Stream 1: Foundations and breaking changes

This stream decides the date: after GA, none of it can change before Prisma 9.

| # | Progress | Project | Pull requests | Next |
| --- | --- | --- | --- | --- |
| 1.1 | 🔄 1/11 | [The contract records each collection's fields](https://linear.app/prisma-company/project/mongodb-ga-the-contract-records-each-collections-fields-6435286e24fd) | Merged: [#31628](https://github.com/prisma/orm/pull/31628)<br>In work: [#31647](https://github.com/prisma/orm/pull/31647) | The new contract format, [#31647](https://github.com/prisma/orm/pull/31647) |
| 1.2 | 🔄 2/17 | [Migration files hold every BSON value, and a stopped migration loses nothing](https://linear.app/prisma-company/project/mongodb-ga-migration-files-hold-every-bson-value-and-every-transform-a9792b776c1b) | Merged: [#31624](https://github.com/prisma/orm/pull/31624), [#31704](https://github.com/prisma/orm/pull/31704)<br>In work: [#31646](https://github.com/prisma/orm/pull/31646), [#31657](https://github.com/prisma/orm/pull/31657), [#31660](https://github.com/prisma/orm/pull/31660), [#31696](https://github.com/prisma/orm/pull/31696), [#31700](https://github.com/prisma/orm/pull/31700), [#31702](https://github.com/prisma/orm/pull/31702) | [#31648](https://github.com/prisma/orm/pull/31648), which waits for unfinished indexes, then [#31646](https://github.com/prisma/orm/pull/31646), which signs after each migration. After that the same fault on MySQL, TML-4479, which is not counted here |
| 1.3 | ⏳ 0/15 | [The pipeline builder encodes what it sends and decodes what it reads](https://linear.app/prisma-company/project/mongodb-ga-the-pipeline-builder-encodes-what-it-sends-and-decodes-what-e02e35693d0e) | Not started | Starts when 1.4 has settled the client API |
| 1.4 | 🔄 1/17 | [The client's API agrees with PostgreSQL's](https://linear.app/prisma-company/project/mongodb-ga-the-clients-api-agrees-with-postgresqls-2ffc6c9beb9f) | Merged: [#31621](https://github.com/prisma/orm/pull/31621)<br>In work: [#31633](https://github.com/prisma/orm/pull/31633), [#31784](https://github.com/prisma/orm/pull/31784) | The client names, [#31633](https://github.com/prisma/orm/pull/31633), which can now take in [#31621](https://github.com/prisma/orm/pull/31621) |
| 1.5 | ⏳ 0/8 | [Polymorphic models are production-ready](https://linear.app/prisma-company/project/mongodb-ga-polymorphic-models-are-production-ready-469a7a83e6de) | Not started | Starts after 1.1 and 1.4 |
| 1.6 | 🔄 0/9 | [Reads tell the truth when a document differs from the contract](https://linear.app/prisma-company/project/mongodb-ga-reads-tell-the-truth-when-a-document-differs-from-the-b5d119db74fb) | In work: [#31620](https://github.com/prisma/orm/pull/31620) | [#31620](https://github.com/prisma/orm/pull/31620), which waited for [#31624](https://github.com/prisma/orm/pull/31624) |
| 1.7 | ⏳ 0/1 | [The packages publish only what we mean to keep](https://linear.app/prisma-company/project/mongodb-ga-the-packages-publish-only-what-we-mean-to-keep-82b9a2b6ba11) | Not started | Starts when 1.3, 1.4 and 1.5 are designed |
| 1.8 | 🔄 2/10 | [Driver and server versions we can stand behind](https://linear.app/prisma-company/project/mongodb-ga-driver-and-server-versions-we-can-stand-behind-for-all-of-da9765fd0742) | Merged: [#31622](https://github.com/prisma/orm/pull/31622), [#31630](https://github.com/prisma/orm/pull/31630)<br>In work: [#31641](https://github.com/prisma/orm/pull/31641), [#31655](https://github.com/prisma/orm/pull/31655) | Version 8 of the `mongodb` driver |
| 1.9 | 🔄 1/15 | [No setting is accepted and then ignored](https://linear.app/prisma-company/project/mongodb-ga-no-setting-is-accepted-and-then-ignored-d2c821e53e8e) | Merged: [#31683](https://github.com/prisma/orm/pull/31683)<br>In work: [#31695](https://github.com/prisma/orm/pull/31695), [#31702](https://github.com/prisma/orm/pull/31702) | A session of its own, when the open pull requests have merged |
| 1.10 | ✅ 5/5 | [ORM reads and writes that return or store the wrong data](https://linear.app/prisma-company/project/mongodb-ga-orm-reads-and-writes-that-return-or-store-the-wrong-data-921b9fab9c42) | Merged: [#31619](https://github.com/prisma/orm/pull/31619), [#31629](https://github.com/prisma/orm/pull/31629) |  |
| 1.11 | 🔄 1/14 | [The indexes a schema implies are the ones it gets](https://linear.app/prisma-company/project/mongodb-ga-the-indexes-a-schema-implies-are-the-ones-it-gets-772e1627f483) | Merged: [#31637](https://github.com/prisma/orm/pull/31637)<br>In work: [#31625](https://github.com/prisma/orm/pull/31625), [#31648](https://github.com/prisma/orm/pull/31648), [#31650](https://github.com/prisma/orm/pull/31650), [#31651](https://github.com/prisma/orm/pull/31651) | `@unique` on an optional field |

## Stream 2: Upgrade path from Prisma 6

Test: a real Prisma 6 application upgrades by following the guide.

| # | Progress | Project | Pull requests | Next |
| --- | --- | --- | --- | --- |
| 2.1 | 🔄 2/10 | [The Prisma 6 reader translates all that Prisma 8 can describe](https://linear.app/prisma-company/project/mongodb-ga-the-prisma-6-reader-translates-all-that-prisma-8-can-d1611246c654) | Merged: [#31623](https://github.com/prisma/orm/pull/31623), [#31629](https://github.com/prisma/orm/pull/31629)<br>In work: [#31631](https://github.com/prisma/orm/pull/31631), [#31644](https://github.com/prisma/orm/pull/31644), [#31651](https://github.com/prisma/orm/pull/31651), [#31658](https://github.com/prisma/orm/pull/31658) | `onDelete` and `onUpdate`, [#31631](https://github.com/prisma/orm/pull/31631), after [#31640](https://github.com/prisma/orm/pull/31640) |
| 2.2 | ⏳ 0/3 | [`contract print` writes a Prisma 8 schema from a Prisma 6 one](https://linear.app/prisma-company/project/mongodb-ga-contract-print-writes-a-prisma-8-schema-from-a-prisma-6-one-f5fd285b9f88) | Not started | Starts when there is room on the build machine |
| 2.3 | 🔄 0/3 | [A real Prisma 6 application upgrades by following the guide](https://linear.app/prisma-company/project/mongodb-ga-a-real-prisma-6-application-upgrades-by-following-the-guide-1a5af268f213) | In work: [#31647](https://github.com/prisma/orm/pull/31647) | Choose the application |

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

Nothing to approve.

### Other things

| What | When |
| --- | --- |
| **May `ContractSourceDiagnostic` in `packages/1-framework` get the optional field `nextActions`?** A warning or an error about a schema then also carries its advice in `contract emit --json`, as ADR 239 asks. The type `NextAction` exists already, and nothing in it is particular to a database. Steward objects to [#31631](https://github.com/prisma/orm/pull/31631) without it. I would say yes | Now: [#31631](https://github.com/prisma/orm/pull/31631) waits for it, and [#31644](https://github.com/prisma/orm/pull/31644) follows |
| **Ask Steward to evaluate [#31655](https://github.com/prisma/orm/pull/31655) and [#31647](https://github.com/prisma/orm/pull/31647)** by the comment `@prisma-steward` on each. Only an owner can: the author of [#31655](https://github.com/prisma/orm/pull/31655), MongoDB 7.0.3 as the oldest server, has used up three results, and [#31647](https://github.com/prisma/orm/pull/31647), the new contract format, has more than 100 files. Everything else on both is finished | Now: nothing else is left on them. [#31641](https://github.com/prisma/orm/pull/31641) follows [#31655](https://github.com/prisma/orm/pull/31655), and [#31650](https://github.com/prisma/orm/pull/31650) follows [#31647](https://github.com/prisma/orm/pull/31647) |
| **Allow a normal push to [#31650](https://github.com/prisma/orm/pull/31650).** A permission check refused it to the session that builds it. In its chat (workspace `mongo-filter-values`), send: *You may push this branch to [#31650](https://github.com/prisma/orm/pull/31650), without force.* | Before [#31647](https://github.com/prisma/orm/pull/31647) merges: [#31650](https://github.com/prisma/orm/pull/31650) follows it |
| **Allow one line of a test for [#31625](https://github.com/prisma/orm/pull/31625).** A permission check refused it, because the file is in the framework folder. In the chat "Take over slice 1" (workspace `mongo-relation-index`), send: *You may add `index` to the expected list in `completion-provider.attributes.test.ts`, commit it and push it to [#31625](https://github.com/prisma/orm/pull/31625).* | Before [#31625](https://github.com/prisma/orm/pull/31625) can pass CI |
| **A CodeRabbit seat for `wmadden-electric`.** Without one, all our pull requests share 25 messages an hour. An admin of the CodeRabbit organization can assign it | Soon: it holds up each review |

## Pull requests: in work, nothing to do

| Pull request | What changes | State |
| --- | --- | --- |
| [#31646](https://github.com/prisma/orm/pull/31646) | A second `db migrate` no longer repeats finished migrations. PostgreSQL and SQLite record each migration when it has finished, too | On the branch of [#31648](https://github.com/prisma/orm/pull/31648). All its reviewers read it now, and their findings go into one push |
| [#31769](https://github.com/prisma/orm/pull/31769) | On MySQL and MariaDB, `db migrate` signs the database after each migration, so an interrupted run doesn't repeat finished ones | Reduced and approved by its engineer. Goes on when [#31646](https://github.com/prisma/orm/pull/31646) has merged |
| [#31648](https://github.com/prisma/orm/pull/31648) | On MongoDB, Prisma waits until an index is finished before it signs the database. Until now it could sign one whose unique index MongoDB then removed | A small pull request corrects the check for API compatibility first. Then an owner has to ask Steward once more, because the author's three results are used up |
| [#31696](https://github.com/prisma/orm/pull/31696) | An interrupted migration that replaces an index under its name can go on, where today every further run stops at its first operation | Reduced to this one fault, which ordinary users can meet. Follows [#31646](https://github.com/prisma/orm/pull/31646) |
| [#31640](https://github.com/prisma/orm/pull/31640) | A Prisma 7 schema with `relationMode = "prisma"` can be read, on PostgreSQL. Our #31631 waits for it | Not ours: the session fionn-56 has it and asks you itself |
| [#31784](https://github.com/prisma/orm/pull/31784) | The query builder gets its agreed names: `db.mql` builds, `db.query(plan)` runs | A draft again: the review bot left nine remarks on 31 December, and one may be harmful. They are answered in one push. Then Steward, then you |
| [#31633](https://github.com/prisma/orm/pull/31633) | The agreed client names: `db.orm.User`, `db.mql`, `db.query(plan)` | Finished and read. Waits for [#31784](https://github.com/prisma/orm/pull/31784); then it takes in `main`, and an owner has to ask Steward for its evaluation, because about 170 files count |
| [#31695](https://github.com/prisma/orm/pull/31695) | `db init` on MongoDB leaves alone collections, indexes and validators that no contract declares, as on the other databases. Until now it refused to run | Follows a small pull request of its own, in which `db init` warns when the database is signed with another contract |
| [#31702](https://github.com/prisma/orm/pull/31702) | `db update` says correctly what it takes away, also the tables of an extension that the project has removed | Follows [#31700](https://github.com/prisma/orm/pull/31700) |
| [#31647](https://github.com/prisma/orm/pull/31647) | The new contract format: Prisma notices when a stored field changes | Finished and read. An owner has to ask Steward for its evaluation, because it has more than 100 files. Then your approval |
| [#31655](https://github.com/prisma/orm/pull/31655) | MongoDB 7.0.3 is the oldest server that Prisma supports, and the commands refuse an older one | Finished: CI has passed, no thread is open, and a local run of Steward has nothing left to correct. It needs your comment `@prisma-steward`, then your approval of five changes |
| [#31641](https://github.com/prisma/orm/pull/31641) | The query for an interrupted MongoDB copy finds it | Cut from 26 files to about 6, judged, and being built on the branch of [#31655](https://github.com/prisma/orm/pull/31655). Then Steward, then you |
| [#31627](https://github.com/prisma/orm/pull/31627) | Transactions in the MongoDB runtime | MongoDB gets `tx.transaction(fn)`, which answers your objection. It is being built here |
| [#31657](https://github.com/prisma/orm/pull/31657) | Data changes in migrations can use the typed query builder | Being cut from 137 files to about 45. What leaves it becomes tickets |
| [#31650](https://github.com/prisma/orm/pull/31650) | An index filter can hold dates and ids | A draft again: cut to the values in a filter. Follows [#31647](https://github.com/prisma/orm/pull/31647) |
| [#31660](https://github.com/prisma/orm/pull/31660) | Rules added by hand to a validator are reported, and `db migrate` stops before it removes one | Cut from 76 files to 38, on the branch of [#31646](https://github.com/prisma/orm/pull/31646), which it follows |
| [#31700](https://github.com/prisma/orm/pull/31700) | When `db init` refuses, its advice says what else `db update` would drop, and names the dry run first | In work again, with [#31695](https://github.com/prisma/orm/pull/31695) |
| [#31620](https://github.com/prisma/orm/pull/31620) | A MongoDB read fails when a stored value doesn't match its type. Until now it returned the wrong value | A local run of Steward objects that the decision record promises more than some reads do yet. Its author has the approach judged before changing it again |
| [#31625](https://github.com/prisma/orm/pull/31625) | Each relation gets an index | Cut, with `main` taken in, and in review. Follows a small pull request for TML-4468, and needs your permission for one line of a test |
| [#31643](https://github.com/prisma/orm/pull/31643) | `db.transaction()` with the ORM | After [#31627](https://github.com/prisma/orm/pull/31627) and [#31633](https://github.com/prisma/orm/pull/31633) |
| [#31631](https://github.com/prisma/orm/pull/31631) | The Prisma 6 reader accepts `onDelete` and `onUpdate`, with a warning | Two judges have read the corrections. What is left is wording, and the next actions of its warning. Steward objects without them, so it waits for your answer on the framework field |
| [#31644](https://github.com/prisma/orm/pull/31644) | Many-to-many relations over a list of ids | Being reduced, because it has about 100 files. Follows [#31631](https://github.com/prisma/orm/pull/31631) |
| [#31651](https://github.com/prisma/orm/pull/31651) | Indexes on fields inside embedded documents | Cut to about 85 files. Its reviewers and a local run of Steward have read it, and its author settles their findings in one push |
| [#31658](https://github.com/prisma/orm/pull/31658) | Generated ids, such as `uuid()` and `cuid()` | 65 files. Its reviewers and a local run of Steward have read it, and its author settles their findings in one push |

## Pull requests: merged

| Pull request | What changes | Merged |
| --- | --- | --- |
| [#31683](https://github.com/prisma/orm/pull/31683) | `db update` no longer drops the collections of extensions | 2026-12-31 |
| [#31621](https://github.com/prisma/orm/pull/31621) | `upsert` stores the `create` values when it inserts | 2026-12-30 |
| [#31624](https://github.com/prisma/orm/pull/31624) | Migrations keep dates, ids and other special values | 2026-12-30 |
| [#31637](https://github.com/prisma/orm/pull/31637) | Indexes work on collections with a default collation | 2026-12-27 |
| [#31619](https://github.com/prisma/orm/pull/31619) | `include` no longer repeats documents, and an update no longer loses operations | 2026-12-27 |
| [#31622](https://github.com/prisma/orm/pull/31622) | `db update` works on collections with a collation, and CI tests MongoDB 9.0 | 2026-12-27 |
| [#31628](https://github.com/prisma/orm/pull/31628) | Each model is stored in exactly one place | 2026-12-27 |
| [#31704](https://github.com/prisma/orm/pull/31704) | Two clearer sentences of the command line: what to do after a failed migration, and why an apply skipped operations | 2026-12-27 |
| [#31623](https://github.com/prisma/orm/pull/31623) | Creating a document requires an id when MongoDB can't generate it | 2026-12-24 |
| [#31630](https://github.com/prisma/orm/pull/31630) | Our published types don't depend on the driver version | 2026-12-24 |

---

This page follows GitHub every few minutes. The plan is in [planning/mongodb-ga](https://github.com/prisma/orm/blob/planning/mongodb-ga/planning/index.md), and the tickets are in [Linear](https://linear.app/prisma-company/initiative/3a7fd42e-8f59-4ec3-81d8-e27d820aced8).
