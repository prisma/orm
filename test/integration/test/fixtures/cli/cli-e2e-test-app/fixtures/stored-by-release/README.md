# What each release stores

Each folder here is what one release wrote for the small projects below: every file the commands wrote, and in `database.json` the records they left in the database. [Versions and support](../../../../../../../../docs/oss/versioning.md#what-stays-compatible) promises that every later release of the same major reads them. `stored-by-release.test.ts` in `test/integration/test/stored-files/` holds us to it, and `stored-types.test.ts` beside it compiles the saved types and code.

| Project | How it changes its database |
| --- | --- |
| `postgres` | Migration files and `db migrate`, with an extension that has a table of its own (`extension/`) |
| `postgres-db-update` | `db init`, then `db update` |
| `mongo` | Migration files and `db migrate` |
| `mongo-db-update` | `db init`, then `db update` |
| `mongo-prisma6` | `db init`, then `db update`, with a Prisma 6 schema that marks fields `@ignore` |
| `mongo-typescript` | `db init`, then `db update`, with a TypeScript contract that embeds models and stores two models in one collection |

The folder of 8.0.1 has no `mongo-prisma6` and no `mongo-typescript`, which were added after that release.

**Never edit, format or save again a release's folder.** It would then show what the code writes today, and prove nothing. There are two exceptions:

- A pre-release's folder (a name with `-` in it) only stands in until the release. The test fails if one is left when the root version is a release.
- Right after a release is published, `--compare published` may show that its packages wrote something else than the folder holds. Then replace the folder with what they wrote, in `wip/published-stored-samples/samples`, because that is what users have.

**When the test fails,** the code no longer reads what users have. Fix the code. In a new major version, a change that is meant to break this removes the earlier major's folders, with upgrade instructions.

**When your change stores something new** (a format version, a field in a stored file or record, a kind of operation, a way to store a value), extend the projects in `test/integration/scripts/stored-samples/` in the same pull request, so that they use it, and update the counts in their `sample.json`. Do not add a folder here: the next release does that. The same holds when an unchanged source makes the test's comparison of the emitted contract fail: the release that wrote the sample could not read what the code now writes, so fix the code. There is one exception. MongoDB was Early Access in 8.0.1, and its contracts gained `documentShapes`, and data types in value objects, afterwards ([ADR 360](../../../../../../../../docs/architecture%20docs/adrs/ADR%20360%20-%20A%20MongoDB%20contract%20lists%20the%20documents%20each%20collection%20holds.md)), and its validators accept numbers of other BSON types ([ADR 367](../../../../../../../../docs/architecture%20docs/adrs/ADR%20367%20-%20The%20validator%20of%20a%20MongoDB%20collection%20accepts%20what%20the%20contract%27s%20types%20hold.md)); the test allows that difference for that release only.

**When you cut a release,** save its samples if it stores something new. [Releasing](../../../../../../../../docs/oss/releasing.md#procedure-cut-a-release) has the command that tells you and the one that saves them.

In `database.json`, PostgreSQL's `statements` are the schema statements the release ran, recorded by the database, `rows` are the tables of the schema `prisma`, and `applicationRows` are the application's rows as PostgreSQL writes them; MongoDB's `collections` are in MongoDB Extended JSON. `sample.json` says what the project holds and what the test needs to know to use it. `application.ts` wrote one row of each model with the release's client, and has the values the client must read back.
