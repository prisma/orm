---
type: Plan
title: "Rollout checklist"
description: "The release checklist: everything that has to happen to make MongoDB GA, with an owner, a check and the state of each item, and the GitHub issues to close that day."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T10:19:23Z" }
---

# Rollout of MongoDB GA: the checklist

Everything that has to happen to publish the MongoDB packages as GA. It is one list so that nothing scattered across the projects is missed.

**How it is kept.**

- **Adding an item.** A project that creates work which must happen at or before the release adds it here when it creates the work, with an owner and a check. Sessions tell the coordinator, who writes it in.
- **Updating it.** The coordinator updates an item when its pull request merges or its owner changes, and goes through the whole list at least once a week. ✅ after the number means that the check passed, and the row then says when and with which pull request. Merged is not enough when the check is something else.
- **Numbers never change.** Other files refer to them. A new item takes the next free number, wherever it stands.
- A number in the Owner column, such as 1.5, is a project in [plan.md](plan.md). Whether a project is finished is in Linear. This list holds only what the release needs.

First version 2026-12-24, from the PostgreSQL checklist (`planning/rollout-8.0.md` on `planning/prisma-8-ga`) and [research/inventory/ga-bar.md](research/inventory/ga-bar.md), section 4. Nothing is done yet.

## 1. Before the release

