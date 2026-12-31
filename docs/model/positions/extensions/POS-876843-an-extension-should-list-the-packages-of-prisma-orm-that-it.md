---
type: Position
description: "An extension should list the packages of Prisma ORM that it uses under `devDependencies` as well, within the minor version of the first release with which it works, as with `~8.3.0`."
x-follows-from: [POS-48633]
---

# Scope

Every published extension, for its own build and tests. With `^8.3.0`, the package manager would install the newest release, and the author wouldn't notice if the extension used something that release 8.3 doesn't have yet. The author of a target does the same (POS-364631)

# Presented in

* [Publishing an extension](../../../design/subjects/extensions/publishing-an-extension.md)
