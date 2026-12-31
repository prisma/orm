---
type: Position
description: "If a query is aborted by its `AbortSignal`, it must fail for the application at the next moment at which the runtime looks at the signal."
x-follows-from: [POS-23267]
---

# Scope

Every query to which a signal was given. On SQL databases, these moments are before any work, while the hook `beforeEncode` is working, while codecs convert values, and between two rows. On MongoDB, they are before any work, while `beforeEncode` is working, and while codecs convert the parameters. While the runtime waits for the database, it doesn't look, so an `execute` that was already sent still gives its result

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
