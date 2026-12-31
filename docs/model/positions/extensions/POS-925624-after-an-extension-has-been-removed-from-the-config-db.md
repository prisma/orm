---
type: Position
description: "After an extension has been removed from the config, `db update` must plan to drop its tables, like any others that no contract lists."
x-follows-from: [POS-10944]
---

# Scope

Every extension that has created tables, once the models and queries of the application no longer use it. `db update` asks before the loss, unless the data protection policy of the database permits it without a question or forbids it. The removal alone, `contract emit` and `db migrate` leave the tables. On PostgreSQL, `db update` also leaves tables in a schema that neither the application's present contract nor the one in its signature lists

# Presented in

* [Extensions](../../../design/subjects/extensions.md)
