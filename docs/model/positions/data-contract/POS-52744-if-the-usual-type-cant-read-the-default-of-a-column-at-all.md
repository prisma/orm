---
type: Position
description: "If the usual type can't read the default of a column at all, `contract infer` must take the first other choice with the same column type that can."
---

# Scope

Every column with a default, such as `infinity` in a `timestamptz` column, which becomes `DateTime(as: string, …)`. It looks only at the default, and not at the rows. If the usual type is only too coarse for the default, because the default has digits below a millisecond, the type stays, and the default is written with the tag `sql`

# Presented in

* [Emitting the contract](../../../design/subjects/data-contract/emitting.md)
