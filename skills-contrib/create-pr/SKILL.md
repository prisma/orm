---
name: create-pr
description: Creates a GitHub PR with a conventional-commit title and a decision-led, narrative description for Prisma 8. Use when the user wants to create a pull request, open a PR, or submit changes for review.
---

# Create PR Skill

## Instructions

### Step 1: Gather Context

Detect the PR's base branch instead of hardcoding `main`. Set `BASE_BRANCH` once and reuse it in every diff/log command:

```bash
BASE_BRANCH=$(git rev-parse --abbrev-ref origin/HEAD 2>/dev/null | sed 's@^origin/@@')
BASE_BRANCH=${BASE_BRANCH:-main}
```

`git rev-parse --abbrev-ref origin/HEAD` returns the remote's default branch (e.g. `origin/main`); the `sed` strips the `origin/` prefix. The fallback to `main` covers repos where `origin/HEAD` is unset. If you know the PR was branched off a non-default branch, override `BASE_BRANCH` explicitly before running the commands below.

1. Run `git log "$BASE_BRANCH..HEAD" --oneline` to see all commits on the current branch (fallback: `git log "origin/$BASE_BRANCH..HEAD" --oneline`).
2. Run `git diff "$BASE_BRANCH...HEAD" --stat` to see which files changed (fallback: `git diff "origin/$BASE_BRANCH...HEAD" --stat`).
3. Run `git diff "$BASE_BRANCH...HEAD"` to read the full diff (fallback: `git diff "origin/$BASE_BRANCH...HEAD"`).
4. Check for local-only changes that won't be in the PR unless committed:
   - `git status -sb`
   - If there are uncommitted changes, explicitly call out that `gh pr create` can proceed but those changes will not be in the PR.

### Step 2: Resolve the Linear Ticket

Resolve the Linear ticket from context — **do not ask the user**. The ticket is almost always derivable from one of:

1. **The branch name.** Most branches are named `tml-NNNN-…` (lower-case form of the Linear identifier). The current ticket is whatever matches `(?i)\b(TML-\d+)\b` in `git rev-parse --abbrev-ref HEAD`. Use the trailing slug from the branch name verbatim as `$SLUG`.
2. **The conversation context.** If the user previously linked or named a ticket in this conversation, use that.
3. **The most recent commit messages on the branch.** Look for a `Refs: TML-NNNN` or `(TML-NNNN)` trailer / mention in `git log "$BASE_BRANCH..HEAD"`.

Extract:
- `$TICKET_ID` — the canonical upper-case identifier (e.g., `TML-1859`)
- `$SLUG` — the trailing slug used in Linear URLs (e.g., `pn-add-more-parameterized-types`); take it directly from the branch name's trailing portion when available

Only ask the user if **all three** sources fail to yield an identifier. In that case, ask once with a concrete proposal (e.g. "I couldn't infer a Linear ticket from the branch `xyz` or the recent commits — which ticket does this PR close?").

### Step 3: Compose the PR Title

