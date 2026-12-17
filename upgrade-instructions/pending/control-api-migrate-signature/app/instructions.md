---
changes:
  - id: control-api-migrate-signature
    summary: |
      The control API's `migrate` result (`MigrateSuccess`, from `@prisma/orm-toolchain/cli/control-api`) names the application space's signature after the run `signature: { storageHash }`, as its own `perSpace[].signature` and the `--json` result of `db migrate` do. It was `signatureHash`. Code that reads it must read `signature.storageHash`.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"
      matches:
        - '(?:\.migrate\(|MigrateSuccess)[\s\S]*\bsignatureHash\b'
---

## `control-api-migrate-signature`

For every file matched by `detection` that reads the value a successful `migrate` call of the control client returns (`ControlClient.migrate`, whose success is `MigrateSuccess`), replace the field `signatureHash` with `signature.storageHash`:

- a property read, `result.signatureHash`, becomes `result.signature.storageHash`;
- a destructuring, `const { signatureHash } = result`, becomes `const { signature: { storageHash: signatureHash } } = result`;
- an object written in the shape of a `MigrateSuccess`, such as a test double, writes `signature: { storageHash: <hash> }` in place of `signatureHash: <hash>`.

Leave every other `signatureHash` as it is: the name is common, and this change renames only the field of the `migrate` result. The `--json` result of `prisma db migrate` already wrote `signature: { storageHash }` and does not change.
