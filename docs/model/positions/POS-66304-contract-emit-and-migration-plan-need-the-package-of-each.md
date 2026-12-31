---
type: Position
description: "`contract emit` and `migration plan` need the package of each extension, and so does the application that runs queries with what the extension adds."
---

# Scope

Every extension that the contract uses. Running planned migrations with `db migrate` and verifying a database with `db verify` don't need it

# Presented in

* [Contract spaces](../../design/subjects/migrations/contract-spaces.md)
