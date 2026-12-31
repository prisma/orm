---
type: Position
description: "If a command still needs the user's consent, it must fail with `--yes`, even in a terminal."
x-follows-from: [POS-23148]
---

# Scope

`migration plan` if no flag answers a question about a loss of data, `db update` if none answers one about a loss or a change of access, and commands with a single thing at stake if `--confirm` is missing. A dry run asks nothing, so it doesn't fail for this

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [The commands for migrations](../../../design/subjects/migrations/commands.md)
* [Refs](../../../design/subjects/migrations/refs.md)
