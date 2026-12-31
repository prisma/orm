---
type: Position
description: "Each family must have a list of entries that mean the same as no entry, and never write them, so that the same meaning gives the same text in `contract.json`."
x-follows-from: [POS-62493]
---

# Scope

Every contract. For SQL, these are for example `"many": false` and `onDelete` with the value `noAction`, but not `"unique": false` of an index. The exception is what the family doesn't understand, such as an option of an index

# Presented in

* [The contents of contract.json](../../../design/subjects/data-contract/contract-json.md)
* [Adding a family of databases](../../../design/subjects/databases/adding-a-family.md)
