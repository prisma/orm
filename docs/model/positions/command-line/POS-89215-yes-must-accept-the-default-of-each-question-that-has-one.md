---
type: Position
description: "`--yes` must accept the default of each question that has one, and answer no other question."
x-follows-from: [POS-23148]
---

# Scope

Every command. If a question without a default is still open, the command fails with `--yes`, even in a terminal. A question about consent has no default. When `orm init` asks whether to keep a Prisma 7 schema, `--yes` counts as "no"

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
