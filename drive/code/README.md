# Drive · Code Review — Prisma Next

Project-context bootstrap used by the `drive-code-review` and `drive-pr-local-review` skills when authoring reviews against this repo. Skill bodies stay generic; this file carries repo-specific review knowledge.

> **Findings.** When a drive-* skill in this category runs into something a maintainer should act on, file a Linear ticket for it, as [Open process changes](../README.md#open-process-changes) in `drive/README.md` says. The quality bar is in [`drive/trial.md`](../trial.md).

## How to use this file

`drive-code-review` and `drive-pr-local-review` both delegate to architect / principal-engineer / tech-lead personas. Each delegated subagent should read this file before starting its pass and surface any of the listed smells if they appear in the diff under review.

## Repo-specific smells to surface

These are bypass-the-seam patterns that look fine in isolation but encode a class of bugs the codebase has already paid for. Cross-reference the linked rule files when flagging the smell so the comment has a permanent home for the rationale.

- **`as Contract` cast bypasses the family `ContractSerializer` seam.** Any `JSON.parse(...) as Contract` (or `as Contract<…>`) in `packages/**/src/**` outside the allowlist is a serializer-bypass smell — see [`.agents/rules/as-contract-cast-smell.mdc`](../../.agents/rules/as-contract-cast-smell.mdc). The replacement idiom is `familyInstance.deserializeContract(JSON.parse(raw) as unknown)`. Originally surfaced by `TML-2536`.

- **Self-acknowledged layering violation in source.** A code comment that explicitly admits to a known anti-pattern (`layering violation`, `branch on target`, `leaky abstraction`, `bypasses the seam`, `we shouldn't do this but`, `temporary`, `TODO: this is wrong`) is *itself* the must-fix finding — flag it as `must-fix` and stop reviewing the surrounding diff until the operator confirms whether the shape is correct. Reviewers should grep the diff for these phrases as part of every review pass. The implementer's acknowledgment is the symptom; the underlying structural problem is the actual finding. See [F16 in `drive/calibration/failure-modes.md`](../calibration/failure-modes.md#f16-self-acknowledged-layering-violation-shipped-through-review). Originally surfaced by `TML-2753`.

- **Inverted abstraction: shared template-method orchestrator over adapter fragments.** A type named `<Operation>Shape` / `<Operation>Statements` / `<Operation>Spec` in `family-sql` (or any shared layer) carrying SQL fragments + row decoders populated by each adapter, plus a function that takes a queryable + that shape and runs the operation — that's the adapter exporting its implementation details upstream instead of owning the operation. The adapter exists to hide those details. Right shape: each adapter owns `<operation>(driver, args)` end-to-end; only *pure* helpers (parsers, row-shape schemas) are shared. 10–20 lines of "duplicated" orchestration between two adapters is the right kind of duplication — it's what the adapter pattern is for. Symmetry check: if the *write* side or the sibling *Mongo* family owns the operation end-to-end, the read side or SQL side must too. See [F18 in `drive/calibration/failure-modes.md`](../calibration/failure-modes.md#f18-inverted-abstraction-shared-orchestrator-in-family-layer-takes-adapter-implementation-detail-fragments-via-an-interface). Originally surfaced by `TML-2753`.

- **Single-primitive collapse without per-caller contract trace.** A diff that collapses two distinct operations into one primitive (`initMarker` becomes upsert, replacing separate insert + update; `merge` replaces separate overwrite + accumulate) must explicitly enumerate every caller of either pre-collapse operation and confirm the post-collapse semantic still satisfies each caller's contract. Look for: caller A's tests pinning idempotent-re-apply (passes under upsert), caller B's tests pinning fail-loudly-on-duplicate (might still pass sequentially while failing under concurrency). The mitigation is either keeping both operations or adding an explicit variant (e.g. `insertMarker` alongside upsert-`initMarker`). See [F19 in `drive/calibration/failure-modes.md`](../calibration/failure-modes.md#f19-single-primitive-collapse-changes-semantics-for-some-callers-but-not-others). Originally surfaced by `TML-2753`.

- **`blindCast()` with a reason that doesn't explain the cast — or that the type system could make unnecessary.** On *any* `blindCast<T, '…'>(…)` in the diff, the reviewer asks two questions; either failing is a finding:
  1. **Does the reason string actually explain *this* cast?** It must name the invariant that makes the cast sound — *why this value is a `T` at this point* (e.g. `'validated by the Mongo contract schema before hydration'`) — so a reader can verify soundness without re-deriving it. Reasons that merely restate the type or hand-wave (`'cast to T'`, `'by construction'`, `'safe'`, `'needed for typing'`) are must-fix: they defeat the entire point of `blindCast` over a bare `as`, which is to leave an auditable rationale.
  2. **Is the cast necessary at all?** A `blindCast` is an admission the type system lost a fact it can often carry. Challenge whether a type predicate, a generic type parameter, a narrower input type, or a discriminated return type would make the cast unnecessary — and prefer that. `blindCast` is a last resort for facts that genuinely can't be expressed (a post-`JSON.parse` boundary the schema already validated, a realm-crossing structural check), not the default way to quiet the compiler. A reviewer who sees several `blindCast`s clustered in one function should suspect the surrounding types are modelled wrong.

  See [`.agents/rules/no-bare-casts.mdc`](../../.agents/rules/no-bare-casts.mdc) for the cast decision tree. Originally surfaced by `TML-2890` (operator review of PR #826: *"This reason string sucks — it doesn't explain the cast at all. Moreover, why do we need this blind cast? Can we use the type system properly so it isn't necessary?"*).

- **Family vocabulary on framework surface — sweep the class, not the instance.** Any *added* line under `packages/1-framework` carrying family/target vocabulary (`nativeType`, CHECK semantics, dialect or target names, family strategy values) is a layering finding — the framework domain is family-blind, and the test for every new framework export/field/hook is *"would Mongo populate or consume this meaningfully?"* Watch for family-agnostic dressing: `never`-typed parameter bridges, shapes "declared here (not imported from the family) so the surface stays family-agnostic", and `'strategy-a' | 'strategy-b'` string unions naming family mechanisms (strategies are codec-owned hooks, never enum fields — see [`.agents/rules/storage-type-hooks.mdc`](../../.agents/rules/storage-type-hooks.mdc)). When flagging ANY instance of this class, name the class in the finding and require a whole-diff sweep in response — point-fixes re-ship the class (see [F26 in `drive/calibration/failure-modes.md`](../calibration/failure-modes.md#f26-review-comment-point-fixed-the-defect-class-re-ships-in-new-places-next-round)). Rules: [`no-family-vocabulary-in-framework.mdc`](../../.agents/rules/no-family-vocabulary-in-framework.mdc), [`fix-the-class-not-the-instance.mdc`](../../.agents/rules/fix-the-class-not-the-instance.mdc); the vocabulary check in `pnpm lint:ratchets` enforces it mechanically (PR #918). Originally surfaced by PR #906 review rounds 1–3.

- **Code that only somebody who already knows it can follow.** Whoever knows a change stops noticing this. So read the code before the description, as an engineer who knows this repository but not this change. If you have seen an earlier version, say in your review that somebody new has to do this part. It is a finding where the code led you to expect something else than it does, or where you couldn't tell what to expect:
  - **Names.** Begin where a name is used, not where it is defined. Does it tell you what the thing is or does? A comment at the definition doesn't make up for a name that misleads. Does one word stand for one idea, and is it the word that the code around it already has?
  - **Comments.** Can you understand each without asking its author? A link to the document that explains it is fine.
  - **Shape.** Can you use a function without knowing how it works inside? What is hard to name often does two jobs, and then the finding is the code and not the name.

  Say what you expected and what it is. It is no finding that you would have chosen another word, or that you don't know the subject, such as the format in which a database stores a number. Names that are exported, stored or shown to users weigh most. Originally surfaced by PR #31728 (maintainer review: *"a lot of the names here are nonsensical"*).

- **A minor version makes users of something Generally Available change their code, their generated files or their database.** That is not permitted, unless what they have relied on a defect that we correct: a mistake, against what the reference documentation describes or what was plainly intended, or a vulnerability. Being slow is not a defect. Without such a defect, it is a must-fix finding: the code keeps working, or the change waits for the next major version. None of these makes it acceptable:
  - The description names the break, or an upgrade instruction explains what to rewrite.
  - It is rare.
  - It comes with a bug fix, but the code that breaks didn't rely on the bug.
  - It isn't documented.

  The [compatibility policy](../../docs/oss/versioning.md#what-stays-compatible) names what may change all the same. Code that compares the exact text of our SQL or of an error message may stop matching. And we may drop a version of Node.js or a database that its maker no longer supports, which users then upgrade.

  Authors don't always notice such a break, so look for it yourself. Ask what users could wrap, replace, mock or build on in the last release, and whether it still has the same effect. If in doubt, run that code on the last release and on the branch. For example, a faster way to read rows made code that wraps `pg`'s `query()` to mask a value by its column name mask nothing, without an error. See [F73 in `drive/calibration/failure-modes.md`](../calibration/failure-modes.md#f73-a-minor-version-makes-users-change-code-that-worked). Originally surfaced by PR #31691 and PR #31701.

## When this file should change

Append (rather than overwrite) when any of the following surface during a code review:

- A new repo-specific smell that the standard review heuristics would miss.
- A change in rule-file location that breaks a link above.
- A new allowlist policy or rule-enforcement guard that reviewers should reference.

Reduce or remove (with explanation) when an entry is no longer relevant (e.g. the rule it references has been retired).
