---
type: Position
description: "Reading a `BigInt` or a `Decimal` field, and counting and adding integers, must give all digits or report an error, and never round."
---

# Scope

Reading on every database, and counting and adding in the query builder and the ORM client on SQL databases. Elsewhere, digits can be lost: `avg` of integers is a rounded `number`, a `Float` has limited precision, and numbers inside a JSON document become a JavaScript `number`

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
