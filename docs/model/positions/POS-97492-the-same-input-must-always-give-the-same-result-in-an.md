---
type: Position
description: "The same input must always give the same result in an extension."
x-follows-from: [POS-17300]
---

# Scope

What an extension does while a contract is emitted, a migration is planned or a query is written. Otherwise the same models could give two contracts, and the same query two statements. A function that generates an id is meant to give different values

# Presented in

* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
