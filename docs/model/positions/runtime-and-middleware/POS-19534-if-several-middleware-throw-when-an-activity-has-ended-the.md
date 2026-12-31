---
type: Position
description: "If several middleware throw when an activity has ended, the caller must get the first error."
x-follows-from: [POS-39195]
---

# Scope

Activities that have succeeded, and statements whose reading the application has stopped, on every database. There are two exceptions, in which the caller gets the original error: a transaction or savepoint that was started with a function and rolled back, and a loop that an error of the application has ended

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
