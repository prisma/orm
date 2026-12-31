---
type: Position
description: "A facade that is to support `orm init` must describe what a new project needs, in the default export of its entry point `init`."
x-follows-from: [POS-36316]
---

# Scope

Every facade that can create a client, whoever has written it. Supporting `orm init` isn't an obligation: without this description, the command stops, and the user can still write the config by hand

# Presented in

* [Glossary](../../design/glossary.md)
* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
* [Adding a database](../../design/subjects/databases/adding-a-database.md)
