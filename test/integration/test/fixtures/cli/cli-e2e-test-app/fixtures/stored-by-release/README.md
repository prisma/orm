# What each release stores

Each folder here is what one release wrote for a small PostgreSQL project and a small MongoDB one: every file the commands wrote, and in `database.json` the records they left in the database. [Versions and support](../../../../../../../../docs/oss/versioning.md#what-stays-compatible) promises that every later release of the same major reads them, and `test/integration/test/stored-files/stored-by-release.test.ts` holds us to it.

**Never edit, format or save again a release's folder.** It would then show what the code writes today, and prove nothing. The one exception is a pre-release's folder (a name with `-` in it), which only stands in until the release.

**When the test fails,** the code no longer reads what users have. Fix the code. In a new major version, a change that is meant to break this removes the earlier major's folders, with upgrade instructions.

**To add a release's folder,** run `node test/integration/scripts/save-stored-samples.ts` on the release commit after `pnpm build`. In `database.json`, PostgreSQL's `statements` are the schema statements the release ran, recorded by the database, and `rows` are the tables of the schema `prisma`; MongoDB's `collections` are in MongoDB Extended JSON.
