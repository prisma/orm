---
type: Position
description: "In the interface of a family, an action must use primitives, and never another action."
---

# Scope

Actions stand for what a user wants, such as verifying a database, and report on it. Primitives only return data. If the action of `db migrate` called that of `db verify`, one request of the user would be reported as two

# Presented in

* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Adding a family of databases](../../../design/subjects/databases/adding-a-family.md)
