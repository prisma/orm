# Brief: D3 the record

## Task

Make the documents and the records of the public API say what dispatches 1 and 2 built, such that a user who upgrades can find every change that stops their code compiling and what to write instead, and run the whole integration suite once. No source change.

## Scope

**In:**

- `packages/3-extensions/sql-orm-client/README.md`: the sentences that describe a condition, what a field comparison returns, the exported `and`, `or`, `not`, and what `where` accepts. Each changed code sample still does what it did.
- `upgrade-instructions/pending/<name>/app/instructions.md` and `.../extension/instructions.md`, following the `record-upgrade-instructions` skill (`.agents/skills/record-upgrade-instructions/SKILL.md`), including its validation by execution. They cover:
  - a field comparison returns a typed condition, so an annotation as `AnyExpression`, and a node method or member read on the result (`p.id.eq(1).not()`, `.kind`, `.left`), stop compiling; what to write instead (`not(...)`, `buildAst()`);
  - `and`, `or`, `not` return a typed condition for typed operands, so an annotation as `AndExpr`, `OrExpr` or `AnyExpression` and a read of `.exprs` stop compiling;
  - `and`, `or`, `not` called with a spread of an array or with operands declared `Condition<Contract>` are typed as a node or a typed condition, so `and(...conds).not()` stops compiling and is written `not(and(...conds))`;
    The README and the instructions describe these by the three rows of the second table in the slice spec's section "`and`, `or`, `not`", not by the declared overloads.
  - `Condition` and `WhereCallbackResult` take the contract;
  - `where` and the relation filters reject an expression that is not of the contract's boolean codec;
  - `fns.and` and `fns.or` with a field comparison as an operand are typed by that comparison's nullability, where they were typed nullable.
- `pnpm api:update` after `pnpm build`, and the regenerated `api.txt` files.
- `api-breaks.json`: one record for each break `pnpm api:compat` prints, with a one-line reason. If the check cannot run on this machine, say so in the report and add no record.
- The whole integration suite, run with the integration package's own script, and the tests of `@prisma/orm-better-auth`, run with that package's own script.

**Out:**

- Any source or test change. A gap found in dispatch 1 or 2 is reported, not patched.
- `docs/`, ADRs, the project spec and plan.
- Relation conditions and operation results in the upgrade instructions: slices 8 and 3 write theirs.

## Completed when

- [ ] `pnpm api:check` passes, and `pnpm check:upgrade-coverage --mode pr --prev 0deb4904c360a --head HEAD` passes.
- [ ] The upgrade instructions were validated by execution as the skill describes, and the README change went through the `doc-review` skill (`.agents/skills/doc-review/SKILL.md`).
- [ ] The whole integration suite ran. Its only failures are the two tests in `test/integration/test/contract-builder.test.ts` that fail with `InvariantError: The stack registers no codec with the boolean trait`; any other failure is run on `0deb4904c360a` in a temporary worktree under `wip/` before it is called pre-existing, and reported with its output.
- [ ] The report lists every changed line of each `api.txt` grouped by export, as the text for the pull request's `## API changes` section: one line for each export with the reason it changes.

## Standing instruction, rules for every edit

As in the brief of dispatch 1 (`01-field-comparisons.md`). In addition: prose names `@prisma/orm-*` packages only, never `@internal/*`; no artificial line wraps in Markdown; never edit an `api.txt` by hand.

## References

- Slice spec: `projects/orm-update-expressions/slices/field-conditions/spec.md`, sections "Published API changes" and the edge-case row on `pnpm api:compat`.
- `docs/Public API Compatibility.md`, `upgrade-instructions/README.md`, `packages/9-public/AGENTS.md`.
- Slice 1's instructions as a model of form: `upgrade-instructions/pending/typed-fns-conditions/`.
- `drive/calibration/failure-modes.md`: F25, F36 (upgrade coverage against `0deb4904c360a` while the branch is stacked), F40, F44.

## Validation gates

```bash
pnpm build
pnpm api:update && pnpm api:check
pnpm api:compat --only @prisma/orm-family-sql
pnpm check:upgrade-coverage --mode pr --prev 0deb4904c360a --head HEAD
pnpm lint:deps
```

Plus the lint that covers the changed Markdown and JSON files (read the root `package.json` for the scripts CI's Lint job runs on them, such as `api:break-reasons`), and the whole integration suite.

## Operational metadata

- **Model tier:** Opus, medium effort.
- **Time-box:** 120 minutes of wall clock, most of it the integration suite.
- **Heartbeat:** as in dispatch 1 (`reading`, `readme`, `instructions`, `api`, `integration`, `done`).
- **Halt conditions:** a document cannot be written truthfully without a source change; the compatibility check reports a break of an export the slice spec does not name; the hand-written diff of this dispatch, without `api.txt` and `api-breaks.json`, passes 200 lines; an integration test fails that passes on the base. Stop and report.

## Return shape

1. What changed, by file.
2. The `## API changes` text.
3. Each gate with its result; for the integration suite the counts and every failure with its output and its result on the base.
4. Whether `pnpm api:compat` ran, and the number of records added to each `api-breaks.json`.
5. Anything you stopped on or want the orchestrator to decide.
6. `git log --oneline 0deb4904c360a..HEAD`; the shortstat against `0deb4904c360a` excluding `projects`, `api.txt` and `api-breaks.json`; and the shortstat of the `api-breaks.json` files alone.
