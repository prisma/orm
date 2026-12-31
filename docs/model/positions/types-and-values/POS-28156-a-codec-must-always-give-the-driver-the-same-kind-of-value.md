---
type: Position
description: "A codec must always give the driver the same kind of value, and not change it from value to value."
x-follows-from: [POS-583907]
---

# Scope

Codecs for SQL databases. It is usually text, or bytes, and for some types a number, a boolean or a `bigint`. `null` stays `null`. The codec of raw columns is an exception, because it passes each value on as it is

# Presented in

* [Adding a type](../../../design/subjects/types-and-values/adding-a-type.md)
