---
type: Position
description: "What the commands need from a target must implement an interface, as a property of the target descriptor or in the adapter for the commands, and nothing may have to be registered elsewhere."
---

# Scope

Every target. The framework defines the interfaces for migrations, for reading and writing contracts and for checking a schema, and these are properties of the target descriptor. The family defines the interface for reading the structure of a database and for its contract signature, and the adapter for the commands implements it

# Presented in

* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
