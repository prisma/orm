---
type: Position
description: "A family must read every stored contract through `convertContractDocument`, which checks the version of its format and converts an earlier one to the newest."
x-follows-from: [POS-23366]
---

# Scope

Every family, because the framework doesn't check whether it does so. The contracts that it writes get `NEWEST_CONTRACT_FORMAT_VERSION`. If it catches errors while it reads a file, it throws those again that `isFormatVersionError` recognizes, so that the user sees this refusal itself

# Presented in

* [Adding a family of databases](../../design/subjects/databases/adding-a-family.md)
