---
type: Plan
title: "Plan: MongoDB GA"
description: "The goal, the bar, every project in five streams, how they depend on each other, and the order of work."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T10:14:11Z" }
---

# Plan: MongoDB GA

**Goal:** move `@prisma/orm-mongo`, `@prisma/orm-family-mongo` and `@prisma/orm-target-mongo` from Early Access to GA, together. PostgreSQL went GA with release `8.0.1` on 2026-12-22; MongoDB shipped in it as `8.0.1-ea.0`.

**Why it needs care:** after GA, no release of Prisma 8 may break a MongoDB user, and a package that is GA cannot go back below GA within Prisma 8. So GA is the last chance to change an API, a type, a stored file or a hash.

**Who it is for:** a new user building with AI, and an existing Prisma 6 user. Prisma 7 never supported MongoDB, so nobody upgrades from 7.

**How far it is,** by stream and project, is on the [status page](https://github.com/prisma/orm/blob/planning/mongodb-ga-status/README.md), which follows GitHub by itself.

The reasons behind each decision are in [decisions.md](decisions.md), and the evidence is in [research/](research/README.md).

## The bar

Agreed on 2026-12-24. It is the bar PostgreSQL went through, written down for MongoDB.

1. **Upgrade.** Prisma 6 schemas that use only what Prisma 8 can describe are read and signed without changing the running application, and we have upgraded a real one. Anything else is refused, and the upgrade guide says what to change.
2. **Correct data.** No known defect loses data or silently returns wrong data.
3. **Safe to promise.** Every change that would break users later is done, and the public API is reduced to what we mean to keep.
4. **New user.** An agent can build a MongoDB application from the docs, with no workarounds.
5. **Proven.** It is tested on the oldest server version we support, on Atlas and on a sharded cluster.

There is no date. Don't give a public one before the breaking changes are done.

## Must or Later

**Must** means one of three things: doing it after GA would break users, a point of the bar can't be met without it, or we chose it. Work that only adds something is **Later**, and can ship in any 8.x. All 18 projects below are Must.

Chosen although they only add something: transactions, typed filters with refinable includes, and `contract print`.

## How the projects depend on each other

```mermaid
flowchart LR
  fields[1.1 Contract fields] --> poly[1.5 Polymorphic models]
  fields --> reads[1.6 Reads that differ]
  fields --> ignored[1.9 Nothing ignored]
  fields --> print[2.2 contract print]
  fields -. same builder .- indexes[1.11 Implied indexes]
  fields -. storage format .- reader[2.1 Prisma 6 reader]
  api[1.4 Client API] --> builder[1.3 Pipeline builder]
  api --> poly
  api --> publish[1.7 Published names]
  api --> filters[3.2 Typed filters, includes]
  builder --> publish
  poly --> publish
  tx[3.1 Transactions] --> nested[Nested writes, if chosen]
  reader --> upgrade[2.3 Real upgrade]
  reads --> upgrade
  print --> upgrade
  upgrade --> proof[5.1 Proof]
  filters --> docs[4.1 Docs]
  docs --> proof
```

- **The contract format comes first.** Recording each collection's fields changes every MongoDB storage hash, and so every signature, migration and ref. Projects 1.1 and 1.2 ship together, so that users go through it once. The new client names (1.4) change `roots` in `contract.json`, which is in no hash, so they don't wait. An upgrade is an ordinary `contract emit`, `migration plan` and `db migrate`, so a later project that changes a hash doesn't have to be waited for ([rollout.md](rollout.md), item 1). Every merged pull request is complete, with its docs and upgrade instructions, because a release publishes every database and MongoDB can't hold one back.
- **The client API comes first on the query side.** What `db.query`, `db.runtime()` and the collection type mean decides how filters, includes and the pipeline builder look.
- **Reducing the published names comes last in stream 1,** when the other projects have settled what they need.
- **A first real upgrade starts early** and is repeated at the end. On PostgreSQL, real applications came late and so did the problems they found.

### Who changes what is stored

Only the coordinator sees this across projects. Check each new design against it.

| Stored thing | Changed by | How they fit |
| --- | --- | --- |
| `storage` in `contract.json`, and its hash | 1.1 `documents` and the validator's defaults; 1.11 indexes for relations and optional uniques; 1.9 settings that are refused or kept | 1.1 goes first. 1.1 and 1.11 change the same builder. An older release must refuse the new file, and format version 1 stays |
| The validator in `storage` | 1.1; 1.6 which lengths a vector may have; 1.10 the `Uuid` type | 1.1 owns what it says |
| `execution` in `contract.json` | 2.1 id generators, and literal defaults as a generator with the value in its params | 1.6 reads the literal, and 1.1's cutover migration writes it. 2.1 fixes the shape first |
| `roots` in `contract.json` | 1.4 | In no hash |
| Relations in `contract.json` | 1.6 an optional relation over a required key; 2.1 relations over lists of ids, and keys of different types refused | No new field |
| `ops.json` | 1.2 the marker for values, and no `resultShape` | 1.6 merges after 1.2's first pull request |
| Codec ids | 1.10 `mongo/uuid@1` | 2.1 adds its generator afterwards |

## Order of work

| Batch | Projects | Starts when |
| --- | --- | --- |
| 1 | 1.1, 1.2, 1.4, 1.8, 1.10, 2.1 | Started 2026-12-24 |
| 2 | 1.6 | Started 2026-12-24, because 2.1 waits for it |
| 2 | 1.9, 2.2 | 1.1 has settled the format, which it has. They wait for room on the build machine |
| 2 | 1.3, 3.2 | 1.4 has settled the client API |
| 2 | 1.5 | Both |
| 3 | 1.7 | 1.3, 1.4 and 1.5 are designed |
| 3 | First trial of 2.3 | 2.1 has merged its first slices |
| 4 | 4.1, 5.1, last run of 2.3 | The API has stopped changing. The trials on Atlas and a sharded cluster can start earlier |
| Now | 3.1, 1.11 | Started 2026-12-24 |

Notes for writing the briefs of the projects that have not started are in [later-projects.md](later-projects.md). It also says which project owns each finding.

## Stream 1: Foundations and breaking changes

This stream decides the date.

| # | Project | What a user meets today | Why before GA |
| --- | --- | --- | --- |
| 1.1 | [The contract records each collection's fields](https://linear.app/prisma-company/project/mongodb-ga-the-contract-records-each-collections-fields-6435286e24fd) | Without a validator, as in every Prisma 6 project, changing a field's stored name or type leaves the storage hash the same. `db verify` passes and documents read as missing the field | Changes every storage hash |
| 1.2 | [Migration files hold every BSON value](https://linear.app/prisma-company/project/mongodb-ga-migration-files-hold-every-bson-value-and-every-transform-a9792b776c1b) | A data transform with an `ObjectId` or `Date` is written as plain text, and `db migrate` then refuses it for ever | Changes the format of `ops.json` |
| 1.3 | [The pipeline builder encodes and decodes](https://linear.app/prisma-company/project/mongodb-ga-the-pipeline-builder-encodes-what-it-sends-and-decodes-what-e02e35693d0e) | `match((f) => f._id.ne(id)).updateMany(...)` with a text id changes every document | Changes operand types and results |
| 1.4 | [The client's API agrees with PostgreSQL's](https://linear.app/prisma-company/project/mongodb-ga-the-clients-api-agrees-with-postgresqls-2ffc6c9beb9f) | `db.query` builds a query on MongoDB and runs one on PostgreSQL; `upsert` stores the `update` values on insert | Public names, types and behaviour |
| 1.5 | [Polymorphic models are production-ready](https://linear.app/prisma-company/project/mongodb-ga-polymorphic-models-are-production-ready-469a7a83e6de) | A variant's fields come back undecoded through the base model | Refuses code that compiles today |
| 1.6 | [Reads tell the truth when a document differs from the contract](https://linear.app/prisma-company/project/mongodb-ga-reads-tell-the-truth-when-a-document-differs-from-the-b5d119db74fb) | A list Prisma 6 left out reads as `undefined`, though its type is an array | Changes types, or makes reads fail |
| 1.7 | [The packages publish only what we mean to keep](https://linear.app/prisma-company/project/mongodb-ga-the-packages-publish-only-what-we-mean-to-keep-82b9a2b6ba11) | `@prisma/orm-family-mongo` publishes 829 names, and its syntax tree has no room for new pipeline stages | Exports stay until Prisma 9 |
| 1.8 | [Driver and server versions](https://linear.app/prisma-company/project/mongodb-ga-driver-and-server-versions-we-can-stand-behind-for-all-of-da9765fd0742) | Only version 7 of the `mongodb` driver is accepted, and 8 is already `latest`. A server older than our stated minimum is accepted in silence | Refusing a version later stops applications |
| 1.9 | [No setting is accepted and then ignored](https://linear.app/prisma-company/project/mongodb-ga-no-setting-is-accepted-and-then-ignored-d2c821e53e8e) | `expireAfterSeconds` on a time-series collection is dropped, so documents are kept for ever | Refusing it later is breaking |
| 1.10 | [ORM reads and writes that return or store the wrong data](https://linear.app/prisma-company/project/mongodb-ga-orm-reads-and-writes-that-return-or-store-the-wrong-data-921b9fab9c42) | Two `push` calls on one field store only the last | Wrong data |
| 1.11 | [The indexes a schema implies are the ones it gets](https://linear.app/prisma-company/project/mongodb-ga-the-indexes-a-schema-implies-are-the-ones-it-gets-772e1627f483) | A relation gets no index, so an include reads the whole collection. `@unique` on an optional field allows one document without a value | An index is in the storage hash |

## Stream 2: Upgrade path from Prisma 6

| # | Project | What a user meets today | Note |
| --- | --- | --- | --- |
| 2.1 | [The Prisma 6 reader translates all that Prisma 8 can describe](https://linear.app/prisma-company/project/mongodb-ga-the-prisma-6-reader-translates-all-that-prisma-8-can-d1611246c654) | The reader refuses ids that are not an ObjectId, `now()` on optional fields, and many-to-many by id lists, which the contract can already hold. It also covers literal defaults and indexes inside embedded documents, for every contract source | It translates or refuses. It never adds a concept to the framework |
| 2.2 | [`contract print` for MongoDB](https://linear.app/prisma-company/project/mongodb-ga-contract-print-writes-a-prisma-8-schema-from-a-prisma-6-one-f5fd285b9f88) | The schema is ported by hand, every index name included | Chosen. Includes writing control policies and collection options in a Prisma schema |
| 2.3 | [A real Prisma 6 application upgrades by following the guide](https://linear.app/prisma-company/project/mongodb-ga-a-real-prisma-6-application-upgrades-by-following-the-guide-1a5af268f213) | Signing works on test schemas; no real application has been tried | The application is not chosen yet |

## Stream 3: Query features

| # | Project | What a user meets today | Note |
| --- | --- | --- | --- |
| 3.1 | [Transactions](https://linear.app/prisma-company/project/mongodb-ga-transactions-19cad6d99cc6) | There is no `db.transaction()`; Prisma 6 had one | Chosen. We build it. The advice on nested writes and on deletes depends on it. Findings it has to handle are in [research/inventory/queries.md](research/inventory/queries.md), section 5 |
| 3.2 | [Typed filters and refinable includes](https://linear.app/prisma-company/project/mongodb-ga-typed-filters-and-refinable-includes-a8847df2d4e7) | "More than 100 views" needs a helper class and an unchecked field name; an include can't filter, sort or limit | Chosen. After 1.4 |

## Stream 4: Docs and the new user's first hour

| # | Project | What a user meets today |
| --- | --- | --- |
| 4.1 | [A new user or agent builds an app from the docs](https://linear.app/prisma-company/project/mongodb-ga-a-new-user-or-agent-builds-an-app-from-the-docs-with-no-078edf5899af) | The quickstart passes nightly, but no agent run builds a MongoDB application. The docs set up a standalone server, where transactions cannot work |

## Stream 5: Proof and release

| # | Project | What a user meets today |
| --- | --- | --- |
| 5.1 | [Proven on the deployments we claim to support](https://linear.app/prisma-company/project/mongodb-ga-proven-on-the-deployments-we-claim-to-support-65edeb996e8f) | Every database test runs on a one-member replica set at version 8.2.6. Atlas, sharded clusters, standalone and serverless are untested |

The release itself is in [rollout.md](rollout.md).

## Work outside the projects

- **Linear was consolidated on 2026-12-24.** The initiative and its projects are the authoritative record. Every open ticket about MongoDB alone in prisma/orm is in one of them. What GA doesn't need is in "MongoDB after GA: work that breaks nobody when it ships later". 21 tickets were closed as done, each with its evidence in a comment, 4 as duplicates, and 13 left over from a cancelled Prisma 7 project were cancelled.
- **Shared tickets.** Tickets that also concern other databases stayed where they were: TML-3392, 3887, 2320, 2213, 4120, 4125, 3169, 4112, 3778, 3820, 3665 and 4006. The project that needs one names it in Linear.
- **GitHub issues to close.** 8 look done, with evidence in [research/inventory/tickets.md](research/inventory/tickets.md), "Ready to close". None has been closed.
- **The architecture doc for MongoDB** says that referential integrity "is enforced in application code", which reads as if Prisma 8 did it. It contradicts the user promise and our decision. Project 2.1 corrects it.

## Later

Change streams, field-level encryption, typed Atlas Search, time-series features beyond creating and using a collection, GridFS, Prisma Studio for MongoDB. `Json` fields storing what `JSON.stringify` would (TML-3778) is agreed for every database and can ship in any 8.x.
