---
type: Position
description: "`db sign --force` signs a database whose change policy permits only migrations, and must override nothing else: it still checks that the database matches the contract, and changes no schema and no policy."
x-follows-from: [POS-86008]
---

# Scope

Every target

# Presented in

* [Writing a command](../../../design/subjects/command-line/writing-a-command.md)
* [The change policy and the data protection policy](../../../design/subjects/migrations/policies.md)
* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
* [ADR 320: Databases record a change policy and a data protection policy](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
