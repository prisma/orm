# Developing Prisma 8 skills

Contributor guide for the Prisma 8 skills cluster. If you are *using* the skills, read [`README.md`](./README.md) and stop here. If you are *authoring or maintaining* a skill in this cluster, read this file first.

## What this tree is

Skills that teach an LLM agent how to operate Prisma 8 end-to-end. The usage surface is one consolidated skill: [`skills/prisma-8/SKILL.md`](./prisma-8/SKILL.md) is the runtime-matched entry point (its `description:` frontmatter fires on any Prisma 8 work) and routes via its routing table into workflow-scoped reference files under [`skills/prisma-8/references/`](./prisma-8/references/) — one user goal per reference file. Upgrading is part of the same skill: [`references/upgrade-app.md`](./prisma-8/references/upgrade-app.md) and [`references/upgrade-extension.md`](./prisma-8/references/upgrade-extension.md) carry the two flows, and the per-transition instructions they replay live under [`prisma-8/upgrading/app/upgrades/`](./prisma-8/upgrading/app/upgrades/) and [`prisma-8/upgrading/extension/upgrades/`](./prisma-8/upgrading/extension/upgrades/).

## Design principles

The consolidated shape is deliberate. These principles govern every change to the published skills; a change that regresses one of them needs an explicit reason in the PR.

### One skill, not a cluster

The usage surface is exactly one installable skill. Agent runtimes match skills against the user's prompt by `description:` — a cluster of sibling skills forces each description to carve out its own trigger territory, and the boundaries drift, overlap, and misfire as the cluster grows. One skill means one activation decision ("is this Prisma 8 work?") followed by an explicit routing step the skill itself controls.

**A new top-level skill needs a structural reason, not a topical one.** The upgrade flows used to be two sibling skills because their install ref policy differed (always-`main` vs version-pinned); now that the skill ships inside the packages, every copy is version-matched by construction and that reason is gone. A new workflow, feature area, or extension is a new reference file plus a routing-table row, never a new sibling skill.

### Progressive disclosure

`SKILL.md` is the only always-loaded content, so it must earn its context budget. It carries three things: the activation description, the routing table, and the canonical mental model — nothing else. Everything workflow-specific lives in a reference file that is loaded only when its routing-table row matches. API detail, worked examples, pitfalls, and capability gaps all belong at the reference layer.

The test for placement: *would every Prisma 8 task benefit from the agent having read this?* If yes, it may live in `SKILL.md`. If only some tasks would, it goes in a reference file.

**The exception: cross-cutting gotchas.** A fact that defies a reasonable assumption — and that the agent has no obvious trigger to look up before it acts — needs to be read *before* the agent hits the situation, not after. A reference file only loads once its routing-table row matches, so a surprising fact scoped to one reference is fine there (its own *Common Pitfalls* section covers it). A surprising fact that cuts across workflows — the kind where an agent already committed to a plan under a wrong assumption has no reason to go back and check a reference it never routed to — belongs in `SKILL.md` itself. The Mongo ORM addressing rule (`db.orm.<collection>` uses storage names, not PSL model names) is the existing example: it lives in `SKILL.md`'s canonical-model paragraph, not buried in `references/queries.md`, because an agent that already assumed model-name addressing has no reason to open the queries reference to find out it's wrong. Keep this tier small — it is competing for the same ~150-line budget as everything else in `SKILL.md`.

### Length budgets

- **`SKILL.md`: ~150 lines.** It is an index and a mental model, not a manual. If it is growing, content is leaking up from the reference layer — push it back down.
- **Reference files: ~200–350 lines.** Below that range, consider whether the file earns its routing-table row or should merge into a sibling. Above it, split into a companion reference (the `queries.md` → `queries-postgres.md` / `queries-mongo.md` split is the template) and link the companions from the parent reference's routing row.
- **`description:` frontmatter: one activation trigger, not a keyword dump.** The 1024-character registry limit is a ceiling, not a target. The description answers "does this skill apply to the current work?"; the per-workflow trigger phrases (CLI flags, error codes, feature vocabulary) live in the routing table's *Triggers* column, where there is room to be exhaustive.

