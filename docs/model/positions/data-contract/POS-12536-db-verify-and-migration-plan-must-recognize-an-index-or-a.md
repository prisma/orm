---
type: Position
description: "`db verify` and `migration plan` must recognize an index or a check constraint by its name, which ends in a hash of its content."
x-follows-from: [ASM-105543]
---

# Scope

Indexes and check constraints on SQL databases. For an index, the columns, the type, the options and whether it is unique are compared, too. A name that the author has written with `map:` has no hash

# Presented in

* [Glossary](../../../design/glossary.md)
* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
