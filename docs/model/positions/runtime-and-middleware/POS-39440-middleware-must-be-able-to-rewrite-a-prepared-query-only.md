---
type: Position
description: "Middleware must be able to rewrite a prepared query only once, when it is prepared."
x-follows-from: [POS-74518]
---

# Scope

SQL databases, with the hook `beforeCompile`, because its SQL would change otherwise. A condition that depends on the present request would stay the same in every later run

# Presented in

* [Queries](../../../design/subjects/queries.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Prepared statements](../../../design/subjects/runtime-and-middleware/prepared-statements.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
