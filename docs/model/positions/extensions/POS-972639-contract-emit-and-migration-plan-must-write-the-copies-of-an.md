---
type: Position
description: "`contract emit` and `migration plan` must write the copies of an extension's contract and migrations into the application's repository, from the installed package."
x-follows-from: [POS-47903]
---

# Scope

Every extension with a contract space. The team runs `contract emit` with every update of the extension: a deploy knows only the copies, and can't notice that they are older than the package

# Presented in

* [Extensions](../../../design/subjects/extensions.md)
