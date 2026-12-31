---
type: Position
description: "The ORM client must give each variant of a model a collection of its own, with only the rows of this variant and the fields of both models."
---

# Scope

Every variant on SQL databases. `db.orm.public.Task.variant('bug')` gives the same collection as `db.orm.public.Bug`. On MongoDB, a variant is reached only through its base

# Presented in

* [Glossary](../../../design/glossary.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
