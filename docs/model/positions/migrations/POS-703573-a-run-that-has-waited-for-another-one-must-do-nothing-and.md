---
type: Position
description: "A run that has waited for another one must do nothing and succeed if the signature now names its target, and must fail if it names any other contract than the one at which the run was to start."
x-follows-from: [POS-32592, POS-72669]
---

# Scope

Every database with a lock, so not MongoDB. The exceptions are a migration that changes only data and the first migration of a new application: the contract at the start doesn't show there that the work is done, so the second run runs the operations again (POS-524753). A run fails even if the other contract lies on its path. Whoever starts it again gets a path from where the database is now

# Presented in

* [Running a migration](../../../design/subjects/migrations/running.md)
