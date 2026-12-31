---
type: Position
description: "The query builder for MongoDB must write one command, which starts from one MongoDB collection: a read, a write, or both at once."
---

# Scope

Every query in the query builder for MongoDB, which is called `db.query`. A read is an aggregation pipeline. A read can take in documents from other collections, as the stage `lookup` does, or store its result in one, as `merge` and `out` do

# Presented in

* [Glossary](../../../design/glossary.md)
* [Queries](../../../design/subjects/queries.md)
* [Queries on MongoDB](../../../design/subjects/queries/mongodb.md)
