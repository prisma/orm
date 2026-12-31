---
type: Position
description: "The contract must store integers of 64 bits and decimals as text, dates and times in ISO 8601, and bytes as base64."
---

# Scope

Defaults and other values in a contract for PostgreSQL. A `timestamptz` is stored in UTC, smaller integers are JSON numbers, and a JSON document stands there as it is. MySQL stores bytes as hexadecimal text

# Presented in

* [Types and values](../../../design/subjects/types-and-values.md)
* [How a default is written and stored](../../../design/subjects/types-and-values/values-in-the-contract.md)
