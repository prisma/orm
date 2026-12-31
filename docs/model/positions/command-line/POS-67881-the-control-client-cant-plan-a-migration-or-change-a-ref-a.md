---
type: Position
description: "The control client can't plan a migration or change a ref: a program needs the commands for this."
---

# Scope

The control client. The commands are `migration plan` and `migration new`, and for a ref `migration ref` and those that move one after they have run, such as `db migrate`. A person can also edit the policies in the file of a ref by hand

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