| # | Item | Owner | Check |
| --- | --- | --- | --- |
| 1 | Every change to a hash or a stored file is in a release before GA. 1.1 and 1.2 ship in the same one | The coordinator, with 1.1, 1.2, 1.4, 1.5, 1.6 and 1.9 | An application on `8.0.1-ea.0` upgrades to the last version before GA by following the upgrade instructions in order, on a real database |
| 2 | Save samples of every stored file and database record again, including a project read from a Prisma 6 schema and one with an extension. Today's samples have neither. prisma/orm#31647 adds a small MongoDB project with a Prisma 6 schema. It also adds one with embedded models. The MongoDB sample with an extension is still missing, and gets a pull request of its own once the open ones have merged | 1.1, 1.2 | The samples are in the repository, written by the release commit's code, and CI runs their test |
| 3 | The test of published paths covers the MongoDB packages. `shells.test.ts` names its four packages by hand | 1.7 | A new export fails the test |
| 4 | Every closed set of values that may need to grow is open, such as pipeline stages and migration commands | 1.7 | Reviewed in `packages/9-public/value-sets.json` |
| 5 | Every name that was replaced on the way is removed | Each project | No deprecated name in the generated API lists |
| 6 | CI runs the oldest supported server and driver, and the newest | 1.8 | The jobs are required |
| 7 | The type-checking measurements include MongoDB | 5.1 | Cases in `test/type-perf` |
| 8 | One runtime benchmark against the plain driver | 5.1 | Published numbers |
| 9 | A real Prisma 6 application has been upgraded by the published guide, on the last version published before GA | 2.3 | No workaround needed |
| 10 | An agent builds a MongoDB application from the docs | 4.1 | The nightly eval passes |
| 18 | The finished Prisma 6 reader has run over the 180 public schemas of the scan, and each schema it still refuses has been looked at. The first point of the bar is met by any refusal, so this shows whether it means anything. 128 were refused on 2026-12-24 | 2.1 | The number and the reasons are in `decisions.md` |
| 11 | The supported databases page claims only what was tested. Today it says any `mongodb://` address works | 5.1, 4.1 | Page and trials agree |
| 19 | A Prisma schema can state a control policy for a MongoDB collection. Without it, a team whose collection another program writes to has no way out of the closed validator except a TypeScript contract | 2.2 | A `tolerated` collection in a Prisma schema gets no validator |
| 20 | A relation gets an index, `@unique` on an optional field allows any number of documents without a value, and a relation between a `String` and an `ObjectId` is refused in a Prisma 8 schema. All three break users if they come after GA, and close GitHub issues in part 4 | 1.11 (TML-4459, TML-4460), 2.1 (TML-4458) | Released, with upgrade instructions |
| 21 | Every read by id, by `in`, by a unique field and through `include` uses an index, shown with `explain` on 7.0, 8.x and 9.0. The versions between behave differently: a partial index serves an include on 7.0 and 9.0 and not on 8.x (run). This is what the speed issues in part 4 wait for | 5.1 (TML-4465) | The tests are in CI |
| 25 | No release contains the additions of 1.6 to a query plan's `resultShape` without the pull request of 1.2 that stops storing `resultShape` in `ops.json` (TML-4140). Otherwise running an unchanged `migration.ts` again gives a new hash. This holds for every release from now on, not only for GA | 1.2 lands it; whoever cuts a release checks the order | The pull request for TML-4140 is merged before the first one of 1.6 |
| 26 | The guide for moving from Prisma 6 (prisma/web) says what the reader accepts and still refuses, the differences in reading, the script that finds documents a read would refuse, and the advice to write defaults early. It also has the section on UUIDs from the upgrade instructions of prisma/orm#31629, which tells a Prisma 6 team to leave such a field out with `select`. Its first lines name the oldest MongoDB server, 7.0, and say that Cosmos DB and DocumentDB aren't claimed. It names the version to install, so it can't merge before that version is published | 2.1 (TML-4388) keeps a draft pull request, with text from 1.1 and 1.6 | The live guide names that version, and its table of refused features matches the error reference |
| 27 | Refusing servers older than 7.0, the driver range, and the types that no longer come from the driver are released. Each would break users after GA | 1.8 | Slices 2, 3 and 4 of its plan are merged and released |
| 28 | The Supported versions page on prisma.io says MongoDB 7.0 or later, that 7.0 ends on 31 August 2027, that drivers 7.6 and later or 8 are accepted, and that older servers are refused. The MongoDB pages carry the notes from the 7.0 audit, and the `mongodb` line for an application that shares a connection with Mongoose | 1.8 opens the pull request in prisma/web | The live pages say so once the release is out |
| 29 | The release notes say that drivers 7.0 to 7.5 are no longer accepted, and that signing and migrating refuse a server older than 7.0 | Whoever writes the notes, from the upgrade instructions of 1.8 | The published notes have both |
| 30 | An error about a result that couldn't be read says `in-transaction`, not `applied`, for a write inside `db.transaction` | Whichever of 1.6 and 3.1 merges second | A test in that pull request |
| 31 | Dates and ids in index filters (prisma/orm#31650), and the filter of an optional `@unique`, ship in the same release as the new contract format (prisma/orm#31647), with the value converter of 1.2. An older release would misread an `ObjectId` or a date in it | 1.11, after 1.1 and 1.2; the coordinator lines them up | All three are in one release |
| 32 | The pipeline builder encodes values by field. Until then a typed data transform with an id as text matches nothing and reports success | 1.3 | A transform with a text id changes the documents it names |
| 33 | One guide gives the whole move from Prisma 6 in order. Every design says "the guide says so", and the steps depend on each other | 2.1 keeps the list, `projects/mongo-prisma6-reader/upgrade-order.md` on its branch; 2.3 follows it | The trial upgrade used only that list |
| 34 | One upgrade text for the release that changes the contract format lists every operation a user will see: validators, relation indexes, replaced unique indexes | 1.1 and 1.11 together | An upgrade from `8.0.1-ea.0` shows only what the text says |
| 35 | The published pages set up a replica set of one member, not a standalone server, where a user's first transaction fails | 4.1 | Someone followed the page and ran a transaction |
| 36 | The `Uuid` type and the plan that checks a change between `Bytes` and `Uuid` are in the same release. Without the second, such a change plans nothing and reads then fail | 1.10 and slice A5 of 1.1 | Both pull requests are in one release |
| 37 | No package of ours depends on `bson`; its classes come from the driver the application installed. The converter of 1.2 merges with a `bson` dependency, and 1.8 replaces it afterwards, as well as the import in `op-factory-call.ts` that prisma/orm#31650 adds. A release with only the first breaks migrations for applications on driver 8 | 1.8, after 1.2 | Both are released, and a migration with an `ObjectId` runs on drivers 7 and 8 |
| 38 | When the second of two migrations stops part-way, running `db migrate` again finishes both. On 8.0.1 it stops at the first one for ever | 1.2 (TML-4477) | A test that stops the second migration and runs again to the end |
| 39 | The `Uuid` type is in the release that says MongoDB is GA. Until then, UUIDs that another program stored in a `Bytes` field or id read as plain bytes, and no filter finds them, with no error, in every kind of schema. The type merged with prisma/orm#31629 on 2026-12-30 | 2.1 (prisma/orm#31629, merged) | A test reads a document with a UUID in a `Bytes` id and gets an error that says what to do |
| 40 | The advice after an interrupted copy never says that the copy has ended while it still runs. On MongoDB 8.0 our query mostly lists nothing during a `$merge`, so somebody could empty the source too early | 1.8 (TML-4481) | Run on 7.0, 8.0, 8.2 and 9.0 |
| 41 | An `upsert` whose `create` contradicts its filter is refused, as on SQL. Refusing it after GA would break users | 1.4 (TML-4475) | Released |
| 42 | The release's upgrade text begins with the changes that still compile and store or return something else, such as `upsert` storing `create` | Whoever writes the notes | The published text |
| 43 | Running `db migrate` again never signs a database whose index is still being built. If a unique build then fails, the database stays signed for an index it doesn't have | 1.11 (TML-4483), before TML-4477 and TML-4460 | Run on 7.0, 8.x and 9.0 |
| 44 | The upgrade guide says, among the steps before an upgrade, how to find documents that hold `null` where an `upsert` would increment or push | 1.4, in the upgrade instructions of prisma/orm#31621 | The published text |
| 45 | `db update` never drops, or offers to drop, a collection that an extension's contract declares. In the same release as prisma/orm#31647, whose upgrade sends people to that command; then the warnings in the upgrade instructions come out | prisma/orm#31683 (TML-4511) | A test with an extension that has a collection |
| 46 | The new contract format records a field marked `@ignore` in a Prisma 6 schema, so no plan removes its values | 1.1, part of prisma/orm#31647 | A test in that pull request |
| 47 | `db update` and `db migrate` say so before they replace a unique index under the same name, because equal values make the new one fail after the old one is gone | 1.11, with the filter for optional fields | A test with two equal values |
| 48 | A copy written by hand with the typed aggregate command gets the same advice when its connection drops | 1.8 (TML-4536) | A test on a real server |
| 49 | The release notes say that `db migrate`, `db update`, `db init` and the other database commands always read from the primary on MongoDB, whatever the connection string says | Whoever writes the notes, from prisma/orm#31641 | The published notes |
| 50 | The assembled upgrade guide checks the version of the MongoDB server in its "Order of the steps", before the install. An agent that follows it reads the other instructions only after it has upgraded | Whoever assembles the guide, from prisma/orm#31655 | The published guide |
| 51 | Whether the query builder offers a variant's fields on a polymorphic collection is settled. It can't be added after GA (ADR 361) | 1.5 | A decision record |
| 52 | `contract emit` refuses an index filter whose value has another type than its field, and it is settled what happens to an unknown field name. Such an index holds nothing, and the refusal can't be added after GA | 1.11 (TML-4560) | A test for each |
| 53 | A client query refuses `eq` and `ne` with a regular expression, as a migration does since prisma/orm#31657. It finds nothing today, and the refusal can't be added after GA | 1.3 (TML-4558) | A test |
| 54 | When a migration replaces two indexes and the second can't be built, running `prisma db migrate` again goes on. Today it can stop with `MIGRATION.PRECHECK_FAILED` and blame drift, because the first index is already replaced | 1.2 (TML-4578), by the record of finished operations: see 62 | A test on a real server, also with a migration already on disk |
| 55 | Running migrations again after a stop never drops a collection that a later migration has renamed into place, with all its documents. 8.0.1 does (run on 8.0.40), with migrations that `migration plan` advises | prisma/orm#31646 (TML-4477). It merges straight after prisma/orm#31624 | A test in that pull request |
| 56 | The same inside one migration written by hand: a collection dropped and created anew is dropped again, and a swap by three renames is undone. Both report success. A refusal can't be added after GA | 1.2 (TML-4579, TML-4580), by the record of finished operations: see 62 | A test for each |
| 57 | prisma/orm#31648 (`db migrate` waits for an unfinished index build) ships in the same release as prisma/orm#31646. Without it, a migration whose index build fails after a killed run is recorded as finished, and only `db verify` shows the missing index | 1.11 (TML-4483) | Both are released |
| 58 | A database that 8.0.1 stopped between two migrations is safe after the upgrade. The first `db migrate` can still drop a collection that is already renamed into place | 1.2: a warning in the upgrade guide with prisma/orm#31646, and a stop in the runner, prisma/orm#31686 (TML-4581). It ships in the same release as prisma/orm#31646: in production the old application keeps writing to the old name after the stop, so MongoDB makes that collection anew, and only the stop or the upgrade instructions protect the documents | The published guide, and a test if the stop is built |
| 59 | Everybody whose MongoDB database 8.0.1 migrated is told to run `prisma db verify` once after the upgrade. 8.0.1 can have signed a database for a unique index whose build failed afterwards, and `db migrate` doesn't find that when nothing is pending | 1.11: the upgrade instructions of prisma/orm#31648 | The published guide |
| 60 | `db init` leaves alone the collections and indexes that no contract declares, as on PostgreSQL. Today it refuses, and its next action is `db update`, which offers to drop them | prisma/orm#31695 (TML-4582) | A test on a real server |
| 61 | After an extension is removed, `db update` no longer says that its collections stay while it drops them. The sentence changes and the drop stays, for every database | prisma/orm#31695 (TML-4587). A text in `packages/1-framework`, no concept | A test of the output |
| 62 | A migration that copies a collection with `$out`, drops the original and renames the copy can be run again after a stop without losing documents. Today the second run empties the copy and reports success (run on a real server, 8.0.1-ea.0 too) | 1.2 (TML-4591). The runner records the finished operations of the running migration in the signature document. That ends 54 and 56 too. The first migration of a database without a signature needs its own answer | A test for each |
| 63 | Collection names that begin with `prisma_` are reserved: no command plans to drop one it doesn't know, and a contract that declares one is refused. Otherwise a collection that a later 8.x adds is dropped by `db update` of an older release. The refusal can't be added after GA | 1.2, prisma/orm#31698 (TML-4592) | A test with an unknown `prisma_` collection |
| 64 | When `db init` refuses, its advice to use `db update` names what else that drops, such as undeclared indexes, and points to `--dry-run` first | 1.2, prisma/orm#31700 (TML-4595, first part) | The text, on every database |
| 65 | The upgrade guide says that `db verify` fails after the upgrade until `db migrate`, `db update` or `db sign` has run once, because Prisma's own collections change. It matters to pipelines that run `db verify` before the deploy | 1.2, with prisma/orm#31696 | The published guide |
| 66 | `db update` names the change and warns when it switches off a collection's change stream images that the contract doesn't declare. It doesn't ask, because the recorded design classes the change as `widening` (page "Migration System", ADR 195): it removes no document. Today the plan says only "Update mutable options" | 1.2, prisma/orm#31702 (TML-4596) | A test on a real server, with `--dry-run` |
| 67 | `db sign` and `db verify` say why a contract with a collection `prisma_…` fails, and the Prisma 6 guide says to rename it. Today they say that the collection is missing, though it is there. A team from Prisma 6 meets this first | 1.2, prisma/orm#31703 (TML-4599); 2.1 for the guide | A test of both commands, and the published guide |
| 68 | A Prisma schema can declare a collection's options, such as `changeStreamPreAndPostImages`. Without it, `db update` switches change stream images off and such a project can't keep them. The warning of prisma/orm#31702 and its entry in the error reference then no longer say "only a TypeScript contract" | 2.2 | `db update` leaves the images on for a Prisma schema that declares them |
| 69 | `db update` and `db init` refuse while a migration is unfinished. Otherwise they can drop the only good copy of the documents and report success. A stopped `db update` doesn't block the next one, also when it stopped in an extension's migration | 1.2, prisma/orm#31696 and prisma/orm#31699, which merge together | A test on a real server of both cases |
| 70 | After a stopped migration, a hand-written pipeline update that fills a nested field such as `a.b` doesn't replace a value of another shape that the application wrote after the copy. The same for an update through the elements of a list. Both happened on MongoDB 8.3.18. The loss is new with prisma/orm#31696, so the two ship in the same release | 1.2, prisma/orm#31707 (TML-4606), after prisma/orm#31696 | A test on a real server |
| 71 | It is decided whether a MongoDB contract may store a field under any name that begins with `prisma_`. prisma/orm#31621 refuses only `prisma_upsert_inserting`, and refusing more after GA would break contracts. The index of decision records then also calls ADR 338 "Accepted", as the record itself does | 1.4 | A decision is recorded, and the contract check follows it |
| 72 | It is decided which error an application catches when a write on MongoDB breaks a unique index. Today it is the driver's `MongoServerError`; on PostgreSQL it is our `SqlQueryError`. Applications have to catch it, because `upsert` never retries, so it can't change after GA | 1.4, TML-4635 | A decision is recorded, and the client, the skill and the error reference follow it |
| 73 | A MongoDB schema that declares its own `Uuid` or `ObjectId` can also reach Prisma's type of that name, by a qualified spelling, as ADR 342 asks. The name of the qualifier stays for good | 2.2, TML-4654 | A test uses both in one schema |
| 74 | `migration plan` asks when a field changes between two types that MongoDB stores alike, such as `Bytes` and `Uuid`, or `DateTime` and `Date`. Today it says "No changes detected", and a value that doesn't fit makes the read fail. **In the same release as prisma/orm#31629, if possible,** which merged on 2026-12-30 and brings `Uuid` and tells people to make that change. It needs prisma/orm#31624, #31626 and #31647 first | 1.1, TML-4396 (slice A5) | A test for both pairs, with the change alone and beside another one, for a field of a model and of an embedded model. Check that prisma/orm#31647 changes the storage hash for the latter, too |
| 75 | When several replicas run `db migrate` at once on MongoDB, the later one ends with success if the database is already where its plan ends. Today it is refused with `MIGRATION.SIGNATURE_ORIGIN_MISMATCH`; nothing is lost. prisma/orm#31769 does this for every database, if Will allows the change in the CLI | 1.2 (TML-4089) | A test with two real processes at the same moment |
| 76 | When a migration has stopped on MongoDB, MySQL or MariaDB, the advice of `db migrate` to delete it and plan it again first says to look at what it has already changed. Otherwise the new plan can drop a collection or table that the stopped migration had renamed into place. The text is in the framework folder, so Will has to allow the change | 1.2 (TML-4678) | A test of the advice on MongoDB and on MySQL, after a stop that left operations in the database |

## 1a. Pull requests that have to ship in the same release

Nobody coordinates the releases of `prisma/orm`: whoever runs the `publish-npm-version` skill publishes what is on `main`, and nothing there reads this list. So the sessions keep each group together by how they merge it. **Nobody merges the first of a group before all of it is approved, green and free to merge, and no release pull request ("bump to …") is open. Then the group merges one straight after the other.** A branch that is stacked on the one before has to take in `main` first and wait for CI, so a gap of at least one CI run stays. Look for a release pull request again before each merge. If a release pull request is opened while a group is only partly merged, the session tells the coordinator, who asks its author to wait.

| Group, in merge order | What a release between them does | Who holds the merge |
| --- | --- | --- |
| prisma/orm#31646, prisma/orm#31648, prisma/orm#31686 | A database that 8.0.1 stopped can lose a collection, as with 8.0.1. A migration can be recorded as finished although its index was never built | 1.2 (ceres-98), with 1.11 (geronimo-11) |
| prisma/orm#31696, prisma/orm#31707 | A value that the application wrote after a stopped migration can be replaced without a message | 1.2 (ceres-98) |
| prisma/orm#31683 (may merge earlier, alone), prisma/orm#31647, prisma/orm#31650 (its branch contains the commits of prisma/orm#31647) | The upgrade sends people to `db update`, which drops the collections of extensions. Index filters with dates or ids are misread. The upgrade notes of prisma/orm#31650 send a user whose migration stopped to notes that come with prisma/orm#31646 and prisma/orm#31648 | 1.1 (kurtz-37), with the owners of the other two |

**The order:** the first group, then prisma/orm#31683, then the other two groups, in either order. The steps in prisma/orm#31683 for a database that stopped say that it goes on from where it is, which is true only with prisma/orm#31646. Without prisma/orm#31683, `db update` drops the collections of an extension right after it has finished its migration, so prisma/orm#31696 needs it. prisma/orm#31683 does no harm in a release without prisma/orm#31647; only the reverse does. Since 27 December the notes of prisma/orm#31647 and prisma/orm#31650 no longer warn that `db update` can drop the collections of an extension, so neither may be released without prisma/orm#31683. And prisma/orm#31650 may not be released without the first group. So prisma/orm#31647 doesn't merge ahead of the first group either, even when it is ready: prisma/orm#31650 has to follow it at once, and nobody holds back a release for us.

**prisma/orm#31633 and prisma/orm#31647 clash in the stored samples, and CI does not show it.** #31633 changes the names in `db.orm` and removes `roots` from `defineContract`; #31647 adds two sample projects that use the old ones. Whoever merges second changes both projects and runs `save-stored-samples.ts` for them. kurtz-37 (#31647) and ragnar-94 (#31633) know.

## 2. The release

| # | Item | Check |
| --- | --- | --- |
| 12 | Decide whether to publish as Release Candidate first. It means the same tests and only fixes go in, without the promise. PostgreSQL's soft launch played that part | Decided with Will |
| 13 | Raise the three packages in `packages/0-shared/publish-surface/src/levels.ts` together. A GA package may depend only on GA packages. It cannot be undone within Prisma 8 | The release plan accepts it |
| 14 | In the same pull request: the three READMEs, the table in `docs/oss/versioning.md`, the root README, `levels.test.ts`, the expected versions in `release-plan-packages.test.ts`, then `set-version.ts` and the lockfile. The procedure is "Changing a package's level" in `docs/oss/releasing.md` | CI passes |
| 15 | In prisma/web: the policy page and every page that names MongoDB's level | A search finds no "Early Access" beside MongoDB |
| 22 | Dry run of the publish: `scripts/print-release-plan.ts`, and the `Publish to npm` workflow by hand with `dry-run` on | The three packages show a GA version, and the ranges are those the release notes give |

## 3. After the release

| # | Item | Check |
| --- | --- | --- |
| 16 | Tell Early Access users to change `~` to `^` for every Prisma line in `package.json`, by hand. pnpm wrote exact versions for these packages, which never move | In the upgrade notes |
| 17 | Announce it | Agreed with Will |
| 23 | Close TML-4464, then the GitHub issues in part 4, through Asks | Each is closed, and its reporters are told which release has the fix |
| 24 | Go through the other issues in [research/older-github-issues.md](research/older-github-issues.md) whose verdict is "Planned" or "Already better" (90 on 2026-12-24). Most were judged by reading, so try each on the release before closing it | Each is closed with what to use in Prisma 8, or stays open with a reason |

## 4. GitHub issues to close at GA

Most of these report three problems that Prisma 8 still had on 2026-12-24. Asks (https://asks.prisma.cool) tracks who reported them. An issue is closed when MongoDB is GA, not when the fix merges, because until then we ask nobody to rely on it. Every ask therefore also waits for TML-4464, which is closed only when the GA version is on `latest`. After that, a person approves the announcement in Asks, and satisfying the ask closes its issues. All were open on 2026-12-24.

| Problem | Tickets | Ask | Issues |
| --- | --- | --- | --- |
| Queries are slow. Prisma 6 caused it with `$expr`, which Prisma 8 doesn't send (read in the code). In Prisma 8 a relation has no index, so an include reads the whole collection | TML-4459, TML-4465 | [Slower than Mongoose](https://asks.prisma.cool/asks/01a144ff-527e-73b0-b8e7-883669cdc9de) | #16916, #14871 |
| | TML-4465 | [`$expr` bypasses indexes](https://asks.prisma.cool/asks/01a144e2-2253-7668-84aa-85a28ade3067) | #22878, #29000 |
| `@unique` on an optional field allows only one document without a value | TML-4460 | [Sparse unique indexes](https://asks.prisma.cool/asks/01a144d3-79a6-77e9-9a8a-11dcc4ddc6d1), and [its documentation](https://asks.prisma.cool/asks/01a144d3-79a7-7737-9a56-9865822a1712) | #3419, #13444, #17689, #20217 |
| A relation between text and an `ObjectId` finds nothing, with no error | TML-4458, TML-3384 | [Relations are empty](https://asks.prisma.cool/asks/01a14512-8fb6-73cd-8199-1a50d150bbb9) | #15702, #18489, #12608 |
| A filter on an `ObjectId` field that isn't the id finds nothing. Not reproduced | None yet | [Filter returns null](https://asks.prisma.cool/asks/01a145b6-1879-74af-873d-cca15cd85a4b) | #19172 |

A relation between text and an `ObjectId` works in both directions in Prisma 6.19.3 (run by 2.1), so some of the third group may be fixed in Prisma 6 already. The defect in Prisma 8 is real either way.

Before closing, check these on the release, because the ticket alone may not settle them:

- **#12608** has a correct schema and ids stored as text. Refusing the schema doesn't help there. The read has to fail and name the document (1.6).
- **#18489** has two shapes in its comments: a missing `@db.ObjectId`, and a relation over a list of ids that is right in the schema.
- **#19172** reports a filter on an `ObjectId` field that finds nothing. In its schema both sides of the relation are right, so its cause may be another one. Try it on Prisma 8 before GA.
- **#14928** is not in the table. It filters on related documents, which comes after GA. Its schema also lacks `@db.ObjectId`.
