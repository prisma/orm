---
type: Position
description: "Only `ok` may say whether an operation has succeeded, and no second word, such as `outcome: 'failed'`."
---

# Scope

Every operation that returns a result, and every command. The field `outcome` of a command whose job is a check says what the check has found, also if this is `failed`, as for `migration check`, while `ok` is `true`. In `db sign`, it says how each contract space has ended

# Presented in

* [Writing an error or a warning](../../design/subjects/errors/writing-errors.md)
