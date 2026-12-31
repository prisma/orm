---
type: Position
description: "The error of a failed run must report what has happened, and the command line must write the advice from these facts alone, and never from an error code that only one database has."
x-follows-from: [POS-70472, POS-819448]
---

# Scope

Every runner, on every target. The facts are, for example, which operation failed, how many rows were in the way, and whether the database was changed. Whoever adds a failure to a runner has to add the facts that the advice needs

# Presented in

* [Errors](../../../design/subjects/errors.md)
* [The planner and the runner](../../../design/subjects/migrations/planner-and-runner.md)
