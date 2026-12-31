---
type: Position
description: "If something other than an addition is needed, or the right place can't be found for all additions, a library integration must write nothing and say what has to be changed."
x-follows-from: [POS-16727]
---

# Scope

Every library integration that is asked to add models. It also writes nothing if the contract is written in TypeScript or read from the schema of an earlier Prisma version: the developer then adds the equivalent lines by hand

# Presented in

* [Library integrations](../../../design/subjects/extensions/connecting-another-library.md)
