---
type: Position
description: "The commands must contain no code for a family or a database, and call what the packages in the config bring."
x-follows-from: [POS-19607]
---

# Scope

Every command. So their code imports nothing from a family, a target or the runtime. `orm init`, which runs before there is a config, calls the facade that the user has named. Only two lists name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Packages and layering](../../../design/subjects/packages-and-layering.md)
* [Where the code of Prisma ORM is](../../../design/subjects/packages-and-layering/where-the-code-stands.md)
