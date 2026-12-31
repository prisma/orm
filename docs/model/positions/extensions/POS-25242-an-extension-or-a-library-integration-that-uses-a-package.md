---
type: Position
description: "An extension or a library integration that uses a package which isn't Generally Available must accept this package only within one minor version."
x-follows-from: [POS-54583, POS-256224]
---

# Scope

Every extension and library integration that Prisma publishes, except a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. The range names the level, such as `~8.3.0-ea.0`, because `~8.3.0` accepts no version with such a suffix. For packages that are Generally Available, its range stays wide, because it may use an unfinished function of such a package only if the function is on a list that Prisma keeps. Within a major version, names are only added to this list, and those on it keep working. For those of others, all of this is a recommendation, except the list: if they use an unfinished function in a package that is Generally Available, the range for this package should be one such as `~8.3.0`, which still accepts 8.3.1

# Presented in

* [Library integrations](../../../design/subjects/extensions/connecting-another-library.md)
* [Publishing an extension](../../../design/subjects/extensions/publishing-an-extension.md)
* [Prisma ORM's npm packages](../../../design/subjects/packages-and-layering/npm-packages.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
