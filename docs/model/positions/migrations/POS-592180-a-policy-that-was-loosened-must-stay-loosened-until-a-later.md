---
type: Position
description: "A policy that was loosened must stay loosened until a later run with `--permit-policy-change` tightens it."
x-follows-from: [POS-96283]
---

# Scope

Every target. A database doesn't return to its earlier policy after the run for which it was loosened.

# Presented in

* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
