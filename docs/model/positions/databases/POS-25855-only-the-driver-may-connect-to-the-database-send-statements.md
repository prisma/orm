---
type: Position
description: "Only the driver may connect to the database, send statements, and begin, commit or roll back transactions."
---

# Scope

Every target. An application may give the driver a pool or a client of the database library that it has created itself, if this driver accepts one. Others can hold a connection, such as the runtime, an extension that extends it, or an application with `db.runtime().connection()`. But it is always one that the driver has given out, and everything that is sent on it goes through the driver. There are two exceptions: on MongoDB, the adapter for the commands works directly with the `Db` that the driver holds, and `prisma orm init --probe-db` reads the version of the server through a connection of its own

# Presented in

* [Glossary](../../../design/glossary.md)
* [Databases](../../../design/subjects/databases.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Supported platforms](../../../design/subjects/supported-platforms.md)
