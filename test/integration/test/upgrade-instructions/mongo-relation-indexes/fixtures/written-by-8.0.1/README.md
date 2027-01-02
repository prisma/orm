# A project that release 8.0.1 wrote

`prisma contract emit` and `prisma migration plan --name init` of release 8.0.1 (the MongoDB packages `8.0.1-ea.0`) wrote these files for `contract.prisma`. Its relation has no `@@index`, so the contract has no index for it. The journey `relation-indexes.mongo.e2e.test.ts` in `test/cli-journeys/` starts from them, without `migration.ts`, which it does not read. The emitted contract is in `output/`, where the journey's project has its own. Don't edit them: they would then no longer be what users have.
