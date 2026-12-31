---
type: Position
description: "No command may have a flag that consents to whatever may be at stake, such as a `--force`."
x-follows-from: [POS-56725]
---

# Scope

Every command. `db sign` has a flag `--force`, but it consents to no loss. The control client can be told in advance to accept every loss

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
