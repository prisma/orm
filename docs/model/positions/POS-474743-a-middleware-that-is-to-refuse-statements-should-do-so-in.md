---
type: Position
description: "A middleware that is to refuse statements should do so in the hook `beforeEncode`."
x-follows-from: [POS-41385]
---

# Scope

Every middleware. The hook gets the finished statement with its parameters. It is called on each run of a prepared statement, and also if another middleware then answers the statement. If a whole call of the ORM client is answered, no statement is started, so the hook isn't called (POS-90082). Any other hook that runs before the statement is sent can refuse it, too, by throwing an error

# Presented in

* [Writing a middleware](../../design/subjects/runtime-and-middleware/writing-middleware.md)
