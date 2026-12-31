---
type: Position
description: "Every target for a SQL database must supply the function `databaseCapabilitiesNotProvided`, and its runner must make the same check before it changes anything."
x-follows-from: [POS-88275]
---

# Scope

The function is optional in the interface, but without it, the commands couldn't refuse a server that lacks a required capability. If the two checks don't agree, `db sign` can refuse a contract that the runner accepts

# Presented in

* [Adding a database](../../design/subjects/databases/adding-a-database.md)
