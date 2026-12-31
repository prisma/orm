---
type: Position
description: "Each exception to the rule that only facades export names of other packages must stand with its reason in `packages/9-public/re-export-exceptions.json`, and CI must refuse others."
x-follows-from: [POS-45406]
---

# Scope

Every published package that isn't a facade. `NonExhaustive` and `FutureCase` in extensions need no entry, and neither do names of libraries from others

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
