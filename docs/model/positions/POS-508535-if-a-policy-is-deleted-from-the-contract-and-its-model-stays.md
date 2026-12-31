---
type: Position
description: "If a policy is deleted from the contract and its model stays, the next migration or `db update` must drop it."
---

# Scope

PostgreSQL, for tables that Prisma ORM manages. This counts as a change of access: `migration plan` doesn't ask about it, so only the review of the migration shows it, unless the database forbids such changes. `db update` asks first, unless the policies of the database decide it

# Presented in

* [Row-level security on PostgreSQL](../../design/subjects/databases/row-level-security.md)
