---
type: Position
description: "Middleware must be able to rewrite a prepared query only once, when it is prepared."
---

# Scope

SQL databases, with the hook `beforeCompile`, because its SQL would change otherwise. A condition that depends on the present request would stay the same in every later run

# Presented in

* [Prepared statements](../../../design/subjects/runtime-and-middleware/prepared-statements.md)
