---
type: Position
description: "An application has to catch the errors of a query both where it makes the call and where it reads the rows."
x-follows-from: [POS-64972]
---

# Scope

Every query, with `try` and `catch`, because the rows are read one after the other and an error can end this at any of them

# Presented in

* [Errors](../../design/subjects/errors.md)
