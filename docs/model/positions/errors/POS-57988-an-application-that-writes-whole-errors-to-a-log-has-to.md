---
type: Position
description: "An application that writes whole errors to a log has to decide who may read them."
x-follows-from: [POS-24493]
---

# Scope

Every application. It isn't enough to remove `cause`, because stored values can also be in `message`, `why` and `detail`, and a short piece of one in `meta`

# Presented in

* [Errors](../../../design/subjects/errors.md)
