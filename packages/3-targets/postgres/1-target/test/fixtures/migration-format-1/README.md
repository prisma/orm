# A saved version 1 PostgreSQL migration

`20260422T0720_initial` is the `migration.json` and `ops.json` of a migration the PostgreSQL target wrote, copied unchanged from `examples/prisma-8-demo/migrations/app/`. It creates an extension, tables, foreign keys and indexes. `test/migrations/migration-format-1.test.ts` reads its operations with `readPostgresOperations` and checks that its migration hash is still the one it records, because every database's ledger records that hash and a user's migrations must pass their integrity check after an upgrade.

No emit or regeneration script touches this folder. Until `8.0.0`, a deliberate change to format version 1 updates these files in the same change, with upgrade instructions for release-candidate users; from `8.0.0` they are never changed, and a failing test means the code broke compatibility.
