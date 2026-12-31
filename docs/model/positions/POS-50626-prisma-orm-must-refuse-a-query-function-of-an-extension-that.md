---
type: Position
description: "Prisma ORM must refuse a query function of an extension that has the name of one of its own functions in release 8.0, or a name that every object or promise in JavaScript has."
x-follows-from: [POS-37567]
---

# Scope

Extensions for SQL databases. The names are those of the built-in functions, of the methods of a field, and of the functions and aggregates of all SQL targets in release 8.0, so `ilike` is refused on SQLite, too. The names of a SQL target that came later, or from somebody else, are refused only for the same type. The names in Prisma's own extensions, such as `cosineDistance`, aren't refused. An aggregate may have the name of one of the target's, such as `sum`, if it is for another type of input. The refusal comes when a command loads the config and when the client starts

# Presented in

* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
