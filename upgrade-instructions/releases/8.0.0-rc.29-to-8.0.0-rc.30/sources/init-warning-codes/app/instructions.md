---
changes:
  - id: init-warnings-have-own-codes
    summary: |
      Each warning and note `prisma orm init` reports now has a code of its own, such as `CLI.INIT_ENV_FILE_KEPT`, `CLI.INIT_PNPM_CATALOG_OVERRIDE` or `CLI.INIT_TSCONFIG_UPDATED`, in place of the shared `CLI.INIT_WARNING` and `CLI.INIT_NOTE`, which are gone. A warning about a situation init also reports as an error carries that error's code: `CLI.INIT_PROBE_FAILED`, `CLI.INIT_PRISMA7_CONFIG_COLLISION` or `CLI.INIT_PRISMA7_CONFIG_UNREADABLE`. Code that picks init's warnings or notes out of the `diagnostics` of its `--json` envelope by the shared codes must pick them by severity, or by the new codes it cares about.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,json,sh,bash,yml,yaml}"
      matches:
        - 'CLI\.INIT_(?:WARNING|NOTE)\b'
---

## `init-warnings-have-own-codes`

For every file matched by `detection`, find code that reads `CLI.INIT_WARNING` or `CLI.INIT_NOTE` from the `diagnostics` of `prisma orm init --json`.

- To take every warning, as before, select the diagnostics whose `severity` is `"warn"`; to take every note, those whose `severity` is `"info"`.
- To react to one warning, compare with its own code. The [error reference](https://www.prisma.io/docs/orm/reference/error-reference) lists each one; they all begin `CLI.INIT_`. For example, `.env` left untouched is `CLI.INIT_ENV_FILE_KEPT`, a pnpm catalog that pins a package init installs is `CLI.INIT_PNPM_CATALOG_OVERRIDE`, a probe that could not tell the server version is `CLI.INIT_PROBE_FAILED` with `severity` `"warn"`, and the note that init merged `tsconfig.json` is `CLI.INIT_TSCONFIG_UPDATED`.

```ts
// before
const warnings = envelope.diagnostics.filter((d) => d.code === 'CLI.INIT_WARNING');
// after
const warnings = envelope.diagnostics.filter((d) => d.severity === 'warn');
```
