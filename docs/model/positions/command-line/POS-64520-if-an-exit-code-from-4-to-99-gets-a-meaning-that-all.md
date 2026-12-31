---
type: Position
description: "If an exit code from `4` to `99` gets a meaning that all commands share, every command that used the number for something else must get another one, and the release notes must announce it."
x-follows-from: [POS-73503]
---

# Scope

Every command. If this changes an exit code of a command that is Generally Available, because it used the number for something else or had another number for the same outcome, it is possible only in a new major version, because scripts rely on the old number

# Presented in

* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
