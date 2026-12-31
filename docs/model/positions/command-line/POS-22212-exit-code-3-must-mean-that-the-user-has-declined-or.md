---
type: Position
description: "Exit code `3` must mean that the user has declined or cancelled a question."
---

# Scope

Every command that asks, also if the user presses Ctrl+C at the question. If "no" is an answer with which the command goes on, as when `orm init` asks whether to keep a Prisma 7 schema, the question isn't declined

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Setting up a project](../../../design/subjects/command-line/setting-up-a-project.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
