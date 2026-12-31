---
type: Position
description: "An extension should ship, with each of its migrations, the contract that is satisfied after it."
x-follows-from: [POS-26110]
---

# Scope

Every extension with migrations. Without it, a project that requires storing each contract in the database can't run the migrations that don't end at the newest contract

# Presented in

* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
