---
type: Position
description: "If the files of a migration no longer match its hash, the team has to restore them from Git if a database has run the migration, and may otherwise run `migration.ts` again."
x-follows-from: [POS-33344]
---

# Scope

Every migration. A file is then damaged or incomplete, or somebody has edited it by hand. The restored files are again the ones that the database has run

# Presented in

* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
