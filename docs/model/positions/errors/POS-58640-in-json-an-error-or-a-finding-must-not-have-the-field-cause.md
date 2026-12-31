---
type: Position
description: "In JSON, an error or a finding must not have the field `cause` with the original error."
x-follows-from: [POS-691736]
---

# Scope

Every error, finding and warning that a command prints with `--json`. The original error is meant for the program in which it came up, and for its log. The `meta` of a code may have an entry named `cause` if the error reference lists it

# Presented in

* [The fields of an error](../../../design/subjects/errors/fields.md)
