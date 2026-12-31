---
type: Position
description: "If a computation in another package needs the types of an extension, and the application can't pass them as a type argument, the extension must add them to a registry by declaration merging."
---

# Scope

Types that packages contribute, such as the methods that they add to the ORM client. A type argument that TypeScript infers is preferred where there is one. Not types that belong to the contract (POS-29749), and not kinds of indexes (POS-24396)

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
