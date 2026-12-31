---
type: Position
description: "A relation, a foreign key, or a field that holds a value object must refer to its target by its address as an object, and always state the namespace, also if it is the same one."
---

# Scope

Every such reference in `contract.json`. The entries of `roots`, `variants` and `base` refer in the same way. It is never a text such as `public.Order`. The one exception is the `owner` of a model that is stored inside another one: it is only a name, and always means the model in the same namespace

# Presented in

* [Glossary](../../../design/glossary.md)
* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
