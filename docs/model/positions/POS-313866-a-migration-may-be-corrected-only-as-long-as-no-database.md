---
type: Position
description: "A migration may be corrected only as long as no database whose change policy permits only migrations has run it, and after that, the team has to write a new one."
x-follows-from: [POS-58173, POS-84180]
---

# Scope

Every migration, for example until production has run it, because a correction would not arrive in a database that has run the migration already. The one exception is POS-120764. A database that also permits `db update` gets a corrected schema with this command, but no corrected data

# Presented in

* [The files of a migration](../../design/subjects/migrations/migration-files.md)
