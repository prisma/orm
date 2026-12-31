---
type: Position
description: "Within a major version, the migrations of Prisma ORM's own tables may only add."
---

# Scope

On every target, the tables that it keeps in `contractSpace`, such as the one for the contract signature. Columns, tables and rows may be added, and nothing that exists may change, because application instances on an earlier release still read these tables, and a team may roll a release back. The table of the contract signature, with the columns that a release reads, keeps its form for longer than that

# Presented in

* [Adding a database](../../design/subjects/databases/adding-a-database.md)
* [Contract spaces](../../design/subjects/migrations/contract-spaces.md)
