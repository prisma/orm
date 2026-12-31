---
type: Position
description: "A middleware that acts on a change outside of the database has to do so in `activityFinalized`, and not in `activityEnded`."
x-follows-from: [POS-21269]
---

# Scope

Every such middleware, because a transaction can still be rolled back after the statement has ended

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
