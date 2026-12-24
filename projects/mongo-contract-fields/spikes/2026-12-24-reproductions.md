# What runs showed before building

## The published 8.0.1-ea.0 and the new format (criterion 9)

Run on 2026-12-24 with `prisma` 8.0.1 and `@prisma/orm-mongo` 8.0.1-ea.0 from npm, on MongoDB 8.0. The project was the repository's saved sample of an 8.0.1 MongoDB project. A `documents` key was added by hand to every collection.

**The format change is safe.** The old release refuses the new files and writes nothing.

| New file | What 8.0.1-ea.0 does |
| --- | --- |
| `contract.json` | `db verify`, `db migrate`, `db update`, `db sign` and `migration plan` stop with `CONTRACT.VALIDATION_FAILED`: "storage.namespaces.unbound.entries.collection.users.documents must be removed", and advise to emit again. `migration status` shows the graph and warns with `CONTRACT.UNREADABLE`. The client throws the same text when it is created |
| Snapshots only, under their right new hashes, with an old `contract.json` | `migration plan` stops with the same error, naming the snapshot. `db migrate` stops with `MIGRATION.SIGNATURE_NOT_IN_GRAPH`. `db verify`, `db sign`, `db update` and `migration status` do not read the snapshots, and are right about the old contract |

The contract signatures in the database were the same before and after.

**A database the new release has changed.** The signature of Prisma's own collections was set to a hash 8.0.1-ea.0 does not know. Every command and the client still work. So a team can go back: restore the project's files, and sign with the old contract.

## Still to run

The two cases of the spec's Problem, an `@ignore` field, the self-embedding model, a wrong cast from pairing by position, `DateTime` to `Date`, `db update` with an `@@ignore` collection, and a migration with no operations through every command. They need a build of this branch.
