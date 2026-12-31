---
type: Position
description: "An extension must not replace anything that Prisma ORM or another extension already has."
---

# Scope

Every extension, because adding a package could otherwise change what existing queries mean. An extension can add new names. It can also bring an existing aggregate or generator function for its own types, as the one for pgvector brings `avg` and `sum` for vectors. Two extensions may have a query function of the same name for different types. The name of a query function that a SQL target has in release 8.0 is refused for every type. A built-in function, or a method of a field or of the ORM client, that Prisma ORM has added after release 8.0 isn't protected in this way: if an extension uses its name, the extension's is called

# Presented in

* [Extensions](../../design/subjects/extensions.md)
* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
