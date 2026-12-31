---
type: Position
description: "A run must fail with `MIGRATION.CONCURRENT_CHANGE`, and never override the change, if another process has changed the policies since they were checked."
---

# Scope

Every target. A target with a lock compares them under the lock before it changes the first contract space. MongoDB has none, so it compares them before and again after its writes, and reports the change without being able to prevent it. The runner compares them again for this (POS-675846)

# Presented in

* [Running a migration](../../../design/subjects/migrations/running.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
