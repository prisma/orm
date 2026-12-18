---
changes:
  - id: transaction-needs-driver-capabilities
    summary: |
      On MySQL, MariaDB and SQLite, `transaction()` now needs the contract to require `conn.interactiveTransactions`, as it already did on PostgreSQL. A contract whose list includes the database's capabilities but not the driver's, such as `capabilities { +sqlite3_38 }`, now gets a type error on `transaction()` and, when called, `ORM.CAPABILITY_MISSING`. Add the driver's list: `+mysqlDriver`, `+mariadbDriver` or `+sqliteDriver` in the `capabilities` block, or `...mysqlDriver`, `...mariadbDriver` or `...sqliteDriver` in `requiredCapabilities`.
    detection:
      glob: "**/*.{prisma,psl,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?![\s\S]*(?:mysql|mariadb|sqlite)Driver(?![\w$]))[\s\S]*capabilities[ \t]*\{[^}]*\+(?:mysql|mariadb|sqlite)\d+_\d+(?![\w$])'
        - '(?<![\s\S])(?![\s\S]*(?:mysql|mariadb|sqlite)Driver(?![\w$]))[\s\S]*requiredCapabilities[\s\S]*?(?:mysql|mariadb|sqlite)\d+_\d+(?![\w$])'
---

## `transaction-needs-driver-capabilities`

For every file matched by `detection` that lists the capabilities of a MySQL, MariaDB or SQLite contract in an extension, its example projects or its test projects, add the driver's list beside the database's list, then run `prisma contract emit`:

- In a Prisma schema's `capabilities` block, add `+mysqlDriver` after `+mysql8_4`, `+mariadbDriver` after `+mariadb10_11`, or `+sqliteDriver` after `+sqlite3_38`.
- In `requiredCapabilities`, in `defineContract` or in the config's `contract: { path, requiredCapabilities }` entry, add `...mysqlDriver`, `...mariadbDriver` or `...sqliteDriver`, and add that name to the file's import from the same module as the database's list (`@prisma/orm-mysql/contract-builder` or `@prisma/orm-mysql/config`, and the same for MariaDB and SQLite).

If the database is already signed, run `prisma db sign` after emitting, because the list is part of what the signature records.

Code that never calls `transaction()` is not affected; the driver's list is still what `prisma orm init` writes.
