---
type: Position
description: "`migration ref invariant add` must refuse an id that no migration on disk provides, and leave the file as it is."
x-follows-from: [POS-30677]
---

# Scope

Every ref of the application. A migration provides an id once its `migration.ts` has been run

# Presented in

* [Glossary](../../design/glossary.md)
* [Refs](../../design/subjects/migrations/refs.md)
