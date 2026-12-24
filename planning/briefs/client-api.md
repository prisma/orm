# MongoDB client's API agrees with PostgreSQL's

Linear project: https://linear.app/prisma-company/project/mongodb-ga-the-clients-api-agrees-with-postgresqls-2ffc6c9beb9f (read it first; it lists the tickets)

## The problem

The same names mean different things on the two clients. `db.query` builds a query on MongoDB and runs one on PostgreSQL. `db.runtime()` returns a promise only on MongoDB. An update with no filter compiles on MongoDB and throws when it runs. `upsert` stores the `update` values when it inserts, where PostgreSQL and Prisma 6 store `create`.

Each is a public name, type or documented behaviour, so none can change after GA. Two later projects wait for this one: reducing what the packages publish, and typed filters with refinable includes. Evidence: `queries.md`, sections 1.4 and 2, and `ga-bar.md`, section 2.

## What Will knows

He agreed the MongoDB GA bar on 2026-12-24 and knows this project exists, with its one-line purpose. He then told me to get on with the work. He has not seen or agreed any design for it, and has not read this brief. Which differences are right for MongoDB and which are accidents is a real design question, so settle it with him, one decision at a time.

## Where the design is written

The shared ORM Collection interface (175), dot-path field accessor (180), pipeline-only reads (183), and state-machine builders (201) decision records; `docs/Public API Compatibility.md`; `docs/reference/mongodb-user-promise.md`, which describes some of these differences as intended; the PostgreSQL facade and its README for what the names mean there.

