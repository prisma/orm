---
type: Position
description: "A command must have a single form of result, to which a flag may add fields."
---

# Scope

The `result` of every command with `--json`. A flag can also leave out fields for what the command then doesn't do, such as `signature` with `db verify --schema-only`. No flag replaces the form by another one

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
