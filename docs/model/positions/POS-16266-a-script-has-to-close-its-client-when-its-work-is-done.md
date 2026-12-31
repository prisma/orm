---
type: Position
description: "A script has to close its client when its work is done, because its process otherwise goes on running."
---

# Scope

Programs that are meant to end, with a client that has opened its own connections, for example on PostgreSQL or MongoDB. `await using` at the top of the script does it, too. A server keeps its client open

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
