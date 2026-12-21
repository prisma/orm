---
changes:
  - id: ref-set-promotion-keeps-both-refs-invariants
    summary: |
      `prisma migration ref set <a> <b>`, when `<b>` names another ref, now writes the invariants of both refs into `<a>`, not only `<a>`'s own. Its `--json` result gains `addedInvariants`. A script that edits a ref's `invariants` in the JSON can use `prisma migration ref invariant add` and `delete` instead.
    detection:
      glob: "**/*.{sh,yml,yaml,json,ts,mts,js,mjs}"
      matches: "migration ref set|refs/[^\"'\\s]+\\.json"
---

# A promotion keeps both refs' invariants

## `ref-set-promotion-keeps-both-refs-invariants`

`prisma migration ref set production staging` gives `production` staging's contract and every invariant either ref requires. It used to keep only `production`'s invariants, so a deploy to `production` could skip a data change staging required. `production` keeps its own policies, and a hash or migration as the second argument keeps the ref's invariants as they were.

1. Find scripts and CI steps that promote one ref to another with `migration ref set <ref> <other-ref>`. If one relied on the target keeping only its own invariants, it now also gets the other ref's; nothing else changes. A script that reads the `--json` result with a schema that rejects unknown fields must accept the new `addedInvariants` array.
2. Find scripts that add or remove an id in a ref file's `invariants` by editing the JSON. Replace each with `prisma migration ref invariant add <ref> <id>...` or `prisma migration ref invariant delete <ref> <id>...`. `add` refuses an id no migration provides: run the `migration.ts` whose `dataTransform` has that `invariantId` with `node` first.

Every command that writes a ref now writes its invariants sorted, so the next write of a ref file may reorder them. The order has no meaning; commit the reordered file.
