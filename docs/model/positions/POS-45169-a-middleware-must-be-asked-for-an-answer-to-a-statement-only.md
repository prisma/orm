---
type: Position
description: "A middleware must be asked for an answer to a statement only after all middleware could change the parameters and codecs have converted them."
---

# Scope

Every statement on SQL databases and on MongoDB, so that a cache sees what would really be sent, and a check in `beforeEncode` also runs for a statement that is then answered. A whole call of the ORM client is answered before there is any statement

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
