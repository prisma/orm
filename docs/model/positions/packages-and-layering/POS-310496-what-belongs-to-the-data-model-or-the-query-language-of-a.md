---
type: Position
description: "What belongs to the data model or the query language of a family must be in the family, even if only one of its databases has it."
x-follows-from: [POS-372418]
---

# Scope

Every family, for example PostgreSQL's lock `FOR KEY SHARE`: the plan describes it, and the query builder offers it if the contract lists its capability. Only the text of the clause comes from the adapter

# Presented in

* [Packages and layering](../../../design/subjects/packages-and-layering.md)
