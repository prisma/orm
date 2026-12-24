# MongoDB ORM reads and writes that return or store the wrong data

Working notes for one of the MongoDB GA projects ([Linear](https://linear.app/prisma-company/project/mongodb-ga-orm-reads-and-writes-that-return-or-store-the-wrong-data-921b9fab9c42)). This branch keeps them so that anyone can continue the work. It is not meant to merge: each slice has its own branch and pull request.

| Slice | Tickets | State |
| --- | --- | --- |
| [`include` and `create` return the right documents](slices/include-and-create.md) | TML-4378, TML-4379 (GitHub #30517) | Spec in review |
| [Refuse what the ORM cannot store or read faithfully](slices/refusals.md) | TML-4380, TML-4381 (GitHub #30459) | Spec in review |

- `upsert` (GitHub #30516, pull request #31443) moved to the client API project. What was found about it is in [upsert-note.md](upsert-note.md).
- `scratch/` holds the experiment behind the specs. `run.sh spike.mjs` starts a MongoDB server and prints the results.
- Slices are built one at a time, because the machine is shared.
