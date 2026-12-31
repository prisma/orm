---
type: Position
description: "A statement outside of a transaction must be finalized as committed if it succeeded, and as unknown if it failed or the caller stopped reading its rows."
x-follows-from: [ASM-855388, POS-27225]
---

# Scope

Every such statement on every database, whatever the reason for the failure, also if the statement was never sent

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
