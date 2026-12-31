---
type: Position
description: "`orm init` must contain nothing that differs by database, and get it from the facade of the database."
x-follows-from: [POS-11368, POS-651776]
---

# Scope

The contract source to begin with, `db.ts`, the example of an environment file, the text of the short reference, the drivers and the check of the server's version. The one exception is Prisma's list of facades, which has what the command needs to know before the installation, such as the name of a facade and its drivers

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Setting up a project](../../../design/subjects/command-line/setting-up-a-project.md)
