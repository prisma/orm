---
type: Position
description: "In a deploy, `db verify` should compare both the signature and the schema, so it runs without `--signature-only` and `--schema-only`."
x-follows-from: [POS-60521, POS-66590]
---

# Scope

Every target. `--schema-only` is right if one knows that the signature is missing or names another contract, and `--signature-only` if one accepts that changes by hand go unnoticed. `--strict` is right, also in a deploy, where nothing may exist that no contract lists

# Presented in

* [Verifying and signing a database](../../../design/subjects/migrations/verifying.md)
