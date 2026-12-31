---
type: Position
description: "If `orm init` can't read the keywords of a facade, it must say so and not install the package."
x-follows-from: [POS-97499]
---

# Scope

Every facade that isn't on Prisma's list, for example one in a private registry. The user installs the package first and runs the command again, which then reads the installed copy

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
