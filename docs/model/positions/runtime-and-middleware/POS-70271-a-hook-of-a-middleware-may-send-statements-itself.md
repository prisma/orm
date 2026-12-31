---
type: Position
description: "A hook of a middleware may send statements itself."
---

# Scope

Every hook, except where it would wait for a connection (POS-53187) or a savepoint (POS-77400) that waits for it. Each such statement is an activity of its own, with its own hooks, so a hook that reacts to writes has to recognize those that it has sent itself

# Presented in

* [Writing a middleware](../../../design/subjects/runtime-and-middleware/writing-middleware.md)
