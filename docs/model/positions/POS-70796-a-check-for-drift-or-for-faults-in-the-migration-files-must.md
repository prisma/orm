---
type: Position
description: "A check for drift or for faults in the migration files must be a command of its own that the user asks for by name, and never a hidden side effect of another command."
---

# Scope

`db verify` and `migration check`. What `db migrate` checks to run safely, such as the hashes of the migrations, the signature and the schema at the end, is part of the run

# Presented in

* [Changing a database](../../design/subjects/migrations/changing-a-database.md)
* [The commands for migrations](../../design/subjects/migrations/commands.md)
