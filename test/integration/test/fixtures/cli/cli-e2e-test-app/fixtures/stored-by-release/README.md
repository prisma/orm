# What each release stores

Each folder here is what one release wrote for four small projects: every file the commands wrote, and in `database.json` the records they left in the database. [Versions and support](../../../../../../../../docs/oss/versioning.md#what-stays-compatible) promises that every later release of the same major reads them. `stored-by-release.test.ts` in `test/integration/test/stored-files/` holds us to it, and `stored-types.test.ts` beside it compiles the saved types and code.

| Project | How it changes its database |
| --- | --- |
| `postgres` | Migration files and `db migrate`, with an extension that has a table of its own (`extension/`) |
| `postgres-db-update` | `db init`, then `db update` |
| `mongo` | Migration files and `db migrate` |
| `mongo-db-update` | `db init`, then `db update` |

**Never edit, format or save again a release's folder.** It would then show what the code writes today, and prove nothing. The one exception is a pre-release's folder (a name with `-` in it), which only stands in until the release. The test fails if one is left when the root version is a release.

**When the test fails,** the code no longer reads what users have. Fix the code. In a new major version, a change that is meant to break this removes the earlier major's folders, with upgrade instructions.

**Add a release's folder only when the release stores something new:** a new format version, a migration of Prisma's own tables, or a field or kind of operation that no folder here holds. For a new field or operation, first change the projects in `test/integration/scripts/stored-samples/` so that they use it. Then run `node test/integration/scripts/save-stored-samples.ts` on the release commit after `pnpm build`. The head of that script also says how to compare a folder with what the published packages write.

In `database.json`, PostgreSQL's `statements` are the schema statements the release ran, recorded by the database, and `rows` are the tables of the schema `prisma`; MongoDB's `collections` are in MongoDB Extended JSON. `sample.json` says what the project holds and what the test needs to know to use it.
