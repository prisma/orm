---
type: Position
description: "A function that returns its error must give a result with `ok`, and with the `value` if it has succeeded or the error as `failure` if not."
---

# Scope

Every function that returns its expected errors, such as the handlers of the commands, the runner that executes migrations, functions inside a package that return a result, and `migrate`, `dbInit`, `dbUpdate` and `dbSign` of the control client. The JSON document of a command has `result` and `error` instead

# Presented in

* [Errors](../../../design/subjects/errors.md)
