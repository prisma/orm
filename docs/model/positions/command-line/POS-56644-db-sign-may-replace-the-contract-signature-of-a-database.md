---
type: Position
description: "`db sign` may replace the contract signature of a database without asking, and its report must name the old one."
x-follows-from: [POS-26728]
---

# Scope

`db sign`, because it has checked before that the schema satisfies the contract. If the change policy of the database permits only migrations, it refuses unless `--force` is passed. This is an exception to the rule that something is replaced only with the user's consent

# Presented in

* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
