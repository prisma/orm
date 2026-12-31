---
type: Position
description: "What isn't Generally Available yet must show it in the version of its package or in its name, and not by a switch in the core."
---

# Scope

Every package that is published from Prisma ORM's repository, and everything that such a package exports, such as a function, a method, an option or a type, for example `preview_search`. A member of something that shows a lower level in its name, such as a method of a class `Ea_Session`, has at most that level and needs no level word of its own. An entry point and a capability have the level of their package. A flag, an environment variable and an error code belong to the command or function that uses them. How a command shows its level is decided in the design of the `prisma` tool. The version of a development build, such as `8.4.0-dev.1`, shows no level. For packages that somebody else publishes, it is a recommendation

# Presented in

* [Glossary](../../design/glossary.md)
* [Extensions](../../design/subjects/extensions.md)
* [Prisma ORM's npm packages](../../design/subjects/packages-and-layering/npm-packages.md)
