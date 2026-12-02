# #31243 fix(arktype-json): emit valid record types

Author: vjymisal0. Base: `main`. Opened 2026-11-28, last push 2026-11-29 (a merge of `main`). No reply from the team yet.

## What it changes

`renderArktypeJsonOutputType` rewrites ArkType's displayed expression so index signatures come out as TypeScript (`{ [string]: number }` becomes `{ [key: string]: number }`), using a regex and placeholder keys so that literal keys such as `"[string]"` survive. It also adds `json: JsonValue` to the `arktype/json@1` entry of `CodecTypes`, which the emitted `DefaultLiteralValue` helper indexes, and updates `api.txt`.

## Evidence

- **Issue real, open, matching.** #31219 by alvis, open, with a repro repository. Both parts of the PR match the two errors it reports.
- **Bug in current source.** `packages/3-extensions/arktype-json/src/core/arktype-json-codec.ts:141-144` returns `params.expression` as the TypeScript type. `src/types/codec-types.ts` has no `json` member.
- **Right layer: partly.** The root cause is that ArkType's display notation is used as TypeScript. The PR patches one place where the two differ. The issue offered two fixes, rendering a TypeScript type from `params.jsonIr`, or rewriting index keys; the PR took the second. Other ArkType notation that is not TypeScript would still be emitted as is: most likely constraint syntax such as `number >= 18` or `string <= 255` inside an object (not verified, since I did not run ArkType). That is the same bug for a different schema.
- **Tests.** Six `renderOutputType` cases, including literal bracket keys and escaped strings, and a type test for the `json` member. Not executed; needs CI.
- **Step 6.** Partial, as above. The author checked that control and runtime use the same renderer.
- **Safety.** Codec code, tests, `api.txt`.
- **Direction.** A fix to a GA extension (`docs/oss/versioning.md` lists `@prisma/orm-extension-arktype-json` as GA at 8.0).

## Verdict: Approve CI and review

The two reported errors are fixed and tested. Before merge, ask whether other ArkType notation (constraints) also reaches `contract.d.ts`, and either cover it or, better, render from the JSON IR.

## Draft reply

Thank you for the fix and for the thorough literal-key cases. Both errors from #31219 look covered. One question before we merge: the root cause is that ArkType's display notation is used as TypeScript, and index signatures are one place where they differ. Does a constraint such as `type({ age: 'number >= 18' })` also come out as `number >= 18` in `contract.d.ts`? If so, could the renderer build the TypeScript type from `params.jsonIr`, as the issue suggests, so every difference is handled in one place? If that is a bigger change than you want here, a test showing what constraints emit today would still help.
