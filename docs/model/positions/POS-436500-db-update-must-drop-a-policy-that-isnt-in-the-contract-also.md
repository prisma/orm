---
type: Position
description: "`db update` must drop a policy that isn't in the contract, also one that somebody has made by hand."
---

# Scope

PostgreSQL, for tables that the contract lists and Prisma ORM manages, because `db update` compares the contract with the database itself. A migration is planned from two contracts and doesn't know of such a policy. As long as it is there, `db verify` fails. Whoever wants to keep it adds it to the contract

# Presented in

* [Row-level security on PostgreSQL](../../design/subjects/databases/row-level-security.md)
