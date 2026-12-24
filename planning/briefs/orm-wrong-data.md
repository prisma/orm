# MongoDB ORM reads and writes that return or store the wrong data

Linear project: https://linear.app/prisma-company/project/mongodb-ga-orm-reads-and-writes-that-return-or-store-the-wrong-data-921b9fab9c42 (read it first; it lists the tickets)

## The problem

`updateFirst((u) => [u.tags.push('a'), u.tags.push('b')])` stores only `b`, with no error. A one-to-one `include` can return a document twice and break `limit`. An `include` on a null key joins unrelated documents. `upsert` can treat an existing document as new. A binary value loses its subtype. `create()` returns a null id with `forceServerObjectId`.

These are independent slices, not one design. Evidence: `queries.md`, sections 1.1, 1.5, 1.8, 1.9 and 1.10, and W7 in `contract-and-upgrade.md`. GitHub issues #30516, #30459 and #30517; pull request #31443, from outside the team, documents the `upsert` limit.

## What Will knows

He agreed the MongoDB GA bar on 2026-12-24 and knows this project exists, with its one-line purpose. He then told me to get on with the work. He has not seen or agreed any design for it, and has not read this brief. For most of these the intended behaviour is plain, so you should not need him before the pull requests are ready.

## Where the design is written

"10. MongoDB Family" (mutation operators, includes), the dot-path field accessor (180), the codec decision records for the binary subtype, and the doc comments on the ORM's methods. The user promise says that one update takes one operation per field; decide whether to combine operations or refuse, and correct that text to match. Which values `upsert` stores on insert belongs to the client API session, not to you.

