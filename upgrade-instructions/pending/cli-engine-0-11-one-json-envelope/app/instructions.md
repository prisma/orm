---
changes:
  - id: engine-pin-moves-to-0-11-0
    summary: |
      The toolchain now requires `@prisma/cli-engine@0.11.0` (up from 0.10.4). A project that depends on `@prisma/cli-engine` itself must move to `0.11.0`.
    detection:
      glob: "**/{package.json,pnpm-workspace.yaml}"
      matches:
        - '"@prisma/cli-engine":\s*"[^"]*(?<![\d.])0\.(?:\d|10)(?!\d)'
        - '[''"]?@prisma/cli-engine[''"]?:\s*[''"]?(?:[\^~]|[<>]=?\s*)?0\.(?:\d|10)(?!\d)'
  - id: json-output-is-one-envelope
    summary: |
      Under `--json`, a Prisma ORM command now prints exactly one JSON envelope on stdout: no event lines and no `{ "kind": "result", "envelope": … }` wrapper. A script that read `.envelope.result` or `.envelope.error` from the last line reads `.result` or `.error` from the whole output.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap,json,sh,bash,yml,yaml}"
      matches:
        - '\.envelope\??\.(?:result|error|ok|exitCode|diagnostics|nextActions|commandId)\b'
        - 'kind\s*===?\s*[''"]result[''"]'
        - '"kind":\s*"result"'
        - 'kind:\s*[''"]result[''"]'
  - id: error-links-move-to-prisma-io
    summary: |
      The `docsUrl` of a Prisma ORM error is now `https://www.prisma.io/docs/orm/reference/error-reference/<CODE>`. It was `https://docs.prisma.io/docs/orm/v8/reference/error-reference#<CODE>` or `…/error-reference/<CODE>`. Code or snapshots that match the old address must use the new one.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap,json,sh,bash,yml,yaml,md}"
      matches:
        - 'docs\.prisma\.io/docs/orm/v8/reference/error-reference'
---

## `engine-pin-moves-to-0-11-0`

For every file matched by `detection`, change the `@prisma/cli-engine` version (`0.10.4` or any earlier 0.x) to `0.11.0` and reinstall. Projects assembled by the `prisma` CLI resolve the engine automatically.

## `json-output-is-one-envelope`

Before, `--json` printed one JSON value per line: events as the command ran, then a last line `{ "kind": "result", "commandId": …, "timestamp": …, "envelope": { … } }`. Now stdout holds only the envelope, on one line:

```json
{"formatVersion":1,"ok":true,"commandId":"migration.status","exitCode":0,"result":{…},"diagnostics":[],"nextActions":[]}
```

- `formatVersion` (now `1`) is new and is in every envelope. `exitCode` (the process's exit code), which only a successful envelope carried, is now in an error envelope too.
- `ok: true` carries `result`; `ok: false` carries `error`, one diagnostic with `code`, `summary` and the rest.
- `--quiet` and `--verbose` no longer change what `--json` prints.
- Messages and warnings that came as event lines are no longer printed under `--json`; the ones a script needs are diagnostics in the envelope (see `orm-command-results`).

For every file matched by `detection`, read the envelope from the whole of stdout instead of from the last line or a `result` event:

- `JSON.parse(lines.at(-1)).envelope.result` becomes `JSON.parse(stdout).result`.
- A loop or `find` over lines for `kind === "result"` becomes `JSON.parse(stdout)`.
- `jq '.envelope.result'` becomes `jq '.result'`, and `jq '.envelope.error.code'` becomes `jq '.error.code'`.
- A test that runs a command in-process with `createTestCli` from `@prisma/cli-engine/testing` reads `run.envelope` instead of the `result` event in `run.json`.

Parse stdout alone. Human text and notices go to stderr, so code that joins stdout and stderr before parsing must keep only the lines of stdout.

## `error-links-move-to-prisma-io`

For every file matched by `detection`, replace `https://docs.prisma.io/docs/orm/v8/reference/error-reference#<CODE>` and `https://docs.prisma.io/docs/orm/v8/reference/error-reference/<CODE>` with `https://www.prisma.io/docs/orm/reference/error-reference/<CODE>`. The code is the last part of the path, never a `#` fragment. The new address leads to the code's entry on the error reference page.
