---
type: Position
description: "A codec must never rely on what the driver's library makes of a value."
x-follows-from: [POS-583907]
---

# Scope

Codecs for SQL databases, so that a driver can be exchanged. On PostgreSQL, a codec reads the text that the server prints, or bytes. On MongoDB, codecs read the BSON values that the driver gives

# Presented in

* [Glossary](../../../design/glossary.md)
* [Types and values](../../../design/subjects/types-and-values.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
