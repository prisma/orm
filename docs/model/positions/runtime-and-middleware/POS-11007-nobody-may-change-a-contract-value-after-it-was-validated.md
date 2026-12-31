---
type: Position
description: "Nobody may change a contract value after it was validated, nor the JSON from which it was made."
x-follows-from: [POS-36205]
---

# Scope

Every contract value that is given to a client, and the JSON that was passed to `contractFromJson`, because a client that is created later doesn't validate them again

# Presented in

* [Creating and closing a client](../../../design/subjects/runtime-and-middleware/client.md)
