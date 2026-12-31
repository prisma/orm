---
type: Position
description: "Whoever wants to know whether a data change of the application is missing in a database has to run `db migrate --dry-run` with the ref of the environment, because `db verify` doesn't notice it."
x-follows-from: [POS-55587, POS-342409]
---

# Scope

The application's contract space, on every target. Its contract lists no data invariants. The ref does, and `db verify` isn't told which ref applies

# Presented in

* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
