---
changes:
  - id: ref-set-promotion-keeps-both-refs-invariants
    summary: |
      `prisma migration ref set <a> <b>`, when `<b>` names another ref, now writes the invariants of both refs into `<a>`, not only `<a>`'s own. Its `--json` result gains `addedInvariants`. A script that edits a ref's `invariants` (the data changes a deploy to the ref must run, by their `invariantId`) in the JSON should use `prisma migration ref invariant add` and `delete` instead.
    detection:
      glob: "**/*.{sh,yml,yaml,json,ts,mts,js,mjs}"
      matches: "migration ref set|refs/[^\"'\\s]+\\.json"
---

# A promotion keeps both refs' invariants

## `ref-set-promotion-keeps-both-refs-invariants`

`prisma migration ref set production staging` gives `production` staging's contract and every invariant either ref requires. It used to keep only `production`'s invariants, so a deploy to `production` could skip a data change staging required. `production` keeps its own policies, and a hash or migration as the second argument keeps the ref's invariants as they were.

1. Find scripts and CI steps that promote one ref to another with `migration ref set <ref> <other-ref>`. Usually nothing needs to change: the target now also requires the other ref's data changes, which is what a promotion should carry. A script that reads the `--json` result with a schema that rejects unknown fields must accept the new `addedInvariants` array.
2. Find scripts that add or remove an id in a ref file's `invariants` by editing the JSON. Replace each with `prisma migration ref invariant add <ref> <id>...` or `prisma migration ref invariant delete <ref> <id>...`. `add` refuses an id no migration provides. If you just wrote the `dataTransform`, find its migration (`grep -rl '<id>' migrations/app/*/migration.ts`) and run it first: `node migrations/app/<dir>/migration.ts`, which writes the id into that migration's `migration.json`.

Every command that writes a ref now writes its invariants sorted, so the next write of a ref file may reorder them. The order has no meaning; commit the reordered file.
