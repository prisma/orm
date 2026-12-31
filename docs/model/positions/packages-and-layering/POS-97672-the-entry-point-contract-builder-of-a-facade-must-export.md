---
type: Position
description: "The entry point `contract-builder` of a facade must export every type to which the result of its `defineContract` refers."
x-follows-from: [POS-85051]
---

# Scope

Every facade, also for types that a single contract doesn't use, such as those of all codecs of a SQL target. If an application builds declaration files, TypeScript can only name a type through a module that the contract file imports

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
