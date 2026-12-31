---
type: Position
description: "Importing a published package must have no side effects."
x-serves: [PRI-522734]
---

# Scope

Every published package, so that a bundler can leave out what isn't needed. The one exception is the entry point `/control` of a target, which sets the fallback for `Temporal`, and with it every entry point that imports it, such as `/config` and `/control` of a facade

# Presented in

* [Principles](../../../design/principles.md)
* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
