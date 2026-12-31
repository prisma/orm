---
type: Position
description: "A model with variants must not be stored inside another one, and a variant must not own models."
x-follows-from: [POS-12510]
---

# Scope

MongoDB, because the ORM client would read and write only the fields or models of the base. A value object on a variant works

# Presented in

* [MongoDB](../../../design/subjects/databases/mongodb.md)
