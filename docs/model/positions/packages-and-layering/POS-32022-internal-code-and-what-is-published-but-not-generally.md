---
type: Position
description: "Internal code, and what is published but not Generally Available, must be changed outright, without a layer that keeps the old form alive."
---

# Scope

All code that isn't published, and every published API below Generally Available. Of the latter, only two kinds of names are kept until the next major version. The first is the old name of a function, a type or another API that moves up a level, unless a function then has other parameters or returns something else (POS-99804). The second is every name on the list in `packages/9-public/kept-level-names.json`, on which Prisma's own extensions or library integrations rely (POS-54583)

# Presented in

* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
