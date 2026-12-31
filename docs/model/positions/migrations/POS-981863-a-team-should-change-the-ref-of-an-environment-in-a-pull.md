---
type: Position
description: "A team should change the ref of an environment in a pull request, so that the review also covers what the next deploy will do to the database."
x-follows-from: [POS-24573]
---

# Scope

Every ref that names the contract for a deploy, such as `production`. The ref `db` is another matter, because commands keep it up to date. No command enforces it

# Presented in

* [Migrations](../../../design/subjects/migrations.md)
* [Refs](../../../design/subjects/migrations/refs.md)
