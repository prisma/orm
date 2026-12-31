---
type: Position
description: "An image for a deploy with `db migrate` has to contain the config of Prisma ORM, `contract.json`, the two JSON files of each migration, and for each extension its folder in `migrations/` with the snapshot of its newest contract."
x-follows-from: [POS-37017, POS-62402]
---

# Scope

Every deploy that packs its files. With `--to <ref>`, it also needs the file of the ref and the snapshot of the contract that the ref names. With `db.ledgerContracts: true`, it needs all snapshots, and with `migration.ts`, the snapshots that this file imports

# Presented in

* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
