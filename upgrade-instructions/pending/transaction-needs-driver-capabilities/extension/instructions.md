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
  - id: transaction-needs-a-contract-type-that-requires-it
    summary: |
      On MySQL, MariaDB and SQLite, as on PostgreSQL, `transaction()` is now a type error for a client whose contract type does not name `conn.interactiveTransactions`, even when its `contract.json` requires it. A contract typed wide, such as `Contract<SqlStorage>`, a type built from it, a contract made by a test helper, or `contractFromJson` given a broad type argument, names no capability. Type it with the emitted `Contract` type from `contract.d.ts`, or, for a contract built by hand, intersect its type with `{ readonly requiredCapabilities: readonly InteractiveTransactionsCapability[] }`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*\.transaction\()[\s\S]*(?:Contract<SqlStorage>|contractFromJson<(?:Contract<|SqlContract\b)|\bcreateContract\b)'
---

## `transaction-needs-driver-capabilities`

For every file matched by `detection` that lists the capabilities of a MySQL, MariaDB or SQLite contract in an extension, its example projects or its test projects, add the driver's list beside the database's list, then run `prisma contract emit`:

- In a Prisma schema's `capabilities` block, add `+mysqlDriver` after `+mysql8_4`, `+mariadbDriver` after `+mariadb10_11`, or `+sqliteDriver` after `+sqlite3_38`.
- In `requiredCapabilities`, in `defineContract` or in the config's `contract: { path, requiredCapabilities }` entry, add `...mysqlDriver`, `...mariadbDriver` or `...sqliteDriver`, and add that name to the file's import from the same module as the database's list (`@prisma/orm-mysql/contract-builder` or `@prisma/orm-mysql/config`, and the same for MariaDB and SQLite).

If the database is already signed, run `prisma db sign` after emitting, because the list is part of what the signature records.

Code that never calls `transaction()` is not affected; the driver's list is still what `prisma orm init` writes.

## `transaction-needs-a-contract-type-that-requires-it`

For every file matched by `detection` in an extension, its example projects or its test projects that calls `transaction()` on a MySQL, MariaDB, SQLite or PostgreSQL client whose contract is typed wide, and that now fails to type-check with a property named `` `transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions` ``:

- If the contract comes from an emitted `contract.json`, give `contractFromJson` the emitted type: `contractFromJson<Contract>(contractJson)`, with `import type { Contract } from './contract.d'` (the path of the emitted `contract.d.ts`). Its list names `conn.interactiveTransactions` once the source lists the driver's capabilities (see `transaction-needs-driver-capabilities`).
- If the contract is built by hand or by a helper, and its `requiredCapabilities` includes `'conn.interactiveTransactions'`, intersect its type with one that names the capability:

  ```ts
  import type { InteractiveTransactionsCapability } from '@prisma/orm-sqlite/runtime';

  type TransactionalContract = Contract<SqlStorage> & {
    readonly requiredCapabilities: readonly InteractiveTransactionsCapability[];
  };
  ```

  `InteractiveTransactionsCapability` is exported from `@prisma/orm-postgres/runtime`, `@prisma/orm-mysql/runtime`, `@prisma/orm-mariadb/runtime` and `@prisma/orm-sqlite/runtime`; use the one for the database the client is for. Type the contract value as `TransactionalContract`, or pass it as the type argument where the contract is read, such as `contractFromJson<TransactionalContract>(json)`.

Leave a contract that does not require `conn.interactiveTransactions` as it is: its `transaction()` call is refused at run time too, and needs the change above instead.
