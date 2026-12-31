---
type: Position
description: "A migration must be defined by `migration.json` and `ops.json` alone, and never by the snapshots of its contracts."
---

# Scope

The identity of a migration and its run, on every target. A run reads snapshots only to evaluate `migration.ts`, if it is there, for the contract that `--to` names, for the newest contract of each extension, and to store contracts in the database

# Presented in

* [The files of a migration](../../design/subjects/migrations/migration-files.md)
