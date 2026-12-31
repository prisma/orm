---
type: Position
description: "If inner code has to call something that is implemented further out, it must call it through an interface or an abstract base class that doesn't stand further out than the caller."
x-follows-from: [POS-25005]
---

# Scope

Every such call, for example of an adapter by the code that runs SQL queries. The inner code never imports the implementation. If the inner code can describe the difference itself, it has a base class whose methods the outer code fills in, and no interface

# Presented in

* [Packages and layering](../../../design/subjects/packages-and-layering.md)
* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
