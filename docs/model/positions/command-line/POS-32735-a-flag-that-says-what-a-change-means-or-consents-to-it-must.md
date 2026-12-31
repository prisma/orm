---
type: Position
description: "A flag that says what a change means, or consents to it, must count for one run only."
---

# Scope

`--delete`, `--rename`, `--convert`, `--backfill` and `--allow`. So a script that passes the same `--delete` or `--rename` again fails when the old name is gone

# Presented in

* [Glossary](../../../design/glossary.md)
* [What a script can rely on](../../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Planning a migration](../../../design/subjects/migrations/planning.md)