Format, the same one [CONTRIBUTING.md](../../CONTRIBUTING.md#pull-request-expectations) asks of every contributor:

```text
type(scope): concise lowercase description
```

Rules:
- `type` is one of `feat`, `fix`, `chore`, `docs`, `refactor`, `test`, `build`, `ci`.
- `scope` is the primary affected package or layer (`sql-runtime`, `postgres-adapter`, `cli`, `mongo-orm`, etc.). If the change spans several, name the one most central to it. Secondary scopes belong in the body.
- Lowercase after the colon, except proper nouns, package names and types. No period at the end.
- The Linear ticket does not go in the title. It goes in `## Linked issue` (Step 4), which is what links the PR to the ticket.
- Aim for under 70 characters total. Optimise for **information density**, not raw character count — a slightly longer title that names the concrete deliverable is better than a short abstract one.
- The title must convey **what concrete thing changed**, in words a user of the package would understand. Someone scanning a list of PR titles should be able to tell what this PR delivers without opening it.
  - Bad: `feat(pgvector): expand type and operator surface` (abstract)
  - Good: `feat(pgvector): 5 new operator descriptors + HNSW index support` (concrete)

Examples:
- `feat(sql-runtime): add text codec support`
- `fix(postgres-adapter): handle null in jsonb columns`
- `feat(pgvector): 5 new operator descriptors + HNSW index support`
- `refactor(emitter): split contract emission into two phases`

### Step 4: Compose the PR Description

The PR description must follow a **decision-led, narrative** structure. A teammate without prior context on the work should be able to read it top-to-bottom and understand what we decided, why, and how it fits together — without being overwhelmed by file lists or alternatives we ultimately rejected.

#### Consult the PR template

Read `.github/PULL_REQUEST_TEMPLATE.md` once before drafting. The template's required headers (today: `## Linked issue`, `## Summary`, `## Kind of change`, `## Testing performed`, `## Skill update`, `## Checklist`, `## Notes for the reviewer`) must appear in the final body even when the skill's recommended structure below doesn't list them. Where the template and the skill overlap, use the template's richer header (e.g. `## Linked issue` — with the Linear ticket link and any prerequisite-PR / follow-up-PR context — replaces the bare close-line at the top).

#### Required structure (in this order)

1. **`## Linked issue`** — the template header, used instead of a bare close-line. The template asks for a GitHub issue here; a maintainer PR puts the Linear ticket in the same place: a single `Fixes $TICKET_ID ([Linear](https://linear.app/...))` line when the PR completes the ticket, so Linear closes it on merge (`Part of $TICKET_ID ([Linear](...))` when more PRs will follow, which links without closing). Keep the ticket ID as plain text straight after the keyword, because that is what Linear matches; the link after it is for reviewers. When a GitHub issue exists, add `Fixes #N` as well if the PR completes it, or `Refs #N` if more PRs will follow, plus links to any prerequisite or follow-up PRs and the Linear tickets they close. Keep it short — three lines max.

   **`## Skill update`** — name the agent skill the change teaches. Reserve `n/a — internal only` for changes that are purely internal or a refactor with no user-visible delta; a user-facing change that teaches no existing skill still needs a sentence saying why no update is required. The template checklist asks you to confirm this section, so a body without it cannot tick that box truthfully.

2. **`## At a glance`** — a copy-pasteable code sample from real code in the branch (not invented, not pseudocode) that demonstrates the change in user-observable terms. Below the code, one short sentence that grounds the "before" state if relevant.

   - The snippet must be small enough to absorb in 10 seconds but rich enough to convey what's new. Prefer a real call-site, contract emission, query, or output shape.
   - If the change is genuinely impossible to demonstrate in code (rare — even a refactor usually changes a signature), substitute a minimal representative diff or output sample. Do **not** open with abstract prose.
   - For PRs that ship a system rather than a behavior change (e.g. a new agent skill, a new CI gate, a new mechanism), the at-a-glance can show the artefact's *eventual* on-disk shape with a one-line note that the PR ships a placeholder. The point is grounding, not literal accuracy.

3. **`## Summary`** (the decision) — the template's heading, so the body has no separate `## Decision`. Lead with what we decided. State the deliverable in one paragraph or a short numbered list. If the PR carries more than one substantive piece (e.g. a feature + an enabling framework change), enumerate them so the reader can't miss any. Link to ADRs inline at the points they matter.

   **`## Kind of change`** — directly after `## Summary`, where the template puts it. Copy the template's boxes and tick every kind of change the PR contains, at least one; also tick **Rejects input that an earlier release accepted** when it applies. The release notes list each change under its kind, so a wrong tick puts the change in the wrong section, or leaves it out. The `Kind of change stated` check fails the PR until a kind is ticked, and fails it when **No change to behaviour** is ticked with any other box. It skips bot accounts, and passes a pull request opened before the check started that has no section at all; the release-notes drafter judges the kind of those itself. Choose from the diff, not the title's type:

   - **No change to behaviour** only when nothing a user can observe changes: refactoring, tests, docs, CI, internal code. Tick nothing else with it.
   - **New feature** for something new, with existing behaviour unchanged. A new feature needs a decision in a governing document. [The policy on new features](../../docs/oss/new-features.md) says what counts as a feature and what needs no decision, whichever box is ticked. Link the sentence under `## Notes for the reviewer`, or add it in this PR. If nobody has decided on the feature, tell the user before you open the PR.
   - **Bug fix** when the old behaviour was a mistake, against the reference documentation or the plain intent; **Breaking change** when it changes behaviour the reference documentation describes, or breaks the structure of errors (their codes, fields, payload, JSON envelope or exit codes); **Change to undocumented detail** when the reference documentation does not describe it, such as the SQL Prisma sends. Improving what an error or warning says, what it suggests next or how Prisma handles the failure is not a **Breaking change**, documented or not, unless it breaks the structure of errors: tick **Bug fix** when the old one was a mistake, and **Change to undocumented detail** otherwise.
   - **Security fix** and **Dropped support** (a Node.js, TypeScript, database or driver version whose maker has ended support) are exceptions of their own: tick whichever applies (both, if one change is both) instead of **Breaking change** for the same change. For example, a security fix that removes support for a driver version its maker no longer supports ticks both **Security fix** and **Dropped support**. A pull request with a separate breaking change ticks both.
   - Rejecting contract, config or command input an earlier release accepted is a **Bug fix** only when the input was accepted by mistake, or a **Security fix** or **Dropped support**; otherwise it is a **Breaking change** instead, never a change to undocumented detail, because the compatibility promise covers whatever an earlier release accepted there, documented or not. Other input, such as query arguments, follows the usual rule: breaking only if the reference documentation described it as accepted. For example, refusing a config key that was silently ignored by mistake is a bug fix; refusing one the docs described is a breaking change. Tick **Rejects input that an earlier release accepted** as well in every case. See [Rejected input](../../docs/releases/README.md#rejected-input).
   - A security fix goes through a private security advisory, not a public pull request opened with this skill; see [`SECURITY.md`](../../SECURITY.md).

   [Kinds of change](../../docs/releases/README.md#kinds-of-change) has the full definitions. If you cannot tell which applies, tick the one you think most likely and say why under `## Notes for the reviewer`.

4. **`## How it fits together`** — the narrative, built bit by bit. 3–6 numbered steps that walk the reader from substrate to delivery. Each step should have a clear job (e.g. "lift the substrate", "add the codecs", "widen the operator surface", "prove against live infra"). Inline ADR links where relevant.

   - **Multi-flow variant:** if the system has multiple semi-independent flows (e.g. a user flow + an author flow + an enforcement mechanic), use multiple `## How X works` subsections instead of one `## How it fits together`. One subsection per flow, in the order a reader would learn the system.

5. **`## Behavior changes & evidence`** — one bullet per observable change. Each bullet:
   - Leads with the change in plain, user-observable language.
   - Anchors to **1–3 implementation files** (not all of them) using GitHub-friendly relative links.
   - Cites **1–2 evidence files** (tests / fixtures / e2e).
   - Avoid dumping every file in the package. The change map should be distributed across these bullets, not pasted as a separate section.
   - **System-design variant:** if the PR ships a mechanism without yet shipping observable behavior (e.g. dormant CI gate, placeholder content), replace this section with `## What lands in this PR` and a short commit-by-commit table (commit subject + one-line "what it adds"). Mention the AC count + link to the spec for the scoreboard; do not paste raw AC-IDs.

6. **`## Notes for the reviewer`** (the gotchas) — the template's heading, so the body has one such section, not a second `## Reviewer notes`. Strongly recommended. The 3–6 things you most expect a careful reviewer to push back on, surfaced proactively. Things that belong here:
   - Largest commit / largest diff and what to spot-check.
   - Decisions that look surprising on the diff but are deliberate (and why).
   - Pre-existing flakes / out-of-scope footnotes the reviewer will otherwise raise.
   - Pre-existing issues surfaced but not fixed in this PR; flagged as follow-up.
   - Project artefacts left on disk for review and their close-out plan.

   Place this near the top of the long-form sections — it's the most useful section to a skimming reviewer, so don't bury it after every other section.

7. **`## Compatibility / migration / risk`** — SPI / API / behavioral compatibility notes. For small PRs, fold this into `## Notes for the reviewer` instead of carrying it as its own section.

8. **`## Verification`** (or `## Testing performed` per the template) — list the suites you ran on the final HEAD, one per line, with the count of cases / tasks where useful. Note any flakes that reproduced and were ruled pre-existing.

9. **`## Follow-ups`** — Linear tickets or doc notes for deferred work. Skip if there are none; don't pad.

10. **`## Alternatives considered`** — final section. Each bullet names an alternative we genuinely weighed and why we didn't take it. Pull alternatives forward from any ADRs or design discussions so the reader doesn't have to click through. Frame as alternatives (decisions we made), not as "non-goals" (scope statements).

11. **`## Checklist`** — the template's checklist, with each item marked `[x]` only if true. Today: DCO sign-off, tests updated, Skill update section filled in.

#### Forbidden / discouraged patterns

- **Don't open with abstract prose.** The body opens with the Linear close line, immediately followed by `## At a glance` and its concrete code sample. No "Intent" paragraph in between.
- **Don't paste a "Change map" section near the top** that lists every file. File links belong distributed across the narrative steps and behavior bullets where they have context.
- **Don't dump file paths in behavior bullets.** Each bullet gets at most ~3 implementation anchors and ~2 evidence anchors. If a section needs more, it's two changes — split the bullet.
- **Don't bury major decisions inside other sections.** If the PR carries a substantive framework change alongside a feature, the framework change must be enumerated in `## Summary` so a reader can't skim past it.
- **Don't conflate "non-goals" with "alternatives considered".** Non-goals are scope statements ("we didn't ship X"); alternatives are decisions ("we considered X and chose Y because Z"). The PR ends with the latter.
- **Don't include reviewer-coaching phrases** ("anchor", "read this first", "tl;dr"). Write like a normal narrative.
- **Don't paste auto-generated review-tool comments** in the body you author. They're appended automatically by bots after creation.

#### Drafting workflow

1. Run the `drive-pr-walkthrough` skill for the current branch vs base — `"$BASE_BRANCH...HEAD"` with the `BASE_BRANCH` resolved in Step 1, falling back to `"origin/$BASE_BRANCH...HEAD"` exactly as Step 1's commands do (`main...HEAD` when `BASE_BRANCH` resolves to the default) — and write `walkthrough.md` to disk. That skill lives in [prisma/ignite](https://github.com/prisma/ignite), not in this repo. If it is not installed, either install it with `npx skills add prisma/ignite/skills/.pilot --skill '*'` (the command the root `CLAUDE.md` documents) or derive the walkthrough from the diff yourself. The walkthrough provides raw material — narrative steps, behavior changes, evidence links — but its default section order is **not** the PR shape. You will restructure it.
2. Write the PR body to disk as a working file (e.g. `wip/pr-<num>-body.md`) following the **Required structure** above. Reuse the walkthrough's narrative, behavior bullets, and evidence links where they fit; restructure to lead with the code sample and the decision, and to end with alternatives.
3. **Adjust links for GitHub**:
   - Keep helpful link text (file paths, optionally line ranges).
   - Use GitHub-friendly relative paths (e.g. `path/to/file.ts`); strip local-editor suffixes like `:12-34`.
4. Apply the **forbidden / discouraged patterns** check above to the draft.
5. Run the **fresh-eyes self-review** (Step 5) as a separate pass — it catches structural problems the forbidden-patterns check doesn't (buried lead, ungrounded jargon, alternatives-up-front).

### Step 5: Fresh-eyes self-review

Before pushing, do a fresh-eyes pass on the draft body. Imagine you're a teammate without context on the design discussion. The skill's "decision-led, narrative" structure is a target shape; this step is the gate that catches cases where the first draft missed it.

For each check, if it fails, **rewrite the draft** before pushing — don't ship and rely on review feedback to catch it.

- **Grounding first.** Does the body open with a concrete artefact (code sample, real on-disk shape, CLI invocation) within the first screenful, after `## Linked issue`? If a fresh reader would have to read 3+ paragraphs of decision-prose before seeing a real example, the grounding is missing.
- **Lead with the decision.** Is the headline sentence — *"this PR ships X"* — present and unmissable in `## Summary`? If the deliverables are diffused across bullets and a reader can't pin down "what's being shipped" on first scan, the lead is buried.
- **Alternatives at the end, not the start.** Each "we did X, which avoids Y" sentence is rationale relative to a thing the reader has now seen. If the rationale appears *before* the reader sees what we built, it adds cognitive load (now they have rejected alternatives to model alongside the actual deliverable). Move all such content to `## Alternatives considered`.
- **Jargon grounded by example.** Project-internal terminology (e.g. "co-shipping discipline", "in-flight minor", "transition-label split") is fine *iff* the at-a-glance / how-it-works sections have introduced the underlying mechanic first. Otherwise it's noise to a fresh reader.
- **Reviewer notes near the top.** If you have "the gotchas" content, is `## Notes for the reviewer` placed before the long-form sections (e.g. `## What lands in this PR`, `## Verification`)? It's the most useful section to a skimming reviewer.
- **Don't presuppose the spec.** Phrasings like "the decisions that shape this PR", raw AC-IDs (`AC22, AC23, AC28`) or FR-IDs (`FR21`), or "the spec calls out" presuppose the reader has read the spec. Either rephrase ("we built X because Y") or summarise as a count + link to the spec.
- **No duplicate content with the commits.** A `## What lands in this PR` commit table is fine, but don't *also* paste a "Change map" listing every file. Pick one summary surface; let the diff carry the rest.

### Step 6: Push and Create

Open the PR directly — **do not ask the user to confirm the title or body first**. The skill's quality bar is the structure, the forbidden-patterns checklist, and the fresh-eyes pass; running through those in your own head is the gate, not a confirmation prompt. (If the user wants changes after the fact, they will tell you and you can edit the PR via `gh pr edit`.)

1. **DCO sign-off check.** Before pushing, verify every commit has a `Signed-off-by:` trailer — the repository's PR template's checklist requires it and the DCO status check will block merge:

   ```bash
   git log "$BASE_BRANCH..HEAD" --format='%h %s%n  %(trailers:key=Signed-off-by,valueonly)'
   ```

   If any commit shows an empty `Signed-off-by` line, retroactively sign every commit:

   ```bash
   git rebase --signoff "$BASE_BRANCH"
   ```

   This rewrites SHAs, which is safe pre-push. After the rebase, push as normal.

2. Ensure the branch is pushed to remote (`git push -u origin HEAD` if needed).
3. Create the PR using the body file:

   ```bash
   gh pr create --title "<type>(<scope>): <description>" --body-file wip/pr-<num>-body.md
   ```

   (Use `--body-file` rather than a heredoc to avoid quoting/escaping pitfalls with backticks and code samples. Stage the body file under `wip/` — gitignored — so the live PR matches what the user reviewed.)

4. Return the PR URL to the user.

## Don't Do

1. Don't paste diff stats or long file lists — focus on intention and semantics.
2. Don't write reviewer-coaching phrases ("anchor", "read this first", etc.). Prefer a normal narrative.
3. Don't open the description with prose — after `## Linked issue`, the body must move straight into `## At a glance` and its real code sample. `## Kind of change` comes after `## Summary`, not before `## At a glance`.
4. Don't bury substantive secondary changes (e.g. framework reorders alongside a feature) — enumerate them in `## Summary`.
5. Don't end the description with "non-goals" — end with `## Alternatives considered`, framed as decisions you weighed.
6. Don't ask the user to confirm the PR title or body — open the PR. They can ask you to edit it after.
7. Don't ask the user for the Linear ticket — infer it from the branch name, conversation, or recent commits per Step 2. Only ask if all three sources genuinely fail.
8. Don't put the Linear ticket ID in the title. The title is in conventional-commit `type(scope):` form; the ticket goes in `## Linked issue`.
9. Don't presuppose the spec. Avoid raw `AC-NN` / `FR-NN` IDs, "the spec calls out", "as the spec promises", and similar phrasings — a fresh reader doesn't have the spec to hand. Either rephrase to plain language or link to the spec the first time the term appears.
10. Don't put alternatives anywhere but `## Alternatives considered`. "We did X to avoid Y" rationale is alternatives content; it adds cognitive load when it appears before the reader has seen what we built.
11. Don't push without checking DCO sign-off (Step 6.1). Catching it after the PR is open creates a noisy force-push and a churn cycle on the DCO check.
