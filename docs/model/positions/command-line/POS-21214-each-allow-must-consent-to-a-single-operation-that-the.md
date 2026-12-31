---
type: Position
description: "Each `--allow` must consent to a single operation that the setting `accessWidening` covers, on the model that it names."
---

# Scope

`db update`, the only command that takes this flag. If two such operations concern one model, the flag is needed twice

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
