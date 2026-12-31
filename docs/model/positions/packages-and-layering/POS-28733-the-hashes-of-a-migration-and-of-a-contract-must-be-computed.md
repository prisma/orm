---
type: Position
description: "The hashes of a migration and of a contract must be computed from canonical JSON, and never from the form that the objects have in memory."
x-follows-from: [POS-44222]
---

# Scope

Migrations and contracts, because the objects can differ from one version of Node.js to the next. The hash of a migration covers `ops.json` and the metadata in `migration.json`, without `formatVersion` and the hash itself. Each hash of a contract covers one section, such as `storage` in the normal form of its family, also if the contract is a value that `defineContract` returns

# Presented in

* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
