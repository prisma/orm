---
type: Position
description: "A command should claim an exit code of its own only for an outcome on which a script would act differently."
---

# Scope

Exit codes from `4` to `99`, which stand for something that the command was asked to look for and has found. Such a finding never gives `2`. A command that couldn't do its work exits with `2`, a bug in Prisma ORM gives `1`, a question that the user declines or cancels `3`, and a signal `130` or `143`

# Presented in

* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
