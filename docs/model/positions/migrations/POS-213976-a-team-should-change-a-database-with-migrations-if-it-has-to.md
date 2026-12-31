---
type: Position
description: "A team should change a database with migrations if it has to control how the schema changes, and above all what happens to the data."
x-follows-from: [POS-40320, POS-62109, POS-872284]
---

# Scope

Every target. This need decides, now or later, and not what the database is called or how many people use it. The operations of a migration can be reviewed and corrected before they run. `db update` writes no file that somebody could review or run on the next database, so it is right elsewhere, such as for a developer's own database while a model is being worked on

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
