---
type: Position
description: "A model that is stored inside another one must name that one as its `owner`, and the owner must say in its key `storage` where."
---

# Scope

Every owned model, on MongoDB in a field of the document, and on SQL databases in a column. The relation says nothing about storage. `owner` is only the name of the model, without a namespace, because the owner always stands in the same namespace

# Presented in

* [Glossary](../../../design/glossary.md)
* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
