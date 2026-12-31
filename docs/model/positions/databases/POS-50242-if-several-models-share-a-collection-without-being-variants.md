---
type: Position
description: "If several models share a collection without being variants of each other, Prisma ORM must not plan to rename or remove a field in one of them if another one has it, too."
x-follows-from: [POS-11293]
---

# Scope

MongoDB. A rename that all these models make at once, to the same new name, is planned. The author can move the models to separate collections, or write the change into the migration by hand, with a filter that finds only the right documents. Without the filter, the change also reaches the documents of the other model

# Presented in

* [MongoDB](../../../design/subjects/databases/mongodb.md)
