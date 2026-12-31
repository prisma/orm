---
type: Position
description: "A script on a server or the start of a container that changes a database with the connection from the config has to pass `--no-advance-ref`, or name the database with `--db`."
x-follows-from: [POS-51767, POS-90780]
---

# Scope

`db init`, `db update` and `db migrate`, because the command line doesn't recognize such a run as CI, and would otherwise write the ref `db`

# Presented in

* [Refs](../../../design/subjects/migrations/refs.md)
