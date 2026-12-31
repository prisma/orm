---
type: Position
description: "Prisma 8 must have no command that resets or drops a database, and no error, document or skill may recommend one to fix a problem with a migration, a signature or a contract."
x-serves: [PRI-139094]
x-follows-from: [ASM-896850, ASM-930728, POS-10450]
---

# Scope

Every database, also one whose data is disposable. Whoever has created an empty scratch database to rehearse a deploy may drop it afterwards, because this repairs nothing

# Presented in

* [Principles](../../../design/principles.md)
* [Errors](../../../design/subjects/errors.md)
* [Migrations](../../../design/subjects/migrations.md)
* [Changing a database](../../../design/subjects/migrations/changing-a-database.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Running a migration](../../../design/subjects/migrations/running.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
* [ADR 307: No recovery resets or drops a database](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)
