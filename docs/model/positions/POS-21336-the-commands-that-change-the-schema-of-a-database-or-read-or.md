---
type: Position
description: "The commands that change the schema of a database, or read or write its contract signature or its ledger, should not connect through a service that answers queries from a cache."
x-follows-from: [POS-84180]
---

# Scope

`db migrate`, also with `--dry-run`, `db init`, `db update`, `db sign`, `db verify`, `migration status` and `migration log`, wherever they run, for example not through Hyperdrive. With an old answer about which migrations have been applied, one could be applied twice or be left out. A pooler that caches nothing isn't meant, and neither are the queries of an application

# Presented in

* [Running a migration](../../design/subjects/migrations/running.md)
* [Supported platforms](../../design/subjects/supported-platforms.md)
