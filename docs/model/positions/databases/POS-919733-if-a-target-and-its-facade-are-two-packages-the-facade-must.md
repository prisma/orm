---
type: Position
description: "If a target and its facade are two packages, the facade must give the config copies of the descriptors that name the facade as the module of their types."
x-follows-from: [POS-37223]
---

# Scope

The target descriptor and the descriptor of the adapter, which otherwise name their own package, and an application on the facade doesn't list that package. `restateTypeDeclarations` makes the copies

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
