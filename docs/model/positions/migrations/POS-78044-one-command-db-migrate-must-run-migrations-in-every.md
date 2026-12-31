---
type: Position
description: "One command, `db migrate`, must run migrations in every environment, without a variant for development or for deploys, such as `migrate dev` or `migrate deploy`."
x-follows-from: [ASM-727160, POS-51379]
---

# Scope

Every command of Prisma 8. The database and the contract to reach differ between environments, and not the command

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
