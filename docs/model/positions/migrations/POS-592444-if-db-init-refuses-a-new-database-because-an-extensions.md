---
type: Position
description: "If `db init` refuses a new database because an extension's migration changes data, the database has to be built with `db migrate`."
x-follows-from: [POS-25785]
---

# Scope

Every target, if the application's migrations lead to its present contract. `db migrate` runs all migrations from the beginning, those of the extension and those of the application

# Presented in

* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
