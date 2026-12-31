# MongoDB GA: status

Updated 2026-12-31 01:25 UTC. You halted the work on 28 December. It goes on for the fix for the loss of documents ([#31646](https://github.com/prisma/orm/pull/31646), [#31648](https://github.com/prisma/orm/pull/31648) and [#31686](https://github.com/prisma/orm/pull/31686)), for [#31700](https://github.com/prisma/orm/pull/31700), and for four pull requests that take in others: [#31698](https://github.com/prisma/orm/pull/31698), [#31695](https://github.com/prisma/orm/pull/31695), [#31696](https://github.com/prisma/orm/pull/31696) and [#31626](https://github.com/prisma/orm/pull/31626).

**[Needs you](#what-needs-you):** 3 pull requests to approve, and 6 other things.

## How far from GA

All projects here are musts for GA. A project is done when all its tickets are, and a ticket when all its work has merged. The bar counts tickets: █ done, ▒ in progress, ░ not started.

| Stream | Projects done | Tickets done | Bar | Tickets in progress | Tickets not started |
| --- | --- | --- | --- | --- | --- |
| Foundations and breaking changes | 1 of 11 | 12 of 118 (10%) | `██▒▒▒▒▒▒▒░░░░░░░░░░░` | 40 | 66 |
| Upgrade path from Prisma 6 | 0 of 3 | 2 of 13 (15%) | `███▒▒▒▒▒▒▒▒░░░░░░░░░` | 5 | 6 |
| Query features | 0 of 2 | 0 of 3 (0%) | `▒▒▒▒▒▒▒░░░░░░░░░░░░░` | 1 | 2 |
| Docs and the new user's first hour | 0 of 1 | 0 of 5 (0%) | `░░░░░░░░░░░░░░░░░░░░` | 0 | 5 |
| Proof and release | 0 of 1 | 0 of 6 (0%) | `░░░░░░░░░░░░░░░░░░░░` | 0 | 6 |
| **All streams** | **1 of 18** | **14 of 145 (9%)** | `██▒▒▒▒▒▒░░░░░░░░░░░░` | **46** | **85** |

**Progress** is a symbol, then the tickets done of all tickets: ✅ done · 🔄 in progress · ⏳ not started · ❓ needs a decision from you.

## Stream 1: Foundations and breaking changes

This stream decides the date: after GA, none of it can change before Prisma 9.

| # | Progress | Project | Pull requests | Next |
| --- | --- | --- | --- | --- |
| 1.1 | 🔄 1/11 | [The contract records each collection's fields](https://linear.app/prisma-company/project/mongodb-ga-the-contract-records-each-collections-fields-6435286e24fd) | Merged: [#31628](https://github.com/prisma/orm/pull/31628)<br>In work: [#31626](https://github.com/prisma/orm/pull/31626)<br>Halted: [#31647](https://github.com/prisma/orm/pull/31647) | [#31626](https://github.com/prisma/orm/pull/31626), then the new contract format, [#31647](https://github.com/prisma/orm/pull/31647), after [#31683](https://github.com/prisma/orm/pull/31683) |
| 1.2 | 🔄 2/22 | [Migration files hold every BSON value, and a stopped migration loses nothing](https://linear.app/prisma-company/project/mongodb-ga-migration-files-hold-every-bson-value-and-every-transform-a9792b776c1b) | Merged: [#31624](https://github.com/prisma/orm/pull/31624), [#31704](https://github.com/prisma/orm/pull/31704)<br>Waits for you: [#31646](https://github.com/prisma/orm/pull/31646), [#31686](https://github.com/prisma/orm/pull/31686)<br>In work: [#31696](https://github.com/prisma/orm/pull/31696), [#31698](https://github.com/prisma/orm/pull/31698), [#31700](https://github.com/prisma/orm/pull/31700), [#31702](https://github.com/prisma/orm/pull/31702)<br>Halted: [#31657](https://github.com/prisma/orm/pull/31657), [#31660](https://github.com/prisma/orm/pull/31660) | The fix for the loss of documents: [#31646](https://github.com/prisma/orm/pull/31646), then [#31648](https://github.com/prisma/orm/pull/31648) and [#31686](https://github.com/prisma/orm/pull/31686). After that the same fault on MySQL, TML-4479, which is not counted here |
| 1.3 | ⏳ 0/12 | [The pipeline builder encodes what it sends and decodes what it reads](https://linear.app/prisma-company/project/mongodb-ga-the-pipeline-builder-encodes-what-it-sends-and-decodes-what-e02e35693d0e) | Not started | Starts when 1.4 has settled the client API |
| 1.4 | 🔄 1/13 | [The client's API agrees with PostgreSQL's](https://linear.app/prisma-company/project/mongodb-ga-the-clients-api-agrees-with-postgresqls-2ffc6c9beb9f) | Merged: [#31621](https://github.com/prisma/orm/pull/31621)<br>Halted: [#31633](https://github.com/prisma/orm/pull/31633) | The client names, [#31633](https://github.com/prisma/orm/pull/31633), which can now take in [#31621](https://github.com/prisma/orm/pull/31621) |
| 1.5 | ⏳ 0/7 | [Polymorphic models are production-ready](https://linear.app/prisma-company/project/mongodb-ga-polymorphic-models-are-production-ready-469a7a83e6de) | Not started | Starts after 1.1 and 1.4 |
| 1.6 | 🔄 0/9 | [Reads tell the truth when a document differs from the contract](https://linear.app/prisma-company/project/mongodb-ga-reads-tell-the-truth-when-a-document-differs-from-the-b5d119db74fb) | Halted: [#31620](https://github.com/prisma/orm/pull/31620) | [#31620](https://github.com/prisma/orm/pull/31620), which waited for [#31624](https://github.com/prisma/orm/pull/31624) |
| 1.7 | ⏳ 0/1 | [The packages publish only what we mean to keep](https://linear.app/prisma-company/project/mongodb-ga-the-packages-publish-only-what-we-mean-to-keep-82b9a2b6ba11) | Not started | Starts when 1.3, 1.4 and 1.5 are designed |
| 1.8 | 🔄 2/10 | [Driver and server versions we can stand behind](https://linear.app/prisma-company/project/mongodb-ga-driver-and-server-versions-we-can-stand-behind-for-all-of-da9765fd0742) | Merged: [#31622](https://github.com/prisma/orm/pull/31622), [#31630](https://github.com/prisma/orm/pull/31630)<br>Halted: [#31641](https://github.com/prisma/orm/pull/31641), [#31655](https://github.com/prisma/orm/pull/31655) | Version 8 of the `mongodb` driver |
| 1.9 | 🔄 0/15 | [No setting is accepted and then ignored](https://linear.app/prisma-company/project/mongodb-ga-no-setting-is-accepted-and-then-ignored-d2c821e53e8e) | Approved: [#31683](https://github.com/prisma/orm/pull/31683)<br>In work: [#31695](https://github.com/prisma/orm/pull/31695) | A session of its own, when the open pull requests have merged |
| 1.10 | ✅ 5/5 | [ORM reads and writes that return or store the wrong data](https://linear.app/prisma-company/project/mongodb-ga-orm-reads-and-writes-that-return-or-store-the-wrong-data-921b9fab9c42) | Merged: [#31619](https://github.com/prisma/orm/pull/31619), [#31629](https://github.com/prisma/orm/pull/31629) |  |
| 1.11 | 🔄 1/13 | [The indexes a schema implies are the ones it gets](https://linear.app/prisma-company/project/mongodb-ga-the-indexes-a-schema-implies-are-the-ones-it-gets-772e1627f483) | Merged: [#31637](https://github.com/prisma/orm/pull/31637)<br>Waits for you: [#31648](https://github.com/prisma/orm/pull/31648)<br>Halted: [#31625](https://github.com/prisma/orm/pull/31625), [#31650](https://github.com/prisma/orm/pull/31650), [#31651](https://github.com/prisma/orm/pull/31651) | `@unique` on an optional field |

## Stream 2: Upgrade path from Prisma 6

Test: a real Prisma 6 application upgrades by following the guide.

| # | Progress | Project | Pull requests | Next |
| --- | --- | --- | --- | --- |
| 2.1 | 🔄 2/9 | [The Prisma 6 reader translates all that Prisma 8 can describe](https://linear.app/prisma-company/project/mongodb-ga-the-prisma-6-reader-translates-all-that-prisma-8-can-d1611246c654) | Merged: [#31623](https://github.com/prisma/orm/pull/31623), [#31629](https://github.com/prisma/orm/pull/31629)<br>Halted: [#31631](https://github.com/prisma/orm/pull/31631), [#31644](https://github.com/prisma/orm/pull/31644), [#31651](https://github.com/prisma/orm/pull/31651), [#31658](https://github.com/prisma/orm/pull/31658) | `onDelete` and `onUpdate`, [#31631](https://github.com/prisma/orm/pull/31631), after [#31640](https://github.com/prisma/orm/pull/31640) |
| 2.2 | ⏳ 0/3 | [`contract print` writes a Prisma 8 schema from a Prisma 6 one](https://linear.app/prisma-company/project/mongodb-ga-contract-print-writes-a-prisma-8-schema-from-a-prisma-6-one-f5fd285b9f88) | Not started | Starts when there is room on the build machine |
| 2.3 | ⏳ 0/1 | [A real Prisma 6 application upgrades by following the guide](https://linear.app/prisma-company/project/mongodb-ga-a-real-prisma-6-application-upgrades-by-following-the-guide-1a5af268f213) | Not started | Choose the application |

## Stream 3: Query features

Chosen for GA, although they only add something.

| # | Progress | Project | Pull requests | Next |
| --- | --- | --- | --- | --- |
| 3.1 | ❓ 0/2 | [Transactions](https://linear.app/prisma-company/project/mongodb-ga-transactions-19cad6d99cc6) | Halted: [#31627](https://github.com/prisma/orm/pull/31627), [#31643](https://github.com/prisma/orm/pull/31643) | You settle what Prisma says about nested transactions |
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
| 1 | [#31646](https://github.com/prisma/orm/pull/31646) | A second `db migrate` no longer repeats finished migrations. PostgreSQL and SQLite record each migration when it has finished, too | **Steward has not passed it.** Its six points say nothing against the fix: two sentences for the description, one point that [#31648](https://github.com/prisma/orm/pull/31648) settles, and three about the wording of errors. [#31686](https://github.com/prisma/orm/pull/31686) corrects one of these, and one has a ticket, because it is as on main today. **Urgent:** in 8.0.1 the repeat can delete a collection's documents. A database that 8.0.1 has already stopped stays in danger until somebody corrects it by hand; the upgrade instructions say how. New: when a finished migration written by hand has copied a collection and a later one drops it, documents written after a stop are lost, because the copy isn't repeated any more | ✅ Ready |  |
| 2 | [#31648](https://github.com/prisma/orm/pull/31648) | `db migrate` waits for an unfinished index build before it signs | **Steward has not passed it.** Its five points say nothing against the fix: two sentences for the description, which are in, and three that [#31686](https://github.com/prisma/orm/pull/31686) settles. A database user with a custom role needs one more right, `collStats`, or Prisma's commands stop. `db migrate` can wait for hours for an index on a very large collection, without showing progress. Ships together with [#31646](https://github.com/prisma/orm/pull/31646) and [#31686](https://github.com/prisma/orm/pull/31686) | ✅ Ready | Merges after [#31646](https://github.com/prisma/orm/pull/31646) |
| 3 | [#31686](https://github.com/prisma/orm/pull/31686) | `db migrate` stops before it drops a collection that 8.0.1 already renamed into place | Steward had one point left, a message that was too long, and it is corrected. The stop can also hit a healthy run, which the user then has to help along by hand. Some databases still lose the documents, mainly those without validators. Four small corrections to its steps and texts are being pushed now; the check that decides whether a run stops stays as it is. Ships together with [#31646](https://github.com/prisma/orm/pull/31646) and [#31648](https://github.com/prisma/orm/pull/31648) | ✅ Ready | Merges after [#31648](https://github.com/prisma/orm/pull/31648) |

### Other things

| What | When |
| --- | --- |
| **May [#31769](https://github.com/prisma/orm/pull/31769) make a small change in the framework folder?** About 110 to 130 lines in two files of the CLI, half of them to split a function: when another replica was faster, `db migrate` looks at the database once more, and says "Already up to date" if nothing is left to do. Without that, the later replica stops with an error. I recommend yes | Now: the fix for the loss of rows on PostgreSQL needs it |
| **May the halted pull requests go on?** Eight could: [#31620](https://github.com/prisma/orm/pull/31620), [#31625](https://github.com/prisma/orm/pull/31625), [#31633](https://github.com/prisma/orm/pull/31633), [#31641](https://github.com/prisma/orm/pull/31641), [#31651](https://github.com/prisma/orm/pull/31651), [#31655](https://github.com/prisma/orm/pull/31655), [#31657](https://github.com/prisma/orm/pull/31657) and [#31658](https://github.com/prisma/orm/pull/31658). The other seven wait for a pull request before them, or for your answer below. I recommend yes for all. They would go through review a few at a time, after the fix for the loss of documents. No new pull request starts | Now: nothing else moves these |
| **Nested transactions on MongoDB.** [#31627](https://github.com/prisma/orm/pull/31627) said that there are none, and you rejected that. The session vader-75 discusses it with you in its own chat (workspace `mongo-transactions`) | Soon: [#31627](https://github.com/prisma/orm/pull/31627) and [#31643](https://github.com/prisma/orm/pull/31643) wait |
| **A CodeRabbit seat for `wmadden-electric`.** Without one, all our pull requests share 25 messages an hour. An admin of the CodeRabbit organization can assign it | Soon: it holds up each review |
| **May a warning of `migration plan` and `db update` carry its next commands as data?** An error does already; a warning has them only in its text, so an agent has to parse them. It needs one optional field in the framework. I recommend yes | Before [#31626](https://github.com/prisma/orm/pull/31626) goes to Steward |
| **May the `prisma-8` skill keep allowing a "repair" of a migration that a database has applied?** That is for a deploy that fails because somebody changed the database by hand. I recommend yes, with a sentence on when it applies | Not urgent |

## Pull requests: approved, on the way

| Pull request | What changes | State |
| --- | --- | --- |
| [#31683](https://github.com/prisma/orm/pull/31683) | `db update` no longer drops the collections of extensions | Approved. Merges after [#31646](https://github.com/prisma/orm/pull/31646), [#31648](https://github.com/prisma/orm/pull/31648) and [#31686](https://github.com/prisma/orm/pull/31686) |

## Pull requests: in work, nothing to do

| Pull request | What changes | State |
| --- | --- | --- |
| [#31769](https://github.com/prisma/orm/pull/31769) | A second `db migrate` no longer repeats finished migrations on MySQL and MariaDB. On PostgreSQL and SQLite, too, several replicas that start at once on a new database no longer repeat them | Its first review went well. Now takes in the part for PostgreSQL and SQLite, then a second review, CI, CodeRabbit, Steward and you. Merges after [#31646](https://github.com/prisma/orm/pull/31646) |
| [#31696](https://github.com/prisma/orm/pull/31696) | A MongoDB migration that stopped in the middle can be finished by running `db migrate` again, without losing documents | Has taken in #31707. Goes on after the fix for the loss of documents |
| [#31640](https://github.com/prisma/orm/pull/31640) | A Prisma 7 schema with `relationMode = "prisma"` can be read, on PostgreSQL. Our #31631 waits for it | Not ours: the session fionn-56 has it and asks you itself |
| [#31626](https://github.com/prisma/orm/pull/31626) | Works out which fields each collection's documents hold. Preparation for the contract format | Corrected, and its reviewers are satisfied. Waits for CodeRabbit, and for [#31646](https://github.com/prisma/orm/pull/31646) to merge. Then Steward |
| [#31695](https://github.com/prisma/orm/pull/31695) | `db init` leaves alone what no contract declares, and `db update` no longer says that a removed extension's collections stay | Takes in [#31702](https://github.com/prisma/orm/pull/31702). Merges after [#31683](https://github.com/prisma/orm/pull/31683) |
| [#31702](https://github.com/prisma/orm/pull/31702) | `db update` says when it switches off a collection's change stream images, and how to keep them | Goes into [#31695](https://github.com/prisma/orm/pull/31695) |
| [#31700](https://github.com/prisma/orm/pull/31700) | When `db init` refuses, its advice says what else `db update` would drop, and names the dry run first | Steward found ten points. Seven come from a commit that it shares with [#31686](https://github.com/prisma/orm/pull/31686) and go away when that one has merged; its author corrects the rest. Then Steward once more |
| [#31698](https://github.com/prisma/orm/pull/31698) | An older release never drops a collection that a later one adds for Prisma's own records on MongoDB | Steward found nothing to correct in the change itself: two sentences for the description, and points that [#31648](https://github.com/prisma/orm/pull/31648) and [#31686](https://github.com/prisma/orm/pull/31686) settle. Steward once more when those and [#31683](https://github.com/prisma/orm/pull/31683) have merged |

## Pull requests: halted

Nothing happens on these until you lift the halt. Then each goes through CodeRabbit and Steward before it comes to you.

| Pull request | What changes | When it can go on |
| --- | --- | --- |
| [#31633](https://github.com/prisma/orm/pull/31633) | The agreed client names: `db.orm.User`, `db.mql`, `db.query(plan)` | Has to take in [#31621](https://github.com/prisma/orm/pull/31621), which has merged |
| [#31647](https://github.com/prisma/orm/pull/31647) | The new contract format: Prisma notices when a stored field changes | After [#31626](https://github.com/prisma/orm/pull/31626) and [#31683](https://github.com/prisma/orm/pull/31683) |
| [#31655](https://github.com/prisma/orm/pull/31655) | MongoDB 7.0 is the oldest server we support | Finished. Needs `main` again, then CodeRabbit and Steward |
| [#31641](https://github.com/prisma/orm/pull/31641) | Safer advice when a migration's copy loses its connection | Finished. Needs `main` again, then CodeRabbit and Steward |
| [#31627](https://github.com/prisma/orm/pull/31627) | Transactions in the MongoDB runtime | Needs your answer about nested transactions |
| [#31657](https://github.com/prisma/orm/pull/31657) | Data changes in migrations can use the typed query builder | Finished. Needs `main` again, then CodeRabbit and Steward |
| [#31650](https://github.com/prisma/orm/pull/31650) | An index filter can hold dates and ids | Straight after [#31647](https://github.com/prisma/orm/pull/31647) |
| [#31660](https://github.com/prisma/orm/pull/31660) | Rules added by hand to a validator are reported, and `db migrate` stops before it removes one | After [#31646](https://github.com/prisma/orm/pull/31646) |
| [#31620](https://github.com/prisma/orm/pull/31620) | A read fails when a stored value doesn't match its type | Finished; [#31624](https://github.com/prisma/orm/pull/31624), which it waited for, has merged |
| [#31625](https://github.com/prisma/orm/pull/31625) | Each relation gets an index | Finished except for one line of a test, which needs your permission |
| [#31643](https://github.com/prisma/orm/pull/31643) | `db.transaction()` with the ORM | After [#31627](https://github.com/prisma/orm/pull/31627) and [#31633](https://github.com/prisma/orm/pull/31633) |
| [#31631](https://github.com/prisma/orm/pull/31631) | The Prisma 6 reader accepts `onDelete` and `onUpdate`, with a warning | After [#31640](https://github.com/prisma/orm/pull/31640) |
| [#31644](https://github.com/prisma/orm/pull/31644) | Many-to-many relations over a list of ids | After [#31631](https://github.com/prisma/orm/pull/31631) |
| [#31651](https://github.com/prisma/orm/pull/31651) | Indexes on fields inside embedded documents | Ready to go on when you lift the halt. Conflicts with main |
| [#31658](https://github.com/prisma/orm/pull/31658) | Generated ids, such as `uuid()` and `cuid()` | Ready to go on when you lift the halt. Conflicts with main |

## Pull requests: merged

| Pull request | What changes | Merged |
| --- | --- | --- |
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
