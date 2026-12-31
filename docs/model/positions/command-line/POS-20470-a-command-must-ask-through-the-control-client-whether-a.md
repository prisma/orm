---
type: Position
description: "A command must ask through the control client whether a family has an optional ability, and not look for it itself."
x-follows-from: [POS-22999]
---

# Scope

Every optional ability of a family. The one exception is storing contracts in the database: it depends on the target as well, and some operations look for it without the client

# Presented in

* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
