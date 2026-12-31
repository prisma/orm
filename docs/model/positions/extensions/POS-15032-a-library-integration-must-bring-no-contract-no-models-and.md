---
type: Position
description: "A library integration must bring no contract, no models and no migrations of its own: the tables of the library are described by models in the application's contract."
x-follows-from: [ASM-625994, POS-35911]
---

# Scope

Every library integration, for two more reasons. The application's own models have relations to those of the library, which a client can follow only within one contract, and the library's tables change in the same migrations as the application's. The decision is to be looked at again for a library whose tables are the same in every application, and which the application never changes and never queries through its own client

# Presented in

* [Glossary](../../../design/glossary.md)
* [Extensions](../../../design/subjects/extensions.md)
* [Library integrations](../../../design/subjects/extensions/connecting-another-library.md)
