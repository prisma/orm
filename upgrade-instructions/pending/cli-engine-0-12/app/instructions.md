---
changes:
  - id: engine-pin-moves-to-0-12-0
    summary: |
      The toolchain now requires `@prisma/cli-engine@0.12.0` (up from 0.11.0). A project that depends on `@prisma/cli-engine` itself must move to `0.12.0`.
    detection:
      glob: "**/{package.json,pnpm-workspace.yaml}"
      matches:
        - '"@prisma/cli-engine":\s*"[^"]*(?<![\d.])0\.(?:\d|1[01])(?!\d)'
        - '[''"]?@prisma/cli-engine[''"]?:\s*[''"]?(?:[\^~]|[<>]=?\s*)?0\.(?:\d|1[01])(?!\d)'
---

## `engine-pin-moves-to-0-12-0`

For every file matched by `detection`, change the `@prisma/cli-engine` version (`0.11.0` or any earlier 0.x) to `0.12.0` and reinstall. Projects assembled by the `prisma` CLI resolve the engine automatically.