### Point at the source of truth instead of copying it

Where a fact can be *queried* — from the framework source, the installed packages, or the CLI itself — a reference file should teach the query, not transcribe the answer. Transcribed API detail goes stale silently; a lookup procedure stays correct as the framework moves. This is the same principle as *concepts-over-procedures* below, applied to content: prefer *"ask the system with `command --flag`"* over a table of memorised outputs, and prefer `--help` pointers over restating flag lists.

The long-term direction is for versioned API documentation to ship inside the published `@prisma/orm-*` packages, with reference files shrinking toward routing plus lookup method. Until that lands, reference files still carry API content inline — which is why the lockstep rule below (skill updates ship in the same PR as framework-surface changes) is load-bearing.

## Authoring rules

These rules are load-bearing for the cluster. A new skill or a skill rewrite that doesn't honour them is a defect, not a style preference. Where this list differs from the general Prisma 8 contributor guide, this list takes precedence *for files under `skills/`*.

### Verify the tool surface as you author, not afterwards

**Every CLI flag, command name, error code, config key, and file path you cite must be verified against the framework source before the sentence ships.** Authoring against an imagined tool surface — *"`db migrate --dry-run` probably exists; it's standard"* — is how the most common defect class in this cluster gets in: a confidently-worded claim about an API that doesn't ship. The agent the skill teaches will not catch it (the skill is what the agent loads instead of re-deriving the API); reviewers catch it only if they happen to check.

Verify *during* drafting, not at the end. The first draft of the `migration-review.md` pilot — written with the stated goal of "verify the tool surface before authoring" — still introduced three fabricated claims: a `--dry-run` flag on `db migrate`, a "long-running operation" classifier that doesn't exist, and a destructive-op confirmation prompt on `db migrate` (the prompt lives on `db update`). None of the three were caught by the author; all three were caught only by review. The lesson is that a final "verify pass" doesn't work — the verification step has to fire *at each tool-surface claim, while drafting it*, so the temptation to extrapolate from a similar command is gone before it leaves a trace in the file.

Use ripgrep against the framework source as you write. Verifying a flag:

```bash
rg "option\('--<flag>" packages/1-framework/3-tooling/cli/src/commands/<file>.ts
```

Verifying a command:

```bash
rg "new Command\('<name>'\)" packages/1-framework/3-tooling/cli/src/
```

Verifying a diagnostic code:

```bash
rg "code: '<CODE>'" packages/1-framework/3-tooling/cli/src/commands/<file>.ts
```

If the search returns nothing, the surface does not ship. Name the gap in *What Prisma 8 doesn't do yet* and route the user to `references/feedback.md`. Do not paper over the gap with a plausible-looking incantation.

### Teach concepts, not procedures

**The principle: teach the system's mental model and show the queries that reveal each piece of state. Reserve rigid step-by-step procedures for the rare case where there's literally one safe path and any deviation is costly.**

Procedural workflow sections — *"step 1: run X; step 2: read Y; step 3: if Z, do W"* — teach the agent to follow a memorised script. When the situation drifts from what the script's author anticipated, the agent escalates or confabulates. Concept-based sections — *"the concept is X; ask the system about it with `command --flag`"* — teach the agent to *compose* the right action from the model. Concept-based sections cover more ground in fewer words and degrade gracefully on situations the author didn't anticipate.

**Symptoms a workflow section is wearing concept's clothes but is actually procedural:**

- More than three numbered steps.
- The section names two states whose names don't appear in the skill's *Key Concepts*.
- The section can't be rewritten as *"the concept is X; ask the system about it with `command --flag`."*

