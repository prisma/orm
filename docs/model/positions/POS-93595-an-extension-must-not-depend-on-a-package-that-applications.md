---
type: Position
description: "An extension must not depend on a package that applications import for their database, such as `@prisma/orm-postgres`."
x-follows-from: [POS-31174, POS-34478]
---

# Scope

Every extension, because others can publish such a package, too, and the extension should work with each. The exception is an extension that extends the client or the runtime of such a package, as the one for Supabase does: it names this package as a peer dependency, and works only with it. On PostgreSQL, this is `@prisma/orm-postgres`, because the extension extends a class of this package

# Presented in

* [Publishing an extension](../../design/subjects/extensions/publishing-an-extension.md)
* [Prisma ORM's npm packages](../../design/subjects/packages-and-layering/npm-packages.md)
* [Extending the runtime](../../design/subjects/runtime-and-middleware/extending.md)
