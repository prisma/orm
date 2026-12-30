# Brief: D3 the record

## Task

Write down what dispatches 1 and 2 changed, for the three readers who need it: a user of the ORM client (README), someone upgrading from the last release (upgrade instructions for an application and for an extension), and the reviewer of the public API (`api.txt`, the break records, and the list of changed exports), such that each document says only what the code on this branch does and no source or test changes.

## Scope

**In:**

- `packages/3-extensions/sql-orm-client/README.md`: every sentence that describes what an operation called on a field returns, or that depends on it. Known places: the list under "`fns` is the SQL query builder's function surface" (a predicate operation on a field is now a typed condition with a known nullability, while a field comparison such as `p.id.eq(1)` is still a node until another slice), the sentence on `orderBy` after it, and the paragraph on `CodecField`. Find the others by grep.
- Any other long-lived document outside `docs/architecture docs/adrs/` that describes the result of an operation method. The ADRs are amended at the project's close-out, not here.
- `upgrade-instructions/pending/typed-operation-results/app/instructions.md` and `.../extension/instructions.md`.
- `api.txt` of each published package, regenerated with `pnpm build` and `pnpm api:update`. Never edited by hand.
- `api-breaks.json`: one record for each break that `pnpm api:compat` prints for this slice's change, with a one-line reason. A record already in the file whose fingerprint this slice's `api.txt` changes is replaced by the record the check prints now, with a reason that names both changes; it is not duplicated.

**Out:**

- Source and tests. A gap you find in dispatch 1 or 2 is reported, not patched.
- The upgrade fragments of other slices, `typed-fns-conditions` among them.
- ADRs, `projects/`, the scorecard.

## What the upgrade instructions say

They describe the change from the last release, in which a predicate operation on an ORM field returns a syntax-tree node and any other operation returns an object with comparison methods only (F37). They name the three kinds of code that stop compiling, as the slice spec's section "What stops compiling" lists them, each with its rewrite:

1. A node method called on a predicate result, such as `p.title.ilike('%x%').not()`: use the exported `not`.
2. A predicate result used as a node, by an annotation as `AnyExpression` or a cast to a node class such as `OperationExpr`: remove the annotation, or take the node with `buildAst()`.
3. A value result annotated with the exact `ComparisonMethods<...>` type it had: remove the annotation, or use `CodecField`.

They also say what a result is now (an expression; nullable when the field is), because code that reads a result's type sees that. They do not mention anything a later slice of the project will change. Follow the `record-upgrade-instructions` skill (`skills-contrib/record-upgrade-instructions/SKILL.md`), including its validation by execution, and `upgrade-instructions/README.md`: prose names `@prisma/orm-*` packages only.

## Completed when

- [ ] Every README sentence about the result of an operation method is true of the code on this branch. The `doc-review` skill (`skills-contrib/doc-review/SKILL.md`) was run on the README change and on the two instruction files, and its findings are fixed or answered in the report.
- [ ] `pnpm api:check` passes.
- [ ] `pnpm check:upgrade-coverage --mode pr --prev 0deb4904c360a --head HEAD` passes (the check reads committed trees; commit first).
- [ ] `pnpm lint:consumer-internal-imports` passes.
- [ ] `pnpm api:compat --only @prisma/orm-family-sql` was tried. If it runs: every break it prints for this slice is recorded and it passes, and the same for each target package that forwards the ORM client's exports. If it cannot run on this machine, the report says why, quotes the error, and no record is written by guesswork.
- [ ] The report lists every changed export, by package, in the form the pull request's `## API changes` section needs (see `docs/Public API Compatibility.md` § "The description does not name a change"), each with a one-line reason.

## Standing instruction

Stay focused on the goal; control scope. A trivial fix that obviously serves the goal goes in the same dispatch with a one-line note in your report. Anything that pulls you off the goal halts and is reported, even if it looks useful.

## Rules that apply to every edit

The rules of the brief of dispatch 1 apply unchanged. In addition: write prose plainly, in full sentences, with no metaphor about code; do not hard-wrap Markdown lines (`skills-contrib/markdown-no-artificial-line-wraps/SKILL.md`); a code sample in a document is one you ran or type-checked, not one copied from the spec.

## References

- Slice spec: `projects/orm-update-expressions/slices/operation-results/spec.md`, sections "What stops compiling", "What starts compiling until slice 2 merges" and "Published API changes".
- Slice plan: `projects/orm-update-expressions/slices/operation-results/plan.md` § Dispatch 3.
- `docs/Public API Compatibility.md`, `upgrade-instructions/README.md`, `packages/9-public/AGENTS.md`.
- `upgrade-instructions/pending/typed-fns-conditions/`, the fragment of slice 1, as an example of the form. Do not edit it.
- `drive/calibration/failure-modes.md`: F12 (correcting documents is a search of every place, not a fix of the named ones), F36 (upgrade coverage against `0deb4904c360a`), F37 (the instructions describe the change from the last release).

## Notes from the orchestrator's reading

- Slice 1's spec says `pnpm api:compat` could not install the last release on the machine that slice was written on. It may fail here in the same way.
- Another session changes the same `api.txt` and `api-breaks.json` files for slice 2 in another worktree. Keep each record on its own lines as the file already formats them, so that the two branches merge with the fewest conflicts.
- The limit of the slice is 1,000 changed lines outside `projects/`, `api.txt` and `api-breaks.json`. After dispatch 2 the count is given to you in the message that starts this dispatch. Keep the documents as short as their content allows.

## Validation gates

```bash
pnpm build
pnpm api:update
pnpm api:check
pnpm api:sets
pnpm api:internal-names
pnpm api:signature-levels
pnpm api:compat --only @prisma/orm-family-sql
pnpm check:upgrade-coverage --mode pr --prev 0deb4904c360a --head HEAD
pnpm lint:consumer-internal-imports
pnpm --filter @internal/sql-orm-client lint
```

Plus whatever the `record-upgrade-instructions` skill's validation by execution asks for, and the repository's checks for Markdown and links if a script for them exists in the root `package.json` (read it; do not guess a name).

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 90 minutes of wall clock. If you pass it, stop and report where you are.
- **Heartbeat:** append one line to `wip/heartbeats/implementer.txt` at each change of phase (`reading`, `readme`, `instructions`, `api`, `gates`, `done`), with an ISO timestamp.
- **Halt conditions:** a document cannot be made true without a source change; `pnpm api:compat` prints a break that this slice's change does not explain; the compatibility check asks for more than 60 new or replaced records. In each case stop and report.

## Return shape

1. What changed, by file, in a line each.
2. The `## API changes` list.
3. The breaks `pnpm api:compat` printed and the records written, as counts by package: new, replaced, unchanged. Or why the check could not run.
4. What validation by execution of the upgrade instructions consisted of and what it showed.
5. The `doc-review` findings and what was done about each.
6. Each gate command with its result.
7. `git diff --shortstat 0deb4904c360a -- . ':!projects' ':!**/api.txt' ':!**/api-breaks.json'` and the same without the last exclusion.
8. Anything you saw that the spec does not cover.
