# MongoDB contract records each collection's fields

Linear project: https://linear.app/prisma-company/project/mongodb-ga-the-contract-records-each-collections-fields-6435286e24fd (read it first; it lists the tickets)

## The problem

On a MongoDB collection without a validator, the contract's storage section says nothing about the documents' fields. Every collection read from a Prisma 6 schema is like that. Rename a field's stored name or change its type, and the storage hash stays the same: `db verify` passes, `db update` plans nothing, and existing documents read as if the field were missing.

The fix changes every MongoDB storage hash, and so every signature, migration and ref, which is why it has to happen before GA and before the other projects that build on the format. Settle the format first. Evidence: `contract-and-upgrade.md`, W1, W2, W5, W6, U10, U11 and F1 to F7.

## What Will knows

He agreed the MongoDB GA bar on 2026-12-24 and knows this project exists, with its one-line purpose. He then told me to get on with the work. He has not seen or agreed any design for it, and has not read this brief. This one changes a stored format that we then keep for all of Prisma 8, so bring him the problem and the format before building.

## Where the design is written

"1. Data Contract" and "10. MongoDB Family"; the decision records on canonicalization (010), domain and storage separation (172), value objects as storage entities (309), hashes that don't change within a major (332), and an earlier Prisma version's schema as a contract source (252). ADR 267 says that MongoDB's storage plane declares collections and indexes, not fields; this work would reverse that sentence, so check why it was so.

