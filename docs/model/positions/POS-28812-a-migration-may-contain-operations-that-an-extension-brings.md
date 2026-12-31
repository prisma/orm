---
type: Position
description: "A migration may contain operations that an extension brings, under the same rules as all others."
---

# Scope

Every migration, the application's included, and every extension. The operations have a class and are written to `ops.json`. They have checks before and after, with the same exceptions as other operations: where the effect can't be checked reliably, the check afterwards can be weaker or missing, and a change of data whose author leaves out the query `check` has no checks at all

# Presented in

* [Extensions](../../design/subjects/extensions.md)
* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
