---
changes:
  - id: transaction-needs-driver-capabilities
    summary: |
      On MySQL, MariaDB and SQLite, `transaction()` now needs the contract to require `conn.interactiveTransactions`, as it already did on PostgreSQL. A contract whose list includes the database's capabilities but not the driver's, such as `capabilities { +sqlite3_38 }`, now gets a type error on `transaction()` and, when called, `ORM.CAPABILITY_MISSING`. Add the driver's list: `+mysqlDriver`, `+mariadbDriver` or `+sqliteDriver` in the `capabilities` block, or `...mysqlDriver`, `...mariadbDriver` or `...sqliteDriver` in `requiredCapabilities`.
    detection:
      glob: "**/*.{prisma,psl,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?![\s\S]*(?:(?:mysql|mariadb|sqlite)Driver(?![\w$])|conn\.interactiveTransactions))[\s\S]*capabilities[ \t]*\{[^}]*\+(?:mysql|mariadb|sqlite)\d+_\d+(?![\w$])'
        - '(?<![\s\S])(?![\s\S]*(?:(?:mysql|mariadb|sqlite)Driver(?![\w$])|conn\.interactiveTransactions))[\s\S]*requiredCapabilities[\s\S]*?(?:mysql|mariadb|sqlite)\d+_\d+(?![\w$])'
  - id: transaction-needs-a-contract-type-that-requires-it
    summary: |
      On MySQL, MariaDB and SQLite, as on PostgreSQL, `transaction()` is now a type error for a client whose contract type does not name `conn.interactiveTransactions`, even when its `contract.json` requires it. A contract typed wide, such as `Contract<SqlStorage>`, a type built from it, a contract made by a test helper, or `contractFromJson` given a broad type argument, names no capability. Type it with the emitted `Contract` type from `contract.d.ts`, or, for a contract built by hand, intersect its type with one whose `requiredCapabilities` lists the keys the contract requires, `conn.interactiveTransactions` among them.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?:Contract<SqlStorage>|(?<![\w$])SqlContract(?![\w$])|[cC]ontractFromJson<(?!Contract>)|(?<![\w$])createContract(?![\w$]))'
---

## `transaction-needs-driver-capabilities`

For every file matched by `detection` that lists the capabilities of a MySQL, MariaDB or SQLite contract, and does not already list `conn.interactiveTransactions`, add the driver's list beside the database's list, then run `prisma contract emit`:

- In a Prisma schema's `capabilities` block, add `+mysqlDriver` after `+mysql8_4`, `+mariadbDriver` after `+mariadb10_11`, or `+sqliteDriver` after `+sqlite3_38`.
- In `requiredCapabilities`, in `defineContract` or in the config's `contract: { path, requiredCapabilities }` entry, add `...mysqlDriver`, `...mariadbDriver` or `...sqliteDriver`, and add that name to the file's import from the same module as the database's list (`@prisma/orm-mysql/contract-builder` or `@prisma/orm-mysql/config`, and the same for MariaDB and SQLite).

Then:

1. Commit what `prisma contract emit` writes, including the migration snapshot of the current contract if it rewrote one.
2. Deploy the new code to each environment.
3. Sign each database that existed before the deploy once, after the new code is live against it, with `prisma db sign --no-advance-ref`, because its signature records the old list. If the database's change policy refuses it, run the same command with `--force`; ask the user before running `--force` against production. `db migrate` signs for the new list only when it applies a migration, so a deploy that runs `db migrate` still needs this one `db sign`.

A list that writes its keys out without a version list, such as a `capabilities` block of `db.` keys alone, is not matched by `detection`. If it lacks `conn.interactiveTransactions`, the type-check in `transaction-needs-a-contract-type-that-requires-it` and the run-time refusal report it; add the key or the driver's list there too.

Code that never calls `transaction()` is not affected; the driver's list is still what `prisma orm init` writes.

## `transaction-needs-a-contract-type-that-requires-it`

Type-check the project, including its tests, and fix every error whose message names `` `transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions` ``. The files `detection` matches are only a hint: the contract's type is often written in one file, such as a helper that builds the client, and `transaction()` called in another, so follow each error to where the contract is typed:

- If the contract comes from an emitted `contract.json`, give `contractFromJson` the emitted type: `contractFromJson<Contract>(contractJson)`, with `import type { Contract } from './contract.d'` (the path of the emitted `contract.d.ts`). Its list names `conn.interactiveTransactions` once the source lists the driver's capabilities (see `transaction-needs-driver-capabilities`).
- If the contract is built by hand or by a helper, and its `requiredCapabilities` includes `'conn.interactiveTransactions'`, intersect its type with one that names the keys it requires:

  ```ts
  import type { SqlStorage } from '@prisma/orm-family-sql/contract/types';
  import type { Contract } from '@prisma/orm-sqlite/contract-builder';
  import type { InteractiveTransactionsCapability } from '@prisma/orm-sqlite/runtime';

  type TransactionalContract = Contract<SqlStorage> & {
    readonly requiredCapabilities: readonly (InteractiveTransactionsCapability | 'db.returning')[];
  };
  ```

  List in the union every key the contract requires, as in `'db.returning'` here: a list typed with `conn.interactiveTransactions` alone would refuse the contract's other keys.

  `InteractiveTransactionsCapability` is exported from `@prisma/orm-postgres/runtime`, `@prisma/orm-mysql/runtime`, `@prisma/orm-mariadb/runtime` and `@prisma/orm-sqlite/runtime`; use the one for the database the client is for, and import `Contract` from that database's `/contract-builder` entry. Type the contract value as `TransactionalContract`, or pass it as the type argument where the contract is read, such as `contractFromJson<TransactionalContract>(json)`.

Leave a contract that does not require `conn.interactiveTransactions` as it is: its `transaction()` call is refused at run time too, and needs the change above instead.
