---
type: Position
description: "If a finding has the severity `error`, the exit code must not be `0`."
x-follows-from: [POS-49472]
---

# Scope

Every command. If there are only warnings, it may be `0`, as with `migration status`

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
