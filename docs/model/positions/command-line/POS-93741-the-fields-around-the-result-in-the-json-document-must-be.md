---
type: Position
description: "The fields around the result in the JSON document must be the same for all commands."
---

# Scope

Every command with `--json`: `formatVersion`, `ok`, `commandId`, `exitCode`, `result` or `error`, `diagnostics` and `nextActions`

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [The fields of an error](../../../design/subjects/errors/fields.md)
