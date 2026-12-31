---
type: Position
description: "In a deploy, `db verify` has to run without an option, because each option of the comparison is right only in a special case."
x-follows-from: [POS-60521, POS-66590]
---

# Scope

Every target. `--strict` is right where nothing may exist that no contract lists, `--schema-only` if one knows that the signature is missing or names another contract, and `--signature-only` if one accepts that changes by hand go unnoticed

# Presented in

* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
