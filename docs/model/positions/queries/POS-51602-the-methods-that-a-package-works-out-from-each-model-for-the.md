---
type: Position
description: "The methods that a package works out from each model for the ORM client must stand under `using`."
---

# Scope

Methods that a package adds to collections on SQL databases, such as a search for each full-text index. An aggregate that an extension adds doesn't stand there, but in `aggregate(…)`, and inside `include` directly on the collection, as in `readings.median('value')`

# Presented in

* [Extensions](../../../design/subjects/extensions.md)
* [Writing an extension](../../../design/subjects/extensions/writing-an-extension.md)
* [The ORM client](../../../design/subjects/queries/orm-client.md)
