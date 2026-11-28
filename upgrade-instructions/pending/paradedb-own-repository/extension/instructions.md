---
changes:
  - id: paradedb-own-repository
    summary: |
      `@prisma/orm-extension-paradedb` is no longer published from the Prisma ORM repository. It moves to its own repository, `prisma/orm-extension-paradedb`, which will publish it with version numbers of its own. Until that repository publishes, no new version of it comes out, and this release has none. An extension that lists it stays on the Prisma release that its installed version was published with, until a version of it that accepts a later release is published.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-extension-paradedb"'
---

# The ParadeDB extension is published from its own repository

## `paradedb-own-repository`

`@prisma/orm-extension-paradedb` is no longer published from the Prisma ORM repository. It moves to its own repository, [`prisma/orm-extension-paradedb`](https://github.com/prisma/orm-extension-paradedb), which will publish it with version numbers of its own.

Until that repository publishes, no new version of the package comes out. This release has none. Its installed version keeps working with the Prisma release it was published with.

If your extension's `package.json` lists `@prisma/orm-extension-paradedb`, do not move that entry to this release's version: no such version exists. The package lists the other Prisma packages at the release it was published with, so your extension stays on that release. Stop the upgrade before this step and tell the user that a version of `@prisma/orm-extension-paradedb` that accepts this release has not been published yet. Once one is, choose it as the upgrade flow's section on `@prisma/orm-extension-paradedb` describes.
