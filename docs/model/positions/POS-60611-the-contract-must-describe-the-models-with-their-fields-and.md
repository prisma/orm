---
type: Position
description: "The contract must describe the models with their fields and relations in the section `domain`, and separately what the database must have in the section `storage`."
x-follows-from: [POS-824628]
---

# Scope

Every contract. The key `storage` of each model names its table and columns, or on MongoDB its collection and the stored name of each field, and so connects the two. That of an owned model names no table or collection

# Presented in

* [Glossary](../../design/glossary.md)
* [Data contract](../../design/subjects/data-contract.md)
* [The contents of contract.json](../../design/subjects/data-contract/contract-json.md)
