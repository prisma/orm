---
type: Position
description: "A library integration must send every storage call of the library through the application's ORM client, and no SQL statements of its own beside it."
---

# Scope

Every library integration. The client checks models and fields against the contract, converts the values, and runs inside the application's transactions. A filter of the ORM client may contain a piece of raw SQL

# Presented in

* [Library integrations](../../../design/subjects/extensions/connecting-another-library.md)
