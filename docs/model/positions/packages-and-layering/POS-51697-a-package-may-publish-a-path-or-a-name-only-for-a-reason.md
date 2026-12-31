---
type: Position
description: "A package may publish a path or a name only for a reason, usually because something outside it uses it."
x-follows-from: [POS-43790]
---

# Scope

Every published package that is Generally Available, because the name is then promised until the next major version. The reasons are a file that Prisma ORM has written, an application or the documentation for users, another published package or product of ours, and a type in the signature of a published name. An error message that tells users to call a name counts as documentation. Upgrade guides, release notes and the tests of example applications don't count. Also published are types with which users annotate their own code, unless they can write the same with other published types, all members of a set from which users choose if one member has a reason, and, with `ea_` in front, names that only an unfinished package of ours uses. Names that only stand together in a module are no such set, and neither are codec ids

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
