---
type: Position
description: "Before the first report of an installation, the command must print a notice that says that usage is reported, where to read what and why, and how to switch it off."
x-follows-from: [POS-93952]
---

# Scope

Every command that reports, also `orm init`. If the number of the installation can't be stored, no report is sent, and the notice appears again with the next command. It also appears again if the number was deleted. Whoever has run `prisma telemetry enable` before the first report gets no notice, because this has stored a number already. The command doesn't check that anybody has seen it

# Presented in

* [Command line](../../../design/subjects/command-line.md)
* [Telemetry](../../../design/subjects/command-line/telemetry.md)
