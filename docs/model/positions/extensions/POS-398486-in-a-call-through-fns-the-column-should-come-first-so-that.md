---
type: Position
description: "In a call through `fns`, the column should come first, so that the call always keeps its meaning."
x-follows-from: [POS-19707, POS-41102]
---

# Scope

Query functions of extensions on SQL databases that take a column and a plain value. With a plain value first, the call can be refused as ambiguous, or change its meaning, once a second extension has a function of the same name

# Presented in

* [Extensions](../../../design/subjects/extensions.md)
* [Publishing an extension](../../../design/subjects/extensions/publishing-an-extension.md)
