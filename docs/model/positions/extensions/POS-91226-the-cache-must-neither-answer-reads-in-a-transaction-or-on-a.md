---
type: Position
description: "The cache must neither answer reads in a transaction or on a connection that somebody holds, nor store their results."
x-follows-from: [POS-66069, POS-85036]
---

# Scope

Every read, also an annotated one

# Presented in

* [Glossary](../../../design/glossary.md)
* [The extension for Supabase](../../../design/subjects/extensions/supabase.md)
* [Runtime and middleware](../../../design/subjects/runtime-and-middleware.md)
* [Extending the runtime](../../../design/subjects/runtime-and-middleware/extending.md)
* [The cache](../../../design/subjects/runtime-and-middleware/the-cache.md)
* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
