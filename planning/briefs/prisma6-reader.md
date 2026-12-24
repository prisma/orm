# Prisma 6 MongoDB reader translates all that Prisma 8 can describe

Linear project: https://linear.app/prisma-company/project/mongodb-ga-the-prisma-6-reader-translates-all-that-prisma-8-can-d1611246c654 (read it first; it lists the tickets)

## The problem

The reader refuses Prisma 6 constructs that the current contract can already describe, so users edit a schema that a production application depends on, for no reason. Examples: an id that is not an ObjectId, `now()` on an optional field, and a many-to-many relation stored as an id list.

Its job is to translate the old format into the current contract of the database Prisma 6 built, or to refuse with the edit to make. The Linear project sorts each construct into translate, translate once a generator is registered, and keep refusing. That sorting comes mostly from reading code, so prove it by running. In particular, check that `tags Tag[] @relation(fields: [tagIDs], references: [id])` can be an ordinary to-many relation on a list field that `include` loads. Evidence: `contract-and-upgrade.md`, section 2, written before this principle was agreed, so its suggested fixes may not fit it.

## What Will knows

He gave the direction himself on 2026-12-24: the Prisma 7 source is the model, and we must "stop trying to build obsolete features into the framework just to accommodate old methods of expression in PSL". He agreed that referential actions stay refused, because we don't imitate foreign keys in the client. I told him the sorting in the Linear project and he raised no objection; he has not discussed each row.

## Where the design is written

An earlier Prisma version's schema is a contract source (252), the model for this work; client generators as field attributes (275); a table may hold columns its model does not map (267); aggregate roots (174); no relationMode (301). The READMEs of `contract-prisma7` and `contract-prisma6`. TML-3339 for why `NoAction` is refused. The contract-fields session may change the storage format under you; the upgrade guide for MongoDB needs updating with what you change.

