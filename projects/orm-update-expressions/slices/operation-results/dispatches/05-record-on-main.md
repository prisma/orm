# Brief: D5 the record agrees with main and the last release

## Task

Make the README and the upgrade instructions say what the rebased code does, as a change from `v8.0.0-rc.28`, such that the reviewer's open findings D3-1 and D3-2 are fixed, the kinds of code that stop compiling are the four the slice spec lists, and no sentence in a pending upgrade fragment or in the README contradicts the code that will merge. No source or test changes.

## What changed since dispatch 3

- The last release is `v8.0.0-rc.28`. It has slice 1 (typed `fns` conditions). It does not have slice 2 (`field-conditions`), whose fragment is pending beside this slice's and ships in the same release.
- On main a field comparison is a typed condition, `Condition` takes the contract, and after dispatch 4 a comparison on a value result is a typed condition too.
- The slice spec's section "What stops compiling" has four kinds and one accepted break without an entry. Read it and "`fns.and` and `fns.or` with predicate results" before you write.

## Scope

**In:**

- `upgrade-instructions/pending/typed-operation-results/app/instructions.md` and `.../extension/instructions.md`:
  1. **D3-1.** The first item of the "keeps compiling" list is false. What is true: a predicate result returned from a `where` callback, and `asc()` or `desc()` of a value result in an `orderBy` callback. Do not mention a value result returned from `where`.
  2. **D3-2.** "type the parameter as `Expression`" does not compile. Name a type that compiles and accepts both nullabilities, such as `Expression<{ codecId: 'pg/bool@1'; nullable: boolean }>`; the extension fragment keeps its sentence that another operation uses its own codec.
  3. **The hand-written `ComparisonMethods<...>` annotation.** Remove the claim that it keeps compiling. Write nothing in its place: the operator decided on 2026-12-08 that this break has no entry, and the fragments must not say the opposite either.
  4. **A comparison on a value result is a typed condition** (the spec's third kind). `p.title.fullTextRank(q).gt(0.1)` was a node in the last release and is now an expression of the contract's boolean codec, nullable when the result is. Its rewrites are those of slice 2's `field-comparison-is-a-condition`. Include the case TypeScript does not report: code or a test that reads the comparison as a node through a cast fails at run time and takes the node from `buildAst()`; dispatch 4 met it in the pgvector accessor tests. Slice 2's detection pattern already matches `.gt(...).not(` after an operation call; do not duplicate a pattern that already finds the same lines, and say in your report what each pattern of yours finds that slice 2's do not.
  5. **An inferred variable or array type** (the spec's fourth kind; operator, 2026-12-08). One entry that names both kinds of condition, a field comparison and a predicate result: a variable or array whose type was inferred from one condition refuses a later condition of another nullability or a node such as a relation filter; annotate `Condition<Contract>` or `Condition<Contract>[]`. Say what keeps compiling: a list in one array literal, a ternary, an array that starts empty. It may have no detection pattern, as slice 2's `where-takes-only-boolean-conditions` has none; say then that the compiler reports each place.
  6. **`fns.and` and `fns.or` with predicate results.** One short entry, as slice 2's `fns-and-or-typed-by-comparisons`: a predicate result counts with its own nullability, so `fns.and(p.title.ilike('%a%'), p.title.fullTextMatches(q))` on fields that are not nullable is `nullable: false` where the last release says `nullable: true`.
  7. Every sample and sentence that names `Condition` names `Condition<Contract>`. The "Before" column and every "before" sample describe `v8.0.0-rc.28`.
- `upgrade-instructions/pending/field-conditions/app/instructions.md` and `.../extension/instructions.md`, line 52: the sentence says a predicate operation such as `p.title.ilike('%x%')` still returns a node. Correct that sentence, and only what this slice makes false in those two files; the relation filter half of it stays true. Search the other pending fragments for a statement about what an operation called on a field returns (F12).
- `packages/3-extensions/sql-orm-client/README.md`: every sentence about the result of an operation on a field is true of the rebased code. Known: the paragraph on a value result does not say that its comparisons are conditions as a field's are. Check the sections slices 4, 5 and 6 wrote on update values: if one lists what a value can be, an operation result of the field's codec belongs in it; if none lists, add nothing.
- `pnpm api:compat --only @prisma/orm-family-sql`, tried once on the rebased branch. If it runs, record each break it prints for this slice's change in `api-breaks.json`, as the brief of dispatch 3 describes. If it cannot run, quote the error and write no record.
- The `## API changes` list for the pull request, against main's `api.txt`.

**Out:**

- Source and tests. A gap you find is reported, not patched.
- Any other change to slice 2's fragments, and every other pending fragment.
- ADRs, `projects/`.

## Size

The slice is at 777 changed lines outside `projects/`, `api.txt` and `api-breaks.json`; the operator's limit is 1,000. This dispatch may add at most 100 lines net across all files it touches. Write each entry as short as its content allows, and prefer one sentence that points to slice 2's entry over repeating its rewrites. If the content does not fit in 100 lines, stop before you exceed it and report what is written, what is missing, and how many lines the rest needs.

## Completed when

- [ ] Each of the seven items under "In" is done in both fragments, and D3-1 and D3-2 no longer apply.
- [ ] Every code sample in the two fragments and in the changed README sentences was type-checked on this branch in a scratch type test that is removed afterwards; each "before" sample was checked to fail on this branch for the reason the text gives. The report lists the samples and the result of each.
- [ ] The `doc-review` skill (`skills-contrib/doc-review/SKILL.md`) was run on the two fragments, the two corrected sentences in slice 2's fragments and the README change; its findings are fixed or answered in the report.
- [ ] `pnpm check:upgrade-coverage --mode pr --prev origin/main --head HEAD` passes on committed trees, and `pnpm api:check` and `pnpm lint:consumer-internal-imports` pass.
- [ ] `git diff --shortstat origin/main...HEAD -- . ':!projects' ':!**/api.txt' ':!**/api-breaks.json'` is at most 877 changed lines.

## Standing instruction

Stay focused on the goal; control scope. A trivial fix that obviously serves the goal goes in the same dispatch with a one-line note in your report. Anything that pulls you off the goal halts and is reported, even if it looks useful.

## Rules that apply to every edit

The rules of the briefs of dispatches 1 and 3 apply unchanged: work only inside this worktree; plain full sentences, no metaphor about code; no hard-wrapped Markdown lines; prose in the fragments names `@prisma/orm-*` packages only; a code sample is one you type-checked; nothing under `projects/` edited; signed-off commits that name their paths; no push; one test suite at a time; never the whole integration or e2e suite.

## References

- Slice spec: `projects/orm-update-expressions/slices/operation-results/spec.md`.
- Review file: `projects/orm-update-expressions/slices/operation-results/reviews/code-review.md`, findings D3-1 and D3-2 and the round notes of dispatch 4.
- Slice 2's fragments: `upgrade-instructions/pending/field-conditions/`, for the entries this slice points to and for the form of an entry without a detection pattern.
- `upgrade-instructions/README.md`, `skills-contrib/record-upgrade-instructions/SKILL.md`, `docs/Public API Compatibility.md`.
- `drive/calibration/failure-modes.md`: F12, F36, F37.

## Validation gates

```bash
pnpm build
pnpm api:check
pnpm api:compat --only @prisma/orm-family-sql
pnpm check:upgrade-coverage --mode pr --prev origin/main --head HEAD
pnpm lint:consumer-internal-imports
pnpm --filter @internal/sql-orm-client lint
```

Plus what the `record-upgrade-instructions` skill's validation by execution asks for, and the repository's checks for Markdown and links if the root `package.json` has a script for them.

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 90 minutes of wall clock. If you pass it, stop and report where you are.
- **Heartbeat:** append one line to `wip/heartbeats/implementer.txt` at each change of phase (`reading`, `instructions`, `readme`, `samples`, `doc-review`, `gates`, `done`), with an ISO timestamp.
- **Halt conditions:** a document cannot be made true without a source change; a sample the spec says stops compiling compiles, or one it says keeps compiling does not; `pnpm api:compat` prints a break this slice's change does not explain; the 100 lines are not enough.

## Return shape

1. What changed, by file, in a line each.
2. The ids and summaries of the change entries in the two fragments, and for each detection pattern what it finds that slice 2's patterns do not.
3. The samples you type-checked, each with its result.
4. The `doc-review` findings and what was done about each.
5. The `## API changes` list.
6. `pnpm api:compat`: the breaks and records as counts, or why it could not run.
7. Each gate command with its result.
8. `git diff --shortstat origin/main...HEAD -- . ':!projects' ':!**/api.txt' ':!**/api-breaks.json'` and the same without the last exclusion.
9. Anything you saw that the spec does not cover.
