---
changes:
  - id: engine-pin-moves-to-0-11-0
    summary: |
      The toolchain now peers `@prisma/cli-engine@0.11.0` (up from 0.10.4). An extension package that depends on `@prisma/cli-engine` for its tests or tooling must move to `0.11.0`.
    detection:
      glob: "**/{package.json,pnpm-workspace.yaml}"
      matches:
        - '"@prisma/cli-engine":\s*"[^"]*(?<![\d.])0\.(?:\d|10)(?!\d)'
        - '[''"]?@prisma/cli-engine[''"]?:\s*[''"]?(?:[\^~]|[<>]=?\s*)?0\.(?:\d|10)(?!\d)'
---

## `engine-pin-moves-to-0-11-0`

For every file matched by `detection`, change the `@prisma/cli-engine` version (`0.10.4` or any earlier 0.x) to `0.11.0` and reinstall.
