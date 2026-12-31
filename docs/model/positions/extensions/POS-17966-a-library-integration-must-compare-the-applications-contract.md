---
type: Position
description: "A library integration must compare the application's contract with the models and fields that the library needs as this application has configured it, and report what doesn't fit."
x-follows-from: [ASM-625994, POS-15032, POS-35368]
---

# Scope

Every library integration, wherever the library gives it an opportunity to run the check. It reports missing models and fields, fields of the wrong type, and fields that are optional or required where the library can't work with that. The tests of the integration have to show that it works, too, because the types inside it are loose

# Presented in

* [Library integrations](../../../design/subjects/extensions/connecting-another-library.md)
