---
type: Position
description: "The kind of an activity that a package has defined must contain a hyphen, and one that the runtime has defined must not."
---

# Scope

Every activity. The kinds of the runtime are `statement` and `transaction` so far, and a later release can add others. A package that breaks this gets an error, from TypeScript and at run time

# Presented in

* [Glossary](../../../design/glossary.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
