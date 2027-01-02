# Slice 1: a relation gets an index

Ticket: TML-4459. Pull request: [#31625](https://github.com/prisma/orm/pull/31625), on `main`.

**Problem.** Somebody writes `author User @relation(fields: [authorId], references: [id])` and loads users with `include('posts')`. On PostgreSQL, Prisma gives the relation an index on `authorId`. On MongoDB it gives none, and nothing says so. MongoDB then reads the whole `posts` collection, on 7.0 once for each user in the result. Nobody notices until the collection has grown.

**Outcome.** In a Prisma 8 schema for MongoDB, a relation gets an index on its fields, unless one is there that does the job. The index stands in `contract.json` and in the migration, where the user can read it, and `index: false` leaves it out.

## What belongs to this slice

The design is section 1 of the [spec](../spec.md#1-a-relation-gets-an-index). This slice builds it, except for what the table below names.

- The index for each relation written with `fields:` or `belongsTo`, the same from both languages, and the option `index:`.
- No index where it would do harm or nobody asked for it: another index serves the relation, a document could hold two of its fields as lists, or the collection is `external` or `observed`.
- The refusal when an index that doesn't serve the relation has its name. If that index is unique, the message doesn't say to rename it, because nothing would refuse a repeated value until it is built again. It gives the line for a second, plain index with a name of its own.
- An index whose written collation only repeats the defaults counts as one with the collection's collation. MongoDB refuses a second index beside it, so the migration would stop otherwise.
- `prepareIndexes`, which replaces two public functions. An extension's contract source that went on calling those would lack the indexes without an error.
- The decision record, the skill and the upgrade instructions.

**A relation on several fields gets its index too, although `include` doesn't support such a relation yet.** PostgreSQL gives it one. An index is part of the storage hash, so adding it later would change the contract of everybody who has such a relation. Until `include` supports it, the index serves queries that filter by these fields, and `index: false` leaves it out.

## What does not

| Part | Where |
| --- | --- |
| The config helpers refuse a `defaultControlPolicy` that comes too late to have an effect | Slice 1e, TML-4468, before GA |
| The warning for a Prisma 6 schema whose relations have no index | Slice 1f, TML-4752; not tied to GA |
| `@unique` on an optional field, and a unique key for a relation to one document | Slices 2b and 3 |
| An include between collections with different default collations, joined on text: MongoDB can't use the relation's index for it | Documented with the way out; TML-4617 |
| Waiting for an index that MongoDB is still creating | [Slice 1b](unfinished-index.md) |

## Accepted

- The next migration of a project creates indexes that nobody wrote. Each takes space and makes writes a little slower.
- Some schemas that 8.0.1 accepted are refused, because a name is taken.
- A `tolerated` collection gets the index with a warning. Without it, a collection that Prisma itself creates would lack the index without a word.
- Which relations get an index can't change after GA, because it decides the contract.

## Done when

It meets these [acceptance criteria](../spec.md#acceptance-criteria) of the spec: 1, 2 and 3; 8 for section 1; the first half of 11, that the contract of a Prisma 6 schema stays byte-identical; 12 without the config helpers; and 14 for section 1. Two of them need more than the spec says:

- **Criterion 3 is shown on MongoDB 8.0 as well,** because 8.0 and 8.3 use fewer indexes for an include than 7.0 and 9.0.
- **Criterion 14 starts from a contract that the published 8.0.1 wrote,** and the plan runs on a database with data.

## The design behind it

- [ADR 161](../../../docs/architecture%20docs/adrs/ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md): a relation's index on SQL, as an entry of its own in the contract.
- [Principles](https://github.com/prisma/orm/blob/main/docs/design/principles.md), "Familiar with one database, fluent in another" and "Explicit over implicit": the same schema means the same, and what is implied is written out.
- [ADR 317](../../../docs/architecture%20docs/adrs/ADR%20317%20-%20MongoDB%20indexes%20carry%20their%20names.md): the name, and why no second one is invented.
- [ADR 173](../../../docs/architecture%20docs/adrs/ADR%20173%20-%20Polymorphism%20via%20discriminator%20and%20variants.md): why a variant's relation gets an index over the whole collection.

**A review finding** is held against this page. What lies outside becomes a ticket, unless this change causes the fault or makes it worse.
