# MongoDB ORM reads and writes that return or store the wrong data

Working notes for one of the MongoDB GA projects ([Linear](https://linear.app/prisma-company/project/mongodb-ga-orm-reads-and-writes-that-return-or-store-the-wrong-data-921b9fab9c42)). This branch keeps them so that anyone can continue the work. It is not meant to merge: each slice has its own branch and pull request.

| Slice | Tickets | State |
| --- | --- | --- |
| [`include`, `create` and `update` do what they say](slices/wrong-results.md) | TML-4378, TML-4379 (GitHub #30517), TML-4380 | Being built, on its own branch |
| [A `Uuid` type, and `Binary` stops dropping subtypes](slices/uuid.md) | TML-4384, TML-4381 (GitHub #30459) | Spec in review; built after the first slice |

- `upsert` (GitHub #30516, pull request #31443) moved to the client API project. What was found about it is in [upsert-note.md](upsert-note.md).
- `scratch/` holds the experiment behind the specs. `run.sh spike.mjs` starts a MongoDB server and prints the results.
- Slices are built one at a time, because the machine is shared.
