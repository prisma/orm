---
type: Position
description: "An extension must bring methods on a model only in the descriptor for the client, and a kind of index, a kind of database object and tables only in the one for the commands."
x-follows-from: [POS-14178]
---

# Scope

Every extension. For the client, the field is `collectionMethods`, with the types in `CollectionMethodRegistry`. For the commands, they are `indexTypes` for a kind of index, `authoring.entityTypes` and `authoring.pslBlockDescriptors` for a kind of database object, and `contractSpace` for tables

# Presented in

* [Writing an extension](../../../design/subjects/extensions/writing-an-extension.md)
