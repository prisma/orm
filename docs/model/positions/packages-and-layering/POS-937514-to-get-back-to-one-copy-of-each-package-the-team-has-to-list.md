---
type: Position
description: "To get back to one copy of each package, the team has to list every package of Prisma ORM that the facade or an extension requires in the application's own `package.json`, bring all of them and `prisma` to releases that fit together, and install again."
x-follows-from: [POS-13140, POS-42555]
---

# Scope

Every application with a second copy, unless this is a `prisma` that is installed globally: then it is enough to run the application's own. If a package stays at another version, something holds it there, such as an override or the lockfile, and has to be removed first

# Presented in

* [Prisma ORM's npm packages](../../../design/subjects/packages-and-layering/npm-packages.md)
