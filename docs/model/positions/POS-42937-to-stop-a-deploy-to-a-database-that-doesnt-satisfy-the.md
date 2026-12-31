---
type: Position
description: "To stop a deploy to a database that doesn't satisfy the contract, a team must run `db verify`, because the runtime only warns."
x-follows-from: [POS-35519]
---

# Scope

Every team that wants a deploy to stop in this case. The runtime has no strict mode for it

# Presented in

* [Command line](../../design/subjects/command-line.md)
* [What a script can rely on](../../design/subjects/command-line/what-a-script-can-rely-on.md)
* [Data contract](../../design/subjects/data-contract.md)
* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
