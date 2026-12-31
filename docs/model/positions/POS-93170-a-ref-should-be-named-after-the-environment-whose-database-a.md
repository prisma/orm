---
type: Position
description: "A ref should be named after the environment whose database a deploy migrates to its contract."
x-follows-from: [POS-24573]
---

# Scope

Every ref that users create. No command enforces it. The names `db`, for the development database, and `head`, which the tools keep, are exceptions

# Presented in

* [Glossary](../../design/glossary.md)
* [Refs](../../design/subjects/migrations/refs.md)
