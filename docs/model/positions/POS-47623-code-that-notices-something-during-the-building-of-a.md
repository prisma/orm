---
type: Position
description: "Code that notices something during the building of a contract must hand over a finished warning, and not print it."
x-follows-from: [POS-86497]
---

# Scope

Every warning while a contract is built: an `AuthoringWarning` with a code (`code`), the full text for a single object (`message`), a short name for this object (`item`), and a sentence that is true of every object with this problem (`summary`). If nobody collects the warnings, the code gives its warning at once. Not for a warning that comes from reading the source, which is reported for each place, with the file and the line

# Presented in

* [Writing an error or a warning](../../design/subjects/errors/writing-errors.md)
