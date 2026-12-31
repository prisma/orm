---
type: Position
description: "`orm init` must ask only once for consent to the changes that it makes to the Prisma 7 setup of a project."
x-follows-from: [POS-26728]
---

# Scope

Every run that keeps a Prisma 7 schema. The consent covers renaming the config, changing its import, pointing the scripts to Prisma 7's own command, and moving the packages of Prisma 7. The user types the name of the project's folder, or a script passes it with `--confirm`. The facade is installed before the question. The additions to the settings for TypeScript and Git and to `package.json` need no consent, as in every project

# Presented in

* [Setting up a project](../../design/subjects/command-line/setting-up-a-project.md)
