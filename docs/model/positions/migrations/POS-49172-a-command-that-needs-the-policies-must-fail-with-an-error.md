---
type: Position
description: "A command that needs the policies must fail with an error that names where they are recorded if they are invalid or may not be read."
---

# Scope

`CONTRACT.DATABASE_POLICIES_CORRUPT` for invalid ones and `CONTRACT.DATABASE_POLICIES_READ_FAILED` for unreadable ones, unless the driver has a `DRIVER` code of its own for the failure. `migration status` warns instead: always if they are invalid, and if they are unreadable, only if a finding or its advice needs them. If a read that it needs fails with a `DRIVER` code, it fails, too

# Presented in

* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