**The carve-out.** Some operations are genuinely one-safe-path (data-loss-risk migrations, irreversible operations, security-critical sequences where the agent must not improvise). Those workflow sections may be procedural — explicitly say *"this is the one-safe-path case"* in the section header so future maintainers don't strip the steps thinking they're cargo-culted.

*Terminology note:* this rule and the general skill-authoring notion of "favor procedures over declarations" (teach a reusable method instead of transcribing one instance's answer) are compatible, not competing — they use "procedure" for opposite things. This rule's "procedure" is a rigid, memorised step-script (avoid it). The general notion's "procedure" is the generalizable *method* itself (prefer it over a one-off answer). A concept block plus the query that reveals state satisfies both: it's a method, not a rigid script.

#### Worked example — `references/migration-review.md`

The pilot rewrite of [`skills/prisma-8/references/migration-review.md`](./prisma-8/references/migration-review.md) is the canonical worked example for this principle in this cluster. Before that rewrite, the skill contained:

- A five-step *"diamond convergence procedure"* for resolving concurrent migrations.
- A four-step *"detect that main advanced"* workflow.
- Procedural recipes for setting up refs, applying refs, and checking ref status.
- Factually wrong tool surface (it referenced `migrations/refs.json`, `migration ref set --env`, etc. — APIs that don't exist).

After the rewrite, the same ground is covered by one *Key Concepts* block that names the moving parts (**origin** = live contract signature, **destination** = ref or contract head, **migration graph** = path between them) and three short workflow sections that say *"the navigation is X → Y; ask the system about it with `migration status --to <name> --db $URL`."* Diamond convergence collapsed from five steps to one paragraph: *"it's the normal `edit → plan → migrate` loop applied to the post-merge state; port any data-transform logic from the abandoned `migration.ts` over."* The skill is 175 lines instead of 266, and an agent reading it can resolve situations the original five-step procedure didn't anticipate.

The file later gained *Workflow — bring `main` into your branch*, a numbered workflow labelled as the one-safe-path case: there the order of the steps decides whether the deploy plans from the right contract and keeps every data change. The concept sections around it are still the template; that workflow is the carve-out above applied, not a return to the five-step procedure. `references/deployed-migrations.md` labels its two workflows the same way.

Read the diff if you want a before/after; read the rewrite itself if you want the template for new workflow sections.

### Show façade-only imports in user-authored code

**The principle: every Prisma ORM import a user types in their own source files comes from the published façade, `@prisma/orm-<target>/<subpath>`, or from an extension's own package, `@prisma/orm-extension-<name>/<subpath>`. The one exception is `definePrismaConfig` in `prisma.config.ts`, which comes from the CLI's `prisma/config`. A user's `package.json` lists one façade, the platform packages it names as peer dependencies (`@prisma/orm-framework`, `@prisma/orm-family-*`, `@prisma/orm-target-*`, `@prisma/orm-toolchain`), one package per extension, and `prisma` as a development dependency; it does not list `@prisma/cli-engine`, which `prisma` brings. They list the platform packages so the application holds one copy of each (a monorepo whose applications are on different Prisma versions can still get two; see [ADR 329](../docs/architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md#consequences)), but they never import them in a file they own.**

The façade packages exist for this reason. `@prisma/orm-postgres/config` exposes a `defineConfig({ contract, db, extensions, migrations })` that bakes in `family`/`target`/`adapter`/`driver` and auto-routes `.prisma` vs `.ts` contract paths — so the user writes two imports instead of seven. `@prisma/orm-postgres/contract-builder` re-exports the TS-builder surface. `@prisma/orm-postgres/control` exposes `createPostgresControlClient({ connection, extensions })`. `@prisma/orm-postgres/runtime` does the same for the runtime client. The Vite plugin is the façade's `vite-plugin-contract-emit` entry.

**Never write a repository workspace name.** The skill ships inside the published packages, and the `@internal/*` names this repository uses for its workspace packages do not exist on npm. `pnpm lint:consumer-internal-imports` fails when a prose line in `SKILL.md`, a file under `references/`, a pending upgrade fragment, or a published upgrade guide for a release after `8.0.0-rc.24` names an `@internal/*` package. In `SKILL.md` and `references/` it also fails on an `@prisma/orm-*` entry that the package does not export; an upgrade guide may name such an entry, because it has to name what a release removed. `detection` patterns and codemod scripts in upgrade instructions are exempt (see [`upgrade-instructions/README.md`](../upgrade-instructions/README.md#checks)), and guides up to `8.0.0-rc.24` keep the names they shipped with. `packages/0-shared/publish-surface/src/shells.ts` maps each workspace package to the published entry that carries it; use it to find the published name.

**The framework-rendered exception.** Some files in a user's project are written *by* the framework, not by the user — chiefly `migrations/<scope>/<timestamp>/migration.ts`, which `prisma migration plan` renders. Those files import from the façade's `/migration` subpath (`@prisma/orm-postgres/migration`, `@prisma/orm-sqlite/migration`). A skill describing those files should:

1. Make explicit that the imports are framework-managed.
2. Not show those imports as if the user typed them.

**Worked example — the contract skill re-audit.** Commit `e41f02c1b` rewrote every user-authored example in `references/contract.md` against the façade. The `prisma.config.ts` example went from seven imports across the platform packages to two: today `@prisma/orm-postgres/config` and `@prisma/orm-extension-pgvector/control`. The TS builder example uses `@prisma/orm-postgres/contract-builder`, with `@prisma/orm-postgres/family` and `@prisma/orm-postgres/target` as the `family`/`target` packs (a less-obvious façade subpath worth knowing about). At the time the façades still had workspace names, so the diff shows those; the published names above are what to write now.

The example apps in `examples/` import the published façades and are the canonical worked references; cite them when a skill needs a concrete example to point at.

### Other authoring rules

These are well-trodden but worth listing in one place:

- **`description:` frontmatter is a runtime matcher, not marketing prose.** Only the consolidated `SKILL.md` carries frontmatter; its description fires on any Prisma 8 work. Per-workflow trigger phrases — CLI flags, error codes, feature names, foreign-tool vocabulary a user would type — live in the routing table's *Triggers* column, and a new reference file must add its row there.
- **One workflow per reference file.** File size is bounded by the per-file line ceiling. If a workflow grows past it, split into a companion reference (the queries → queries-postgres/queries-mongo split is the template) — don't sprawl.
- **Provide a default, not a menu.** When more than one tool or approach would work (PSL vs. the TS builder, `db update` vs. `migration plan`, which query lane for a given target), commit to the one that's the recommended path for the common case and state it first. Mention the alternative briefly, as an escape hatch with the condition under which it applies — don't present both as equally-weighted options and leave the choice to the agent. An agent handed a menu without a default either guesses or asks; a stated default lets it proceed.
- **Omit what the agent already knows.** Every sentence should teach something the agent wouldn't get right without it: a Prisma 8-specific convention, a non-obvious constraint, the actual verified tool surface. Don't explain what a foreign-key constraint is, what a connection pool does, or other general engineering or database knowledge the agent already has — that's editorial padding that pushes genuinely load-bearing content further from the top of the file and erodes the length budgets above. When rewriting or extending a reference file, apply the test explicitly: *would the agent get this wrong without this sentence?* If no, cut it.
- **`What Prisma 8 doesn't do yet` is mandatory.** It names a concrete gap, describes today's workaround, and routes to `references/feedback.md`. Never confabulate an API that doesn't exist.
- **No cross-reference links that drift.** When a reference file links to a sibling, link by reference path (`references/<topic>.md`), not by line range.
- **Skill content ships in lockstep with the framework.** Stale skill content is worse than no skill. When a PR touches framework surface a skill references, the skill update is part of the PR scope, not follow-up work.

## Page names that stay

An app made by create-prisma has an `AGENTS.md` with a short index: for each thing a user may ask for, it names one page of this skill, such as `prisma-8/references/queries.md`. The app's owner has that file from then on, and nobody rewrites it. `prisma skills sync` replaces the skill with every upgrade, so a page that we rename or remove leaves the index of every such app pointing at nothing.

The list of these paths is `INDEXED_SKILL_PAGES` in [`scripts/validate-skills.mjs`](../scripts/validate-skills.mjs), and `pnpm lint:skills` fails when one is missing.

- **To move what a page covers,** keep a page at the old path that leads to the new one.
- **To add a page to the list,** do it once a release has the page, in the pull request before the one where an index names it. The promise starts when users can link to the page.
- **The folder keeps the name `prisma-8` for as long as we support Prisma 8,** because it is part of every one of these paths. The name carries the major version, so a Prisma 9 would bring its own folder beside it. If the name ever changes, leave a `SKILL.md` at the old path that leads on, and keep `prisma-8` out of `RETIRED_SKILL_NAMES` in [`skill-sources.ts`](../packages/1-framework/3-tooling/cli/src/commands/init/skill-sources.ts), because `prisma orm init` deletes the folders named there.

**Agents reach these pages without the routing table.** Elsewhere, this guide has agents come through `SKILL.md` and its table. The index sends them to `SKILL.md` first and then straight to a page. `SKILL.md` comes first because it holds the warnings for every task, such as never to reset a database. The index names the page because agents read `AGENTS.md` without choosing to open it, while many opened a page of the skill and skipped `SKILL.md`. So a page on the list has to make sense to an agent that did not come through the table.

## Authoring workflow

1. Read [`README.md`](./README.md) for the user-facing scope of the skills.
2. Read [`skills/prisma-8/references/migration-review.md`](./prisma-8/references/migration-review.md) for the worked example of concepts-over-procedures.
3. Draft the reference file, **verifying each tool-surface claim against the framework source as you write it** (see *Verify the tool surface as you author* above for the ripgrep commands). The shape:
   - A routing-table row in `SKILL.md` as the matcher (CLI flags, error codes, feature names — all verified).
   - Preamble + canonical mental-model headline.
   - *When to Use* / *When Not to Use*.
   - *Key Concepts* — name the moving parts.
   - *Workflow* — for each workflow, *concept block + the query that reveals state*.
   - *Common Pitfalls*.
   - *What Prisma 8 doesn't do yet* — concrete gap + workaround + route to `references/feedback.md`.
   - *Reference Files* (when applicable; the migration-review skill omits this and points at `--help` instead).
   - *Checklist*.
4. Re-read your workflow sections against the symptoms in *Teach concepts, not procedures*. Procedural? Rewrite as concept + query.

## Journey tests

[`journey-tests/`](./journey-tests/) contains Markdown checklists for the workflows the cluster supports. Each checklist names the prompt, the example app, and the expected end-state. Tests are run by hand against an example app and a configured agent runtime; cross-runtime automation is deferred.

When you add or rewrite a skill workflow, add or update a journey test that exercises it end-to-end.

## Where to surface defects

- **Skill content drift / staleness** — fix in-PR or open a follow-up under this project / Linear ticket. Don't merge a framework-surface change without the skill update.
- **Skill cluster scope or shape issues** — surface to `tech-lead` (orchestration) or the `skill-specialist` lens (cluster shape). See the [persona library](https://github.com/prisma/ignite/blob/main/skills/.curated/drive-agent-personas).
- **Framework affordance gaps the skill is papering over** — file via the feedback flow in `references/feedback.md` or open the Linear ticket directly. Don't bury an affordance gap as a workaround in a skill body without naming it in *What Prisma 8 doesn't do yet* and routing the user to feedback.
