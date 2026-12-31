---
type: Position
description: "A filter that may be missing must be written so that whoever reads the query sees it, with `with`."
x-serves: [PRI-318604]
x-follows-from: [POS-585516]
---

# Scope

Optional filters in the ORM client. A single one is a condition in the function that `with` runs, and on SQL databases, several at once can be written with `optionalFilters`

# Presented in

* [The ORM client](../../../design/subjects/queries/orm-client.md)
