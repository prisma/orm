---
type: Position
description: "Whoever has changed the development database with `--db` has to run the same command again with `--advance-ref db`, and without the statements of the first run, such as `--rename`."
x-follows-from: [POS-32735, POS-51277, POS-74593]
---

# Scope

`db init`, `db update` and `db migrate`. As long as the contract is the same, the second run only sets the ref

# Presented in

* [Refs](../../../design/subjects/migrations/refs.md)
