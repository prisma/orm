---
type: Position
description: "Each hash of a contract must be computed from one section of the file: the storage hash of `storage`, the profile hash of the required capabilities, and the execution hash of `execution`."
---

# Scope

Every contract. One without the section `execution` has no execution hash, and nothing compares this hash. No hash covers anything else, such as `domain`, `meta`, `_generated`, `extensions`, `formatVersion`, the family or the target

# Presented in

* [Glossary](../../../design/glossary.md)
* [Data contract](../../../design/subjects/data-contract.md)
* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
