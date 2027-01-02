---
type: Subject Page
title: "SQLite"
description: "What is true of SQLite as a whole, such as what its users are promised. For example: a database has a single namespace, so queries don't name one. How SQLite differs in one respect belongs to the subject of this respect, and which versions are supported belongs to \"Supported platforms\"."
---

# SQLite

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

SQLite is a target of the SQL family, with the same parts and the same interfaces as every other: what differs is described by its capabilities and its types, and by no branch in shared code. What applies to every target is in [Databases](../databases.md), and the whole design in [Adapters & Targets](../../../architecture%20docs/subsystems/5.%20Adapters%20%26%20Targets.md).

A SQLite database has a single namespace. So a query names only the table or model, and not a namespace too, as it does on PostgreSQL ([ADR 238](../../../architecture%20docs/adrs/ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md)).

[Scalar types](../../../reference/scalar-types.md) lists what SQLite stores for each type.
