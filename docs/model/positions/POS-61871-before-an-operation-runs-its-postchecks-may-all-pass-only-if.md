---
type: Position
description: "Before an operation runs, its postchecks may all pass only if its full effect is already there."
x-follows-from: [POS-49675]
---

# Scope

Every operation on every target, because the runner skips an operation that has postchecks, if they all pass beforehand. Where the full effect can't be checked, POS-870560 says what the author has to do

# Presented in

* [Running a migration](../../design/subjects/migrations/running.md)
