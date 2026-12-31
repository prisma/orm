---
type: Position
description: "If a function, a type or another API moves up a maturity level, its old name must keep working until the next major version, marked as deprecated."
x-follows-from: [POS-32022]
---

# Scope

Every API below Generally Available whose name shows its level, such as `ea_search` or the type `Ea_Search`. If a function then has other parameters or returns something else, the old name is removed in the same release, unless it is on the list in `packages/9-public/kept-level-names.json`: a name on this list keeps working until the next major version in every case

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
