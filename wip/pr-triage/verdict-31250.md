# #31250 fix(contract-psl): resolve single-table variants to their base table

Author: vsolano9. Base: `main`. Opened 2026-11-28. No reply from the team yet.

## What it changes

In the SQL PSL interpreter, a single-table variant (`@@base` without `@@map`) now gets its base's table from the start, so a relation to it, `@@rls` on it and a policy that targets it no longer name a table that does not exist. It also adds three new refusals: a relation to a variant whose referenced columns are not exactly a key of the base table (`PSL_UNKEYED_REFERENCE_TO_STI_VARIANT`), and `@@rls` or a Postgres policy on a variant (`PSL_TABLE_ENTITY_ON_STI_VARIANT`). For the second it adds a new SQL-family marker, `SqlModelTableEntityOutput` (`onModelTable: true`), which the Postgres `rls` and `policy` entity kinds set. Includes a skill update and an upgrade fragment.

## Evidence

- **Issue real, open, matching.** #31094, opened by `wmadden-electric` (team) 2026-11-18 while reviewing #31040, open. It asks for the foreign key to reference the base table and for inherited fields to be referenceable, "If relations to a single-table variant are not supported yet, emit should refuse them with a diagnostic".
- **Bug in current source.** The issue names it: `buildModelNodeFromPsl` takes `references.table` from `storageName(targetModel)` (`packages/2-sql-family/2-authoring/contract-psl/src/interpreter.ts`), and `resolveVariantStorage` repoints only the variant's own storage.
- **Right layer.** Yes for the table name: the variant's table is set once, and two later workarounds (`stiBaseTables`, `resolveVariantStorage`) become unnecessary and are removed.
- **Decisions it makes that need Will.**
  1. It refuses `@@rls` and policies on a variant, rather than applying them to the base table. The author's reason is sound (a policy written for one variant would cover every variant's rows), and they say how to reverse it. It is still a product decision about a Postgres GA feature.
  2. It does not support a relation that references an inherited field (the issue's second case). That needs new vocabulary in the framework binder (`packages/1-framework/2-authoring/psl-parser/src/binder.ts`, `resolveReferencedField`). The author stopped there on purpose, citing `never-change-the-framework-domain.mdc`, and asks whether `ContractModelBase.base` (ADR 173) makes it allowed. Until then the skill tells users to declare a variant field mapped onto the base key's column, which is awkward.
  3. The key check applies only to variants; a relation to an ordinary model whose columns are not a key still emits and fails in the database.
- **Tests.** 22 new interpreter tests and 5 Postgres tests; the author shows which fail on `main` and that the committed fixtures re-emit byte-identical. Not executed; needs CI.
- **Step 6.** The author searched foreign keys, junctions, blocks, model attributes, TypeScript authoring and MongoDB. Thorough.
- **Overlap.** Builds on #31040 (merged 2026-11-18: foreign keys declared on a variant, and refusing a variant's unscoped uniques), which is why a variant cannot declare the table-wide unique this relation would need. No open PR overlaps.
- **Safety.** Source, tests, docs, an upgrade fragment.

## Verdict: Blocked on us

The core fix is right and carefully done, but it makes two design decisions (refuse RLS and policies on variants; leave inherited references unsupported, pending a framework change) that Will should take before review.

## Recommendation for Will

Agree to refusing `@@rls` and policies on variants; it is the safe default and easy to lift later. Decide separately whether inherited-field references are worth a framework binder change; if yes, that is its own change, and this PR can merge with the refusal and the workaround documented.

## Draft reply (after the call)

Thank you, this is careful work, and the notes made the design choices easy to follow. We agree with refusing `@@rls` and policies on a single-table variant: applying them to the base table would silently cover every variant's rows. On references to inherited fields, you were right to stop at the framework binder; we will take that up as its own change. We will approve CI and review the rest now.
