---
type: Position
description: "A database older than the oldest supported version must always be refused."
x-follows-from: [POS-24456]
---

# Scope

`db sign`, `db init`, `db update`, `db migrate` and `db verify`, on SQL databases, whatever the contract requires. `db migrate --dry-run` and `db verify --signature-only` don't check the version, and neither does a client

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [Capabilities](../../../design/subjects/databases/capabilities.md)
* [Supported platforms](../../../design/subjects/supported-platforms.md)
