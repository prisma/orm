---
type: Position
description: "The type to which the tag of a literal belongs must read the text, refuse it if it isn't one of its values, and bring it into the form that the contract stores."
x-follows-from: [POS-87871]
---

# Scope

Every tagged literal in a Prisma schema, such as `json`. The text of `sql` isn't interpreted. The contract stores the value where any other value would stand

# Presented in

* [Prisma Schema Language](../../../design/subjects/data-contract/prisma-schema-language.md)
* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
