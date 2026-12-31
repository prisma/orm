---
type: Position
description: "The key of an entry in a registry of types must begin with the name of the package or target that owns it."
x-follows-from: [POS-74807]
---

# Scope

The registry for methods of the ORM client, for example `pgvector/nearest`, and every other registry in which two packages could use the same key for different things. In the registry for activities, `ClientActivityRegistry`, the key is the kind of the activity, such as `orm-call`, which must contain a hyphen

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
