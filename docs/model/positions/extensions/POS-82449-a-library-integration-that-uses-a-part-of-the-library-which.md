---
type: Position
description: "A library integration that uses a part of the library which the library calls internal must accept only a narrow range of the library's versions, and be tested with the lowest of them and the newest one against which it was built."
---

# Scope

Every such integration, because such a part can change in any release. It uses the part only where the library provides it, so that without it only this one function is lost. It accepts further versions only when its tests have passed with them

# Presented in

* [Library integrations](../../../design/subjects/extensions/connecting-another-library.md)
