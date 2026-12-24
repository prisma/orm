---
type: Guide
title: "Notes for the projects that have not started"
description: "What a brief needs for each project that has not started: evidence, design records and limits."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T10:11:34Z" }
---

# Notes for the projects that have not started

What a brief for each needs beyond its Linear project: where the evidence is, which records to read, and where it stops. Check the evidence against the code first; the running projects will have changed it. "Findings" sections are in [research/inventory/](research/inventory/).

Will knows that these projects exist and agreed the bar. He has not seen a design for any of them.

| Project | Evidence | Design records | Where it stops |
| --- | --- | --- | --- |
| 1.3 Pipeline builder | `queries.md`, findings 1.2, 1.3 and 1.7; `ga-bar.md`, 2.3 | Pipeline-only reads (ADR 183), state-machine builders (201), field accessor (180), prepared statements (318) | The builder's name and how a plan runs belong to 1.4. When it encodes by field, `dataTransform` must resolve those values when `migration.ts` runs (spec of 1.2). Reads stored fields from the format 1.1 settles |
| 1.5 Polymorphic models | `queries.md`, finding 1.6, 1.10 and all of section 4; `tickets.md` for TML-3732, 4134, 4135, 4154, 4288; GitHub #30471, #30781, #30783 | Polymorphism (173), variants as narrowed collections (353), value objects and discriminators (309) | The collection type and how variants appear on `db.orm` follow 1.4. Damaged variant documents: this project refuses creates and discriminator changes through the base (a create through the base also loses an id that only the variant declares), 1.10 does nothing about them |
| 1.7 Published names | `ga-bar.md`, all of section 2; TML-3392 | Growing sets of values (341), added names (342), `docs/Public API Compatibility.md` | Removes and opens; designs no new API |
| 1.9 Nothing ignored | `contract-and-upgrade.md`, W4, C1, C2, C4 and F5; TML-4142, 3930, 4131, 3542, 3734, 4126, 4120, 4125 | Control policy (224), index-type registry (210) | Also refuses the cache middleware on MongoDB, which is accepted today and caches nothing, and corrects its README. Also owns TML-3795: `db verify` doesn't see a collation setting removed from the contract. Fixing it after GA would reject databases accepted before. A time-series collection must be creatable as managed. 1.1 creates it without a validator and records its fields; using it afterwards is this project's; the closed pull request prisma/orm#31278 has the rest |
| 2.2 `contract print` | `contract-and-upgrade.md`, A1; TML-3735, 3736 | An earlier schema as a source (252), one definition and one builder (306) | Repeats the warning about referential actions, because the new schema loses the only record of them. Must include control policies in a Prisma schema, which GA needs. Decides how to print a stored field without a model field, which a Prisma 6 `@ignore` field becomes (spec of 1.1). The first plan after it must be empty: it prints `index: false` on a relation whose key has no index, and the option that keeps an old unique index on an optional field, and lists where it did (spec of 1.11). Not `contract infer`, which is undecided |
| 2.3 Real upgrade | `contract-and-upgrade.md`, section 2 | The published upgrade guide in prisma/web | Finds problems; the project that owns each fixes it |
| 3.2 Typed filters, includes | `queries.md`, section 3; TML-4214 | Shared Collection interface (175), field accessor (180) | Relation filters, cursors and `whereUnique` are undecided. Must settle before GA how a filter compares a whole embedded document: today exactly, so member order counts and a missing member is not equal to null Text given to `contains` and `startsWith` must be escaped. A filter on a list of embedded documents sends `$elemMatch`, not `$expr`, which can't use its index. A missing field needs a typed filter apart from `null`. |
| 4.1 Docs | `ga-bar.md`, section 6 and 7; TML-2313, 4243, 4284, 3749 | `apps/docs/AGENTS.md` in prisma/web: docs never work around our own defects | Show in the first `db.raw` example that an id must be an `ObjectId` and a date a `Date`. The published pages set up a standalone server, where a user's first transaction fails: they need a replica set of one member. |
| 5.1 Proof | `ga-bar.md`, sections 1.3, 3 and 5; TML-3733, 4112, 3634 | `docs/Supported Versions.md` | Proposes which deployments we claim; Will decides Compare with Mongoose too. Check with `explain` that reads by id, by `in` and through `include` use an index. Try a small Atlas cluster, which refuses pipelines of more than 50 stages. Don't claim Cosmos DB or DocumentDB. Run transactions on Atlas, on a sharded cluster and during a change of primary. |
