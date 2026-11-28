---
changes:
  - id: paradedb-own-repository
    summary: |
      `@prisma/orm-extension-paradedb` is no longer published from the Prisma ORM repository. It moves to its own repository, `prisma/orm-extension-paradedb`, which will publish it with version numbers of its own. Until that repository publishes, no new version of it comes out, and this release has none. An installed version keeps working with the Prisma release it was published with. An application that lists it stays on that release until a version of it that accepts a later release is published.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-extension-paradedb"'
---

# The ParadeDB extension is published from its own repository

## `paradedb-own-repository`

`@prisma/orm-extension-paradedb` is no longer published from the Prisma ORM repository. It moves to its own repository, [`prisma/orm-extension-paradedb`](https://github.com/prisma/orm-extension-paradedb), which will publish it with version numbers of its own.

Until that repository publishes, no new version of the package comes out. This release has none. The version an application has installed keeps working with the Prisma release it was published with, and nothing in its contract, its migrations or its queries changes.

If the application's `package.json` lists `@prisma/orm-extension-paradedb`, do not move that entry to this release's version: no such version exists. The package lists the other Prisma packages at the release it was published with, so the application stays on that release. Stop the upgrade before this step and tell the user that a version of `@prisma/orm-extension-paradedb` that accepts this release has not been published yet. Once one is, the upgrade flow's pre-flight finds it, as it does for any extension with its own version numbers.
