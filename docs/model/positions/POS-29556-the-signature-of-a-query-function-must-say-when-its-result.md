---
type: Position
description: "The signature of a query function must say when its result can be `null`."
x-follows-from: [POS-33972]
---

# Scope

Every query function that a target or an extension adds on SQL databases. If the result is `null` only when an argument is, the last two overloads have the same codec: first the one for arguments that can't be `null`, and directly after it, as the last, the one for all others. Other overloads can stand before them, but the ORM client keeps only the last four. It also loses type parameters, so the signature uses overloads instead. The exception are the numeric operations of the targets, whose signatures the ORM client rebuilds. If the result can be `null` even when no argument is, one signature is enough. If it depends on something else, such as whether a text search covers a single column that can be `null`, the overloads tell these cases apart

# Presented in

* [Writing an extension](../../design/subjects/extensions/writing-an-extension.md)
