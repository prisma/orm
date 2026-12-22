# Saved version 1 MongoDB migrations

These are the `migration.json` and `ops.json` of two migrations the MongoDB target wrote, copied unchanged from `examples/retail-store/migrations/app/`. `20260513T0505_initial` creates collections with validators and single-field, compound, text and hashed indexes. `20260513T0508_backfill_product_status` changes a validator and runs a data transform with a query plan. `test/migration-format-1.test.ts` reads their operations with `deserializeMongoOps` and checks that each migration hash is still the one it records, because every database's ledger records that hash and a user's migrations must pass their integrity check after an upgrade.

No emit or regeneration script touches this folder. These files are never changed: a failing test means the code broke compatibility.
