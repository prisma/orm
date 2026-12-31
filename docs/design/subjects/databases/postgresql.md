---
type: Subject Page
title: "PostgreSQL"
description: "What is true of PostgreSQL as a whole, such as what its users are promised. For example: PostgreSQL is the reference for all other databases. How it differs in one respect belongs to the subject of this respect, and which versions are supported belongs to \"Supported platforms\"."
---

# PostgreSQL

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

PostgreSQL is a target of the SQL family, and the reference implementation. The other databases follow its patterns and aim to support its full feature set, with the exceptions that the [vision](../../00-purpose/vision.md#values) names. What applies to every target is in [Databases](../databases.md), and the whole design in [Adapters & Targets](../../../architecture%20docs/subsystems/5.%20Adapters%20%26%20Targets.md).

## The design

- **What only PostgreSQL has stays in its target.** Policies for row-level security and roles are kinds of entities that the target contributes. The framework and the SQL family carry no word of them: they reach the target through the same seams that any other target or extension can use.
- **Both ways to write a contract share one implementation in the target,** so the same policy, written in PSL or in TypeScript, gives a byte-identical `contract.json`.
- **PostgreSQL rewrites what it stores, so Prisma compares names and not bodies.** The name of such an object carries a hash of its content by default. Only an object whose exact name the author states is compared by its text ([ADR 234](../../../architecture%20docs/adrs/ADR%20234%20-%20Content-addressed%20wire%20names%20for%20Postgres-normalized%20objects.md)).
- **Access fails closed.** As long as the contract marks a table for row-level security, removing its last policy leaves row-level security on, so that no role to which it applies can read the rows. A policy belongs to its table: Prisma never drops one by itself on a table that the contract doesn't own, because that would change who can read or write its rows. Such a policy isn't reported by itself either: only `db verify --strict` reports anything, and then the table. If a policy of another table stands in the way of dropping a table, the plan names it and stops, and doesn't remove it to clear the way ([ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)).
- **Prisma checks that a role exists, and never creates or changes one.**

<!-- recall:begin -->

## More on this subject

**Pages of other subjects that concern this one**

- [ADR 363: Prisma waits for the answer to BEGIN before it sends the first statement](../../../architecture%20docs/adrs/ADR%20363%20-%20Prisma%20waits%20for%20the%20answer%20to%20BEGIN%20before%20it%20sends%20the%20first%20statement.md) (Runtime and middleware): On PostgreSQL, Prisma sends the `BEGIN` of a transaction, waits for the server's answer, and only then sends the first statement. Without the wait, a transaction would take one round trip less. But other code can stand between Prisma and the server, such as a function that replaces `query()` of `pg`, or a connection pooler. If the `BEGIN` got lost or came late there, an order could be stored without its items, and Prisma could report the transaction as rolled back.

<!-- recall:end -->
