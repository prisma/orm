# @prisma/orm-framework

The target-agnostic core of Prisma 8: the contract model, the component/registry system, and the authoring surface that emitted contracts and application code reach at runtime.

> **Maturity level: Generally Available.** From release 8.0, no later 8.x release breaks code that uses this package. Until release 8.0 it is published as `8.0.0-rc.N`, like every Prisma 8 package, and any of those versions may contain breaking changes. See the [versioning and support policy](https://www.prisma.io/docs/versioning-and-support#maturity-levels).

Every application lists this package beside its database package (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-mongo`). The database package requires it as a peer dependency and says which versions it accepts, and `prisma orm init` writes the line for you. Application code imports from the database package, not from this package. Extension authors and decomposed installs (applications replacing part of the default wiring) import it directly.

## Entrypoints

Each subpath namespace consolidates one internal framework module; a bare namespace import (e.g. `@prisma/orm-framework/contract`) aggregates that module's full surface, and deeper paths (e.g. `@prisma/orm-framework/contract/hashing`) select individual modules.

| Namespace | Surface |
| --- | --- |
| `/contract` | contract types, validation, hashing, domain resolution |
| `/components` | component descriptors, control stack, registries, codecs |
| `/contract-authoring` | authoring-time contract construction |
| `/psl-parser`, `/psl-printer` | PSL parsing, formatting, printing |
| `/config` | configuration types and validation |
| `/errors` | control, execution, and migration error types |
| `/ids`, `/operations`, `/ts-render`, `/utils/*` | identifiers, operation model, TypeScript rendering, shared utilities |
| `/type-implementations/*` | value logic that more than one target's codecs, data types and `now()` generators share |
| `/target-package-config/*` | what a database package uses to restate its components' type declarations with its own module |

## Holding contract hashes fixed

Prisma records a contract's storage, profile and execution hashes in files and databases, and the rules that compute them do not change within a major version. A family or target built outside this repository can check that its own contracts keep their hashes: save a few emitted `contract.json` files, write down their hashes, and call `assertContractHashes` from a test with the family's normal form of `storage`. The storage hash covers the contract's `storage`, the profile hash its `requiredCapabilities` and the execution hash its `execution`. Neither the target nor the family is in a hash. A SQL target passes the SQL family's `normalizeSqlStorage`, as below. It throws a `CONTRACT.HASH_MISMATCH` error naming each contract and hash that differs; the hashes the files store are ignored. The test holds only what its saved contracts contain, so they must hold every field the family's normal form leaves out or orders, once written out and once absent.

```ts
import { readFileSync } from 'node:fs';
import { normalizeSqlStorage } from '@prisma/orm-family-sql/contract/normal-form';
import { assertContractHashes } from '@prisma/orm-framework/contract/hashing';

const contract = JSON.parse(readFileSync(new URL('fixtures/users.json', import.meta.url), 'utf8'));

assertContractHashes({
  contracts: [{ name: 'users', contract, storageHash: '…', profileHash: '…', executionHash: '…' }],
  normalizeStorage: normalizeSqlStorage,
});
```

A family outside the SQL family passes its own normal form the same way.

Only a family names fields to leave out; every field of an entry kind that a target or an extension pack defines is hashed exactly as given. So an author who defines an entry kind gives each field one form: make it required, or have the constructor always write the default out, or always leave the field out when its value is the default. A value written out and the same value left out otherwise give two storage hashes, which cannot be fixed within the major.

## Responsibilities

Everything runtime and authoring code needs independently of a concrete database: contract representation and validation, component wiring, PSL handling, and shared utilities. No database drivers, no build tooling (that is `@prisma/orm-toolchain`).
