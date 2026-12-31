---
type: Position
description: "A team that deploys to staging first should plan with `--advance-ref staging`, and later promote the contract to production with `migration ref set production staging`."
x-follows-from: [POS-51225, POS-73218]
---

# Scope

Every project that has a ref for each of the two environments

# Presented in

* [Refs](../../../design/subjects/migrations/refs.md)
