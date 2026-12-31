---
type: Position
description: "A command must write its report for people to standard error, and its data to standard output."
---

# Scope

Every command. The data are the data lines, or the whole document that a command such as `contract print` prints in their place, or with `--json` the JSON document. If both outputs go to the same terminal, the data lines are left out. Help and the version are data, too, if the user has requested them. Nothing else goes to standard output, and data never goes to standard error

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
