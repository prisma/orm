---
type: Position
description: "A row-level security policy that the contract doesn't mention must count as a difference between the schema and the contract."
x-follows-from: [ASM-976095]
---

# Scope

PostgreSQL, on a table that the contract declares and whose control policy is `managed` or `tolerated`, with and without `--strict`. On an `external` table it is accepted, and on an `observed` one it is a warning, only with `--strict`

# Presented in

* [Verifying and signing a database](../../design/subjects/migrations/verifying.md)
