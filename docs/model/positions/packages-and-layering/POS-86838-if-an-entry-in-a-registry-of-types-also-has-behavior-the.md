---
type: Position
description: "If an entry in a registry of types also has behavior, the object with the behavior must carry the same key, and the code that uses these objects must refuse two with the same key."
x-follows-from: [POS-99872]
---

# Scope

Every registry whose entries have a part that runs, such as the methods that packages add to the ORM client. The ORM client then refuses to be created. Entries that are only types have no such object

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
