---
type: Position
description: "To bring a change in `migration.ts` into effect, the author has to run the file, because only this writes the change into `ops.json`."
x-follows-from: [POS-52617]
---

# Scope

Every migration on every target, also after a placeholder was replaced. The author runs it with `node`, then looks at what has changed in `ops.json`, and commits all three files, because the hash in `migration.json` changes, too. `migration plan` and `migration new` write the files the first time. `db migrate` refuses a migration whose `migration.ts` was changed and not run, if the file is there (POS-99938)

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [The files of a migration](../../../design/subjects/migrations/migration-files.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
