---
type: Position
description: "If the contract doesn't fit the library, the integration must stop the library with a message that says what to add or change, and shows the lines to add to the Prisma schema."
x-follows-from: [POS-17966]
---

# Scope

Every library integration, wherever the library gives it an opportunity to run the check. The exception is the command with which the developer asks for the missing models: if the integration can add everything, it does so instead. The lines are in the Prisma Schema Language, also if the contract is written in TypeScript

# Presented in

* [Library integrations](../../../design/subjects/extensions/connecting-another-library.md)
