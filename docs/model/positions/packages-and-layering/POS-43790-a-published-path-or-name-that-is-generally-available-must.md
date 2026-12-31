---
type: Position
description: "A published path or name that is Generally Available must not be removed, or changed so that code that uses it breaks, before the next major version."
---

# Scope

Every published package that is Generally Available. Names may be added at any time. Names that begin with `ea_`, `preview_` or `rc_`, or for a type or a class with `Ea_`, `Preview_` or `Rc_`, may change, except those on the list in `packages/9-public/kept-level-names.json` and old names that are kept after a function or another API has moved up a level. The versioning policy lists the kinds of change that are still allowed, such as a security fix

# Presented in

* [Glossary](../../../design/glossary.md)
* [What a published package contains](../../../design/subjects/packages-and-layering/published-packages.md)
