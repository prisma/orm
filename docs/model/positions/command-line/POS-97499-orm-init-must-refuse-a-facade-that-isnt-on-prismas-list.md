---
type: Position
description: "`orm init` must refuse a facade that isn't on Prisma's list unless its package has the keyword `prisma-orm-extension`."
---

# Scope

Every facade that isn't on the list, before it is installed. If the package is there already, the command reads the keywords of the installed copy. The keyword protects from a mistake and not from an attack, because every package can state it. Without the keyword, a user can still install the facade and write the config by hand

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Setting up a project](../../../design/subjects/command-line/setting-up-a-project.md)
* [Adding a database](../../../design/subjects/databases/adding-a-database.md)
* [Adding a family of databases](../../../design/subjects/databases/adding-a-family.md)
