---
type: Position
description: "Every change of a contract that needs a migration must change the storage hash."
x-follows-from: [POS-62493]
---

# Scope

Every change of the section `storage`, such as another name for a field of a value object. A migration that changes only data has the same contract at both ends

# Presented in

* [Data contract](../../design/subjects/data-contract.md)
* [Migrations](../../design/subjects/migrations.md)
