---
type: Position
description: "Whoever reviews a changed ref has to look up which migrations lead to the new contract, because the hash alone says little."
x-follows-from: [POS-61292, POS-981863]
---

# Scope

Every ref of an environment. `migration ref list` and `migration graph`, compared with the main branch, show the migrations. What will really run depends on the database, and a dry run shows it

# Presented in

* [Refs](../../../design/subjects/migrations/refs.md)
