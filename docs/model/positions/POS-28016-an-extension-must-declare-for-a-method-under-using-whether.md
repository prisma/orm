---
type: Position
description: "An extension must declare for a method under `using` whether it always filters and whether it always sorts, and must not declare a filter for one that filters only sometimes."
x-follows-from: [POS-52560]
---

# Scope

Every such method. An update or a delete needs a filter, so a wrong declaration would let one through that changes every row

# Presented in

* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
