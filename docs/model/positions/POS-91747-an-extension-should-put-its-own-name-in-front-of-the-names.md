---
type: Position
description: "An extension should put its own name in front of the names of its functions."
x-follows-from: [POS-40765]
---

# Scope

Every extension except Prisma's own, whose functions have names such as `vectorNorm`. A name such as `cipherstashEq` is unlikely to be used by a later release or another extension, isn't among the names that are refused from the first day (POS-50626), and shows in a query where the function comes from

# Presented in

* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
