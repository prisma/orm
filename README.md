# MongoDB GA: what needs you

**20 pull requests to approve, and 4 other things.** Updated 2026-12-28 09:25 UTC.

## Pull requests to approve

Best from the top: those hold up the most other work. You can approve one before the one it merges after.

|  | Pull request | What changes | What to weigh | State | Order |
| --- | --- | --- | --- | --- | --- |
| 1 | [#31624](https://github.com/prisma/orm/pull/31624) | Migrations keep dates, ids and other special values | **Urgent:** [#31646](https://github.com/prisma/orm/pull/31646), the next one, waits for it. How they are stored is final at GA. A database below GA may change its part of a file format without a new version number. One exception to a recorded decision (ADR 331): when 8.0.1 lost a value in a MongoDB migration, or Prisma can't evaluate its hand-written check, we advise to correct that migration, although it gets a new hash and some databases have applied it | ✅ Ready |  |
| 2 | [#31646](https://github.com/prisma/orm/pull/31646) | A second `db migrate` no longer repeats finished migrations | **Urgent:** in 8.0.1 the repeat can delete a collection's documents. A database that 8.0.1 has already stopped stays in danger until somebody corrects it by hand; the upgrade instructions say how. New: when a finished migration written by hand has copied a collection and a later one drops it, documents written after a stop are lost, because the copy isn't repeated any more | ✅ Ready | Merges after [#31624](https://github.com/prisma/orm/pull/31624) |
| 3 | [#31648](https://github.com/prisma/orm/pull/31648) | `db migrate` waits for an unfinished index build before it signs | Has to ship in the same release as [#31646](https://github.com/prisma/orm/pull/31646). A database user with a custom role needs one more right, or the commands that read the schema stop. A database that 8.0.1 already signed without an index has to be checked once by hand. Changes recorded rules (ADR 188, ADR 038 and ADR 317). The bot Steward would reject it, because the MongoDB target writes a `migration plan` command itself, which the documents leave to the CLI. I would approve it anyway: nobody loses data by it, the repair needs a change to the framework, and TML-4626 has it | ✅ Ready | Merges after [#31646](https://github.com/prisma/orm/pull/31646) |
| 4 | [#31686](https://github.com/prisma/orm/pull/31686) | `db migrate` stops before it drops a collection that 8.0.1 already renamed into place | Has to ship in the same release as [#31646](https://github.com/prisma/orm/pull/31646). It also stops some healthy projects: a team that rebuilds a collection in two deploys has to rename one collection by hand. Some databases in danger are still not caught, mostly in projects without validators. `db migrate --dry-run` does not show this stop, so a preview can pass and the deploy then stops before it changes anything. The bot Steward asks whether that is allowed; [#31660](https://github.com/prisma/orm/pull/31660) writes it into ADR 349, and I think it is right | ✅ Ready | Merges after [#31648](https://github.com/prisma/orm/pull/31648) |
| 5 | [#31696](https://github.com/prisma/orm/pull/31696) | A MongoDB migration that stopped in the middle can be finished by running `db migrate` again, without losing documents | `db verify` fails on every MongoDB database after the upgrade until one command has changed it. Nobody may run `db migrate` of 8.0.1 while a migration is unfinished. `db sign`, `db update` and `db init` refuse while a migration of the application is unfinished. After some stops somebody has to do a step by hand. Rare losses remain with copies written by hand. One of them is new here, and [#31707](https://github.com/prisma/orm/pull/31707) fixes it, so both have to ship in the same release. Merges after [#31686](https://github.com/prisma/orm/pull/31686) and [#31683](https://github.com/prisma/orm/pull/31683) | 🔧 Conflict, being fixed. You can still approve | Merges after [#31686](https://github.com/prisma/orm/pull/31686) |
| 6 | [#31707](https://github.com/prisma/orm/pull/31707) | After a stopped migration, a hand-written update of a nested field no longer replaces a value that the application wrote | Has to ship in the same release as [#31696](https://github.com/prisma/orm/pull/31696), which brings this loss. Such updates now also stop the second run where no value is in danger, and the user makes the change by hand. Migrations that Prisma plans aren't affected | ✅ Ready | Merges after [#31696](https://github.com/prisma/orm/pull/31696) |
| 7 | [#31621](https://github.com/prisma/orm/pull/31621) | `upsert` stores the `create` values when it inserts | Existing code still compiles but stores different data. One `upsert` can now send its command twice, an exception to our principle of no hidden extra round trips. Also stops `upsert` from overwriting some stored documents | ✅ Ready |  |
| 8 | [#31632](https://github.com/prisma/orm/pull/31632) | A UUID type for MongoDB | `Bytes` fields now refuse UUIDs. Some teams have to rewrite data with their programs stopped | ✅ Ready |  |
| 9 | [#31640](https://github.com/prisma/orm/pull/31640) | A Prisma 7 schema with `relationMode = "prisma"` can be read. PostgreSQL, from the session fionn-56 | Not MongoDB work, but two of our pull requests wait for it. Prisma 8 doesn't delete related rows as the Prisma 7 client does, and `contract emit` warns about that | ✅ Ready |  |
| 10 | [#31626](https://github.com/prisma/orm/pull/31626) | Works out which fields each collection's documents hold. Preparation for the contract format | One new public function | ✅ Ready |  |
| 11 | [#31695](https://github.com/prisma/orm/pull/31695) | `db init` leaves alone what no contract declares, and `db update` no longer says that a removed extension's collections stay | Corrects a recorded decision (ADR 212): `db update` keeps dropping what a removed extension created, and now says so, on every database. Merges after [#31683](https://github.com/prisma/orm/pull/31683) | ✅ Ready | Merges after [#31683](https://github.com/prisma/orm/pull/31683) |
| 12 | [#31702](https://github.com/prisma/orm/pull/31702) | `db update` says when it switches off a collection's change stream images, and how to keep them | It still doesn't ask. A project with a Prisma schema can't declare them yet; that is planned before GA. Merges after [#31695](https://github.com/prisma/orm/pull/31695) | ✅ Ready | Merges after [#31695](https://github.com/prisma/orm/pull/31695) |
| 13 | [#31647](https://github.com/prisma/orm/pull/31647) | The new contract format: Prisma notices when a stored field changes | The format is final at GA. Every MongoDB contract gets a new hash, and a team upgrades together. Has to ship in the same release as [#31683](https://github.com/prisma/orm/pull/31683) and merges after it. Adds rules to the design docs, most of them in the new ADR 360. The bot Steward would reject it until [#31624](https://github.com/prisma/orm/pull/31624) is in `main`, because only then may a format below GA change without a new version number | ✅ Ready | Merges after [#31626](https://github.com/prisma/orm/pull/31626) |
| 14 | [#31641](https://github.com/prisma/orm/pull/31641) | Safer advice when a migration's copy loses its connection | Prisma prints instructions and doesn't find or end the copy itself. On Atlas Free and Flex only the instructions protect the data. Changes ADR 188 and ADR 198 | ✅ Ready |  |
| 15 | [#31652](https://github.com/prisma/orm/pull/31652) | `db update` accepts a renamed model in a shared collection | It offers less help when a model there loses a field | ✅ Ready | Merges after [#31626](https://github.com/prisma/orm/pull/31626) |
| 16 | [#31657](https://github.com/prisma/orm/pull/31657) | Data changes in migrations can use the typed query builder | `dataTransform` returns a promise from now on, final at GA. One aggregation workaround in ordinary queries gives another result, without an error | ✅ Ready | Merges after [#31624](https://github.com/prisma/orm/pull/31624) |
| 17 | [#31650](https://github.com/prisma/orm/pull/31650) | An index filter can hold dates and ids | The stored form is final at GA. After the upgrade a unique index can be missing until repeated values are repaired. Merges straight after [#31647](https://github.com/prisma/orm/pull/31647), whose commits it contains, and has to ship with [#31646](https://github.com/prisma/orm/pull/31646) and [#31648](https://github.com/prisma/orm/pull/31648) | ✅ Ready | Merges after [#31624](https://github.com/prisma/orm/pull/31624) |
| 18 | [#31660](https://github.com/prisma/orm/pull/31660) | Rules added by hand to a validator are reported, and `db migrate` stops before it removes one | A deploy can stop where 8.0.1 deleted the rule. The new option `removeConditions` is stored with a migration and is final at GA. `db update` still removes the rule, and prints it. Changes ADR 349: `db migrate --dry-run` leaves out checks that need the server or the application's own collections, so a preview can pass and the deploy then stops before it changes anything | ✅ Ready | Merges after [#31646](https://github.com/prisma/orm/pull/31646) |
| 19 | [#31700](https://github.com/prisma/orm/pull/31700) | When `db init` refuses, its advice says what else `db update` would drop, and names the dry run first | Only texts, but on every database, and in the framework folder. `db update` still drops an index without asking. A script that runs the first next action of `db init` now gets a dry run and no update | ✅ Ready |  |
| 20 | [#31698](https://github.com/prisma/orm/pull/31698) | Collection names that begin with `prisma_` are reserved for Prisma on MongoDB, so that an older release never drops a collection a later one adds | A few projects have to rename a collection, and users of an extension with such a name wait for its author. In one case nobody is told that documents stayed in the old collection: the new application was deployed before `db update`, without a copy of the signed contract. Widens a recorded decision (ADR 339): within Prisma 8, Prisma may also add a collection of its own on MongoDB, as it may add tables on the other databases | ✅ Ready |  |

## Other things that need you

| What | When |
| --- | --- |
| **Decide who fixes a loss of data on MySQL (TML-4479).** 8.0.1-ea.0 can delete rows the way it does on MongoDB: a second `db migrate` after a stop drops a table or column again. Run on MySQL 8.4. It is outside the MongoDB work, and nobody works on MySQL. I suggest that I start a session for it that builds on [#31646](https://github.com/prisma/orm/pull/31646). Answer in the chat "ringo-64". | Soon: it is in the released version |
| **Settle whether MongoDB can ever have nested transactions.** [#31627](https://github.com/prisma/orm/pull/31627) said that there are none, and you objected. The session vader-75 discusses it with you in its own chat (workspace `mongo-transactions`). [#31627](https://github.com/prisma/orm/pull/31627) and [#31643](https://github.com/prisma/orm/pull/31643) wait for it. | Soon: two pull requests wait |
| **Allow a one-line test change.** The rule that protects the framework folder made the permission check refuse it. In the chat "Take over slice 1" (workspace `mongo-relation-index`), send: *You may add `index` to the expected list in `completion-provider.attributes.test.ts`, commit it and push it to [#31625](https://github.com/prisma/orm/pull/31625).* | **Now:** [#31625](https://github.com/prisma/orm/pull/31625) is finished and waits only for this |
| **A CodeRabbit seat for `wmadden-electric`.** Without one, all our pull requests share a small review allowance, and it runs out most days. | Not urgent |

## Approved, on the way

| Pull request | What changes | State |
| --- | --- | --- |
| [#31683](https://github.com/prisma/orm/pull/31683) | `db update` no longer drops the collections of extensions | Held until [#31646](https://github.com/prisma/orm/pull/31646), [#31648](https://github.com/prisma/orm/pull/31648) and [#31686](https://github.com/prisma/orm/pull/31686) have merged: its instructions are only true with them |
| [#31703](https://github.com/prisma/orm/pull/31703) | `db sign` and `db verify` say that a collection with a reserved name is there, and how to rename it | Merges after [#31698](https://github.com/prisma/orm/pull/31698) |

## Not ready yet: nothing to do

| Pull request | What changes | State |
| --- | --- | --- |
| [#31633](https://github.com/prisma/orm/pull/31633) | The agreed client names: `db.orm.User`, `db.mql`, `db.query(plan)` | Back in work. Please skip it for now |
| [#31655](https://github.com/prisma/orm/pull/31655) | MongoDB 7.0 is the oldest server we support | A small repair in the code. Please skip it for now |
| [#31627](https://github.com/prisma/orm/pull/31627) | Transactions in the MongoDB runtime | Waits for your answer about nested transactions, see above |
| [#31620](https://github.com/prisma/orm/pull/31620) | A read fails when a stored value doesn't match its type | Passed my check. Waits for [#31624](https://github.com/prisma/orm/pull/31624) to merge |
| [#31625](https://github.com/prisma/orm/pull/31625) | Each relation gets an index | Waits for your permission above |
| [#31643](https://github.com/prisma/orm/pull/31643) | `db.transaction()` with the ORM | Waits for your answer about nested transactions, see above, and for [#31621](https://github.com/prisma/orm/pull/31621), [#31627](https://github.com/prisma/orm/pull/31627) and [#31633](https://github.com/prisma/orm/pull/31633) |
| [#31629](https://github.com/prisma/orm/pull/31629) | The Prisma 6 reader accepts ids of any type | In work. Waits for [#31632](https://github.com/prisma/orm/pull/31632) |
| [#31631](https://github.com/prisma/orm/pull/31631) | The Prisma 6 reader accepts `onDelete` and `onUpdate`, with a warning | In work |
| [#31644](https://github.com/prisma/orm/pull/31644) | Many-to-many relations over a list of ids | In work |
| [#31651](https://github.com/prisma/orm/pull/31651) | Indexes on fields inside embedded documents | In work |
| [#31658](https://github.com/prisma/orm/pull/31658) | Generated ids, such as `uuid()` and `cuid()` | In work |

## Merged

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

This page follows GitHub every few minutes. The plan is in [planning/mongodb-ga](https://github.com/prisma/orm/blob/planning/mongodb-ga/planning/index.md), and the progress of each project in [Linear](https://linear.app/prisma-company/initiative/3a7fd42e-8f59-4ec3-81d8-e27d820aced8).
