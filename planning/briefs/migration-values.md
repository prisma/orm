# MongoDB migration files hold every BSON value, and every transform applies

Linear project: https://linear.app/prisma-company/project/mongodb-ga-migration-files-hold-every-bson-value-and-every-transform-a9792b776c1b (read it first; it lists the tickets)

## The problem

Write a data transform with `new ObjectId(...)` or `new Date(...)`. It is written to `ops.json` without an error, stored as plain text, and `db migrate` then refuses it for ever. A transform written with the typed query builder cannot be applied either. A collection with a default collation and an index cannot be migrated, and `db verify --strict` misses an extra validator condition.

The first two change the stored format of `ops.json`, which later releases must keep reading, so they have to happen before GA. Evidence: `contract-and-upgrade.md`, W2, W3, M1 to M4 and F4, without TML-3795.

## What Will knows

He agreed the MongoDB GA bar on 2026-12-24 and knows this project exists, with its one-line purpose. He then told me to get on with the work. He has not seen or agreed any design for it, and has not read this brief. The form for a BSON value in `ops.json` is a stored format we then keep; check it against the test for public interfaces in the global guidance and go to him if it leaves you unsure.

## Where the design is written

"7. Migration System" and "10. MongoDB Family"; the decision records on ops.json as the migration contract (192), data migrations (176), the MongoDB operation model (188), the runner's visitor interfaces (198), and hashes that don't change within a major (332). Look at how `mongo/bson@1` already writes values as Extended JSON.

