---
type: Position
description: "The code of a library integration must not depend on the package for one database, such as `@prisma/orm-postgres`."
x-follows-from: [POS-35368]
---

# Scope

Every library integration. It uses the client that the application passes to it. Its tests may use such packages

# Presented in

* [Library integrations](../../../design/subjects/extensions/connecting-another-library.md)
