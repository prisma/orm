---
type: Position
description: "If the contract signature is missing or can't be read, the client must write one warning to its log and run the query, as for a signature that names another contract."
x-follows-from: [POS-20659]
---

# Scope

Every client on a SQL database, also if the server has answered the attempt to read it with an error. With the serverless client, each connection warns once. If the database can't be reached, the query fails instead, and nothing is logged

# Presented in

* [Runtime and middleware](../../design/subjects/runtime-and-middleware.md)
* [Creating and closing a client](../../design/subjects/runtime-and-middleware/client.md)
