---
type: Position
description: "An extension can't rely on being run by a hosted service: the service works from `contract.json`, and runs the code of an extension only if it has expressly decided to."
x-follows-from: [POS-50681]
---

# Scope

Every hosted service that works with the contracts of its customers, such as one that checks queries or schemas. An application that is deployed to a host runs its extensions as usual

# Presented in

* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
