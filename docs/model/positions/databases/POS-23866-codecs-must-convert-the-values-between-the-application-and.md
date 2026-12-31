---
type: Position
description: "Codecs must convert the values between the application and the database, in both directions."
x-follows-from: [ASM-623346]
---

# Scope

Every query on SQL databases, and on MongoDB the ORM client, the parameters of prepared statements, and those results of the query builder whose fields come unchanged from the contract. A computed field, and a row after a stage that reshapes it, such as `group`, reach the application as MongoDB's driver gives them, and so does the result of a raw command. Values that are written directly into MongoDB's query builder or a raw command are sent as they are, unless the author wraps them in a `MongoParamRef` with a codec. On SQL databases, a result column without a codec, such as some computed ones, reaches the application as the driver gives it, on PostgreSQL as the database's text

# Presented in

* [Glossary](../../../design/glossary.md)
* [Databases](../../../design/subjects/databases.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Types and values](../../../design/subjects/types-and-values.md)
