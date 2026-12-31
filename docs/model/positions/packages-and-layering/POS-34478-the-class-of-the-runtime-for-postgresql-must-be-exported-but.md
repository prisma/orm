---
type: Position
description: "The class of the runtime for PostgreSQL must be exported, but only so that an extension in another package can extend it, and never to be used as a type."
x-follows-from: [POS-42903]
---

# Scope

PostgreSQL. The extension for Supabase extends it

# Presented in

* [Writing an extension](../../../design/subjects/extensions/writing-an-extension.md)
* [Structures that recur in the code](../../../design/subjects/packages-and-layering/recurring-structures.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
