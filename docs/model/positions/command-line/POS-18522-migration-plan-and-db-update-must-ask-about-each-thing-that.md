---
type: Position
description: "`migration plan` and `db update` must ask about each thing that would be lost and for which no flag has answered."
---

# Scope

Every run of `migration plan`, and of `db update` on a database with the level `with-consent` for `dataLoss`, which is the default. There is a question for each model or variant, each field, also of a value object, each enum value, and each thing in the database that no model describes. The models of a namespace that the contract no longer has can be answered together. Under the level `permitted`, `db update` doesn't ask, and under `forbidden` it refuses. A dry run asks nothing, and only lists the questions

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
