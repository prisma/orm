---
type: Position
description: "An aggregate whose name isn't `count`, `sum`, `avg`, `min` or `max` can be used only in what a query returns, and not to filter or sort in the database."
x-follows-from: [POS-14722]
---

# Scope

Every aggregate on SQL databases, of an extension, such as `stddev`, and of a target, such as `countBigInt`. An aggregate with one of the five names can be used there also if a function builds its expression

# Presented in

* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
