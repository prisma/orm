---
type: Position
description: "A database must store its policies in a table or collection of its own, and never in a contract signature."
x-follows-from: [POS-27439]
---

# Scope

The `policies` column of the one row in `prisma.config` on PostgreSQL and in `prisma_config` on SQLite, MySQL and MariaDB, and the field of the one document in `prisma_config` on MongoDB

# Presented in

* [Glossary](../../../design/glossary.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
