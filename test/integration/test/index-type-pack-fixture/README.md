# index-type-pack-fixture

A test-only Postgres extension pack. It is the framework's own example of two things an extension pack can contribute, so the framework's tests do not depend on a real extension for them:

- An index type, `fixture_am`, whose options must be exactly `{ key_column: string }`. It exercises the index-type registry ([ADR 210](../../../../docs/architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)): TypeScript narrowing of a pack's index types, the PSL `@@index(type: …, options: …)` path, option validation, and printing the index back as PSL.
- A query operation, `fixtureChain`, whose result has a method (`and`). It exercises the ORM keeping the methods of an operation's result.

No database has a `fixture_am` access method, so the pack's indexes are never applied.

## Why a test-tree fixture rather than a workspace package

For the same reason as [`contract-space-fixture`](../contract-space-fixture/README.md): the `extension-` package prefix under `packages/3-extensions/` is for real extensions, and a fixture there would look like one. The tests that use this pack only need a pack value to import, which does not need a package.
