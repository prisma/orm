---
type: Position
description: "A full target must provide every part that the framework and the SQL family ask of it, and a facade."
---

# Scope

Every SQL database that doesn't build on another target. The parts are types and codecs; the capabilities of each version, with `databaseCapabilitiesNotProvided`; a `ContractSerializer`, a `MigrationPlanner` with the operations, a `MigrationRunner`, a `SqlOperationsReader` for saved migrations and a `SchemaVerifier`; the tables that Prisma ORM keeps for itself, as `contractSpace`; an adapter for queries (`Adapter`) and one for the commands (`SqlControlAdapter`); a driver (`SqlDriver`), which may also pass on an `EXPLAIN`; the errors of the database in the common form; and tests of the exact statements and of the form of the `EXPLAIN`. POS-678947 lists the parts for migrations on every target

# Presented in

* [Databases](../../../design/subjects/databases.md)
* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
