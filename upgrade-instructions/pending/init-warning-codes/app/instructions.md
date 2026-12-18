---
changes:
  - id: init-warnings-have-own-codes
    summary: |
      Each warning `prisma orm init` reports now has a code of its own, such as `CLI.INIT_ENV_FILE_KEPT` or `CLI.INIT_PNPM_CATALOG_OVERRIDE`, in place of the shared `CLI.INIT_WARNING`, which is gone. Code that picks init's warnings out of the `diagnostics` of its `--json` envelope by `CLI.INIT_WARNING` must pick them by severity, or by the new codes it cares about.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,sh,bash,yml,yaml}"
      matches:
        - 'CLI\.INIT_WARNING\b'
---

## `init-warnings-have-own-codes`

For every file matched by `detection`, find code that reads `CLI.INIT_WARNING` from the `diagnostics` of `prisma orm init --json`.

- To take every warning, as before, select the diagnostics whose `severity` is `"warn"`.
- To react to one warning, compare with its own code. The [error reference](https://www.prisma.io/docs/orm/reference/error-reference) lists each one; they all begin `CLI.INIT_`. For example, `.env` left untouched is `CLI.INIT_ENV_FILE_KEPT`, and a pnpm catalog that pins a package init installs is `CLI.INIT_PNPM_CATALOG_OVERRIDE`.

```ts
// before
const warnings = envelope.diagnostics.filter((d) => d.code === 'CLI.INIT_WARNING');
// after
const warnings = envelope.diagnostics.filter((d) => d.severity === 'warn');
```
