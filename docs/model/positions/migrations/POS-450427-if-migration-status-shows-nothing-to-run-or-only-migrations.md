---
type: Position
description: "If `migration status` shows nothing to run, or only migrations that are newer than the code, the team has to deploy the newer code, and not change the database."
x-follows-from: [POS-446435]
---

# Scope

Every database whose signature names another contract than the code. The code is then behind the database

# Presented in

* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
