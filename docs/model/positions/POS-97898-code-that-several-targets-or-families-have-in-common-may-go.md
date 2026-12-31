---
type: Position
description: "Code that several targets or families have in common may go into the framework only if each of them fills it in, such as an interface or a base class."
x-follows-from: [POS-910639]
---

# Scope

What families and targets have in common. The framework also has code of its own that serves all databases, and others may use it, for example the commands, the code that writes a contract to its files, the calls of middleware, the parser for the Prisma Schema Language, and the basic helpers in its lowest layer

# Presented in

* [Packages and layering](../../design/subjects/packages-and-layering.md)
