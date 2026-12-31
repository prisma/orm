---
type: Position
description: "The method `<field>_nearest` of the extension for pgvector must return the records whose vector is nearest to the given one first, and may leave out records without a vector."
---

# Scope

Every field of the type `pgvector.Vector`, by the cosine distance. Records without a vector come last, or are left out if PostgreSQL uses the index

# Presented in

* [Extensions](../../../design/subjects/extensions.md)
