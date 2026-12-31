---
type: Position
description: "A program must not count the entries of `diagnostics` to count the problems, because one entry can stand for several."
x-follows-from: [POS-14500]
---

# Scope

Every command with `--json`. `db verify`, for example, has one entry for each contract space whose schema doesn't satisfy its contract

# Presented in

* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
