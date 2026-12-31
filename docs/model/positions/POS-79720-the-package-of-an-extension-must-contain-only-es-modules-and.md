---
type: Position
description: "The package of an extension must contain only ES modules, and have no CommonJS dependencies."
---

# Scope

Every extension, whoever publishes it. The exception is the library for the database, such as `pg`, which may be CommonJS: it is a peer dependency, and the application chooses it

# Presented in

* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
