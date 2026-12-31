---
type: Position
description: "A middleware that must not miss a change has to treat the outcome \"unknown\" like \"committed\"."
x-follows-from: [POS-93954]
---

# Scope

Every middleware that acts on `activityFinalized`, for example one that removes entries of a cache. The price is that it can also act on a change that wasn't stored, for example announce an order that doesn't exist

# Presented in

* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
