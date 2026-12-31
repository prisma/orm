---
type: Position
description: "If a migration changes both the contract and the data, the team should add the id of the change of data to the refs that need it, because a path without this migration may lead to the same contract."
x-follows-from: [POS-30677]
---

# Scope

Every target. With the id in the ref, a deploy takes the path with the change, or refuses if there is none (POS-30677)

# Presented in

* [Planning a migration](../../../design/subjects/migrations/planning.md)
