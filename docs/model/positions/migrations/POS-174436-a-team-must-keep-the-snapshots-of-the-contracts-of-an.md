---
type: Position
description: "A team must keep the snapshots of the contracts of an extension that it has removed, because without them the commands don't remove the extension's signature, `db init` and `db update` refuse, and `db verify` fails."
x-follows-from: [POS-31289]
---

# Scope

Every project that has removed an extension with a contract of its own. With the snapshot, the next command that writes signatures removes the signature, and until then `db verify` passes

# Presented in

* [Contract spaces](../../../design/subjects/migrations/contract-spaces.md)
