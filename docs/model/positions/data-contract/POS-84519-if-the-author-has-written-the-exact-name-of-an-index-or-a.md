---
type: Position
description: "If the author has written the exact name of an index or a check with `map:`, `db verify` must also compare its SQL text."
x-follows-from: [POS-12536]
---

# Scope

Indexes and check constraints on SQL databases, such as an index that exists already, because the name says nothing about the content. On PostgreSQL, this works for a text that `contract infer` has taken from the database. One that the author has written by hand is reported as different although nothing has changed, because PostgreSQL has rewritten it: then the author uses `name:` instead of `map:`, and `contract emit` warns of this

# Presented in

* [Glossary](../../../design/glossary.md)
* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
