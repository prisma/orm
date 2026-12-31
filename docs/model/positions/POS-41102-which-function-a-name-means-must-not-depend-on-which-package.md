---
type: Position
description: "Which function a name means must not depend on which package an application had first, but on whether the name was Prisma's in release 8.0."
x-follows-from: [POS-19707, POS-59886]
---

# Scope

Calls through `fns` whose first argument is a plain value, on SQL databases. So such a call can change without an error if an application adds an extension with the same name later

# Presented in

* [Extensions](../../design/subjects/extensions.md)
* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
