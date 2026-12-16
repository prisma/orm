---
changes:
  - id: engine-pin-moves-to-0-12-1
    summary: |
      The toolchain now peers `@prisma/cli-engine@0.12.1` (up from 0.11.0, or 0.12.0 in a development build). An extension package that depends on `@prisma/cli-engine` for its tests or tooling must move to `0.12.1`.
    detection:
      glob: "**/{package.json,pnpm-workspace.yaml}"
      matches:
        - '"@prisma/cli-engine":\s*"[^"]*(?<![\d.])0\.(?:(?:\d|1[01])(?!\d)|12\.0(?![\d.]))'
        - '[''"]?@prisma/cli-engine[''"]?:\s*[''"]?(?:[\^~]|[<>]=?\s*)?0\.(?:(?:\d|1[01])(?!\d)|12\.0(?![\d.]))'
---

## `engine-pin-moves-to-0-12-1`

For every file matched by `detection`, change the `@prisma/cli-engine` version (`0.12.0`, `0.11.0` or any earlier 0.x) to `0.12.1` and reinstall. A test fake that implements the engine's `PackageOperations` interface itself needs the new `installDependencies` method; a fake package-manager runner passed to `createTestCli` needs nothing.
