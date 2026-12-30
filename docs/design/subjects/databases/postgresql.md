---
type: Subject Page
title: "PostgreSQL"
description: "What is true of PostgreSQL as a whole, such as what its users are promised. For example: PostgreSQL is the reference for all other databases. How it differs in one respect belongs to the subject of this respect, and which versions are supported belongs to \"Supported platforms\"."
---

# PostgreSQL

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

PostgreSQL is the reference for the other databases. They follow its patterns, and aim to support its full feature set. The [vision](../../00-purpose/vision.md#values) says so, and names the exceptions.

<!-- recall:begin -->

## More on this subject

**Pages of other subjects that concern this one**

- [ADR 363: A driver may send BEGIN together with the first statement, and COMMIT goes by itself](../../../architecture%20docs/adrs/ADR%20363%20-%20A%20driver%20may%20send%20BEGIN%20together%20with%20the%20first%20statement%2C%20and%20COMMIT%20goes%20by%20itself.md) (Runtime and middleware): With `postgres()` and `supabase()`, the transaction that the ORM opens for its own write can send its `BEGIN` together with the first statement, which saves a round trip. A driver does so only if the caller asks for it, and only if no other code stands between it and the connection, such as a tracing library that patches `pg`. `COMMIT` always goes by itself, and `db.transaction()` sends its `BEGIN` at once.

<!-- recall:end -->
