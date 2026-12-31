# Agents — Prisma 8

Welcome. This is a contract‑first, agent‑friendly data layer.

## Start Here

- [Documents](docs/README.md) — Decisions and guides, by subject
- [Architecture Overview](docs/Architecture%20Overview.md) — High-level design principles
- [Testing Guide](docs/Testing%20Guide.md) — Philosophy, patterns, and commands
- [Rules Index](.agents/rules/README.md) — All agent rules organized by topic
- Onboarding: [Getting Started](docs/onboarding/Getting-Started.md), [Repo Map & Layering](docs/onboarding/Repo-Map-and-Layering.md), [Conventions](docs/onboarding/Conventions.md), [Testing](docs/onboarding/Testing.md), [Common Tasks Playbook](docs/onboarding/Common-Tasks-Playbook.md), [Cursor Cloud Agents](docs/onboarding/Cursor-Cloud-Agents.md)

## The design of Prisma ORM

**Before you design, build, review or debug something, read the page of its [subject](docs/README.md#contents).** Its principles also decide what no rule mentions. **Then search for decisions:**

1. `recall search 'transaction' 'commit' 'savepoint'`: name every word that could be used. Each line is an *Entry*, such as a decision, and its cases. Read them all: one for "every database" also applies to MongoDB. If there are too many, use narrower words, or read them in parts: `| sed -n '1,30p'`, then `'31,60p'`. An Entry says how the product is meant to be, so check the code before you rely on it.
2. If the first line says `not in the model:`, also read the pages named last that concern your task.
3. If nothing applies, decide from the principles, and say so.

**If your task conflicts with a decision, stop and tell your user.** `recall downstream <ID>` shows what depends on it. To review a pull request, search on `main`.

If `recall` is missing, or can't use the `format` of `recall.yaml`: `uv tool install prisma-recall==0.11.1`. If that fails, search `docs/` as text, and say so.

**Before you change a page in `docs/` or record a decision,** read [how to do it](docs/onboarding/Knowledge-Base.md).

## Project Overview

**Prisma 8** is a contract-first data access layer:

- **Contract-first**: Emit `contract.json` + `contract.d.ts` — no executable runtime code generation
- **Composable DSL**: Type-safe query builder (`sql().from(...).select(...)`)
- **Machine-readable**: Structured artifacts that agents can understand and manipulate
- **Runtime verification**: Contract hashes and guardrails ensure safety before execution

## Where skills and rules live

The repo keeps a single canonical home for each kind of agent surface, with presentation symlinks that satisfy the paths each harness expects.

- **Skills — canonical home:** `skills-contrib/<skill-name>/SKILL.md`. These are the tracked, deliverable source-of-truth files.
- **Skills — presentation symlinks:** `.claude/skills/<skill-name>` and `.agents/skills/<skill-name>` are symlink directories pointing into `skills-contrib/`. They exist so the various agent harnesses (Cursor, Claude Code, …) can find the skills at the paths they expect. Both symlink trees are gitignored.
- **Skills — wired post-install:** the symlink trees (and any tooling-specific copies) are materialized by the `prepare` script in [`package.json`](./package.json), which runs `skills add ./skills-contrib --skill '*' --agent universal claude-code -y`. After `pnpm install`, `.claude/skills/` and `.agents/skills/` are populated. If you add a new skill under `skills-contrib/`, re-run `pnpm install` (or just the prepare hook) to wire it into the tooling locations. `pnpm lint:skills` validates skill frontmatter in CI.
- **Drive upstream in ignite:** `drive-*` skills and the [Drive process](https://github.com/prisma/ignite/blob/main/docs/engineering/drive-process.md) live in prisma/ignite (`skills/.pilot/`); install with `npx skills add prisma/ignite/skills/.pilot --skill '*'`. This repo keeps only `drive/` project-context overlays; reviewers read `drive/code/README.md`, `drive/calibration/`.
- **Rules — canonical home:** `.agents/rules/<rule-name>.mdc` — the only tracked copy (rule files must end in `.mdc`). The `.cursor/rules/` and `.claude/rules/` trees are gitignored presentation mirrors containing only relative symlinks back into `.agents/rules/`.
- **Rules — wired post-install:** like skills, the symlink trees are materialized by `prepare` (which runs `node scripts/sync-agent-rules.mjs` after `skills add`). After `pnpm install` the trees are regenerated. A rule added only to `.cursor/rules` is gitignored and silently lost, so **always add it under `.agents/rules/`** and run `pnpm rules:sync`. `pnpm lint:rules:symlinks` enforces tree/canonical consistency in CI.
- **Practical implication for editors and sub-agents:** when amending or authoring a skill or rule, **edit at the canonical path** (`skills-contrib/` for skills, `.agents/rules/` for rules) — not at the symlinked path. `git status` reports the canonical path, so edit there.

## Golden Rules

- **Never change the framework domain** (`packages/1-framework`). If a design needs to, stop and tell the operator: `.agents/rules/never-change-the-framework-domain.mdc`.
- **Node.js version**: Use the shell's Node — do not run `nvm`/`fnm` or any version switcher. Source of truth is the root `package.json` `engines.node`. If the shell's `node -v` doesn't satisfy that, report that the shell is misconfigured (e.g. user should set their default Node in their version manager, or use Volta) — don't try to switch it yourself.
- Use `pnpm`, not `npm`. Never use `npx`.
- Build with `pnpm build` (delegates to Turbo). After changing exported types in a workspace package consumed elsewhere, run `pnpm build` to refresh `dist/*.d.mts` before validating downstream TypeScript. Never build single packages: a partial build leaves stale `dist`.
- For typecheck/test, use the local `pnpm typecheck` / `pnpm test` scripts rather than writing `tsc`/`vitest` invocations from scratch.
- Use arktype, not zod.
- Never add file extensions to imports in TypeScript.
- Don't add comments if avoidable, prefer code that expresses its intent; prefer links to canonical docs over long comments.
- Backwards-compat exports only for GA APIs: `.agents/rules/no-backward-compatibility.mdc`.
- Always write tests before creating or modifying implementation.
- Don't reexport from one file in another, except in `exports/` folders.
- Don't branch on target; use adapters: `.agents/rules/no-target-branches.mdc`.
- Keep tests concise; omit "should": `.agents/rules/omit-should-in-tests.mdc`.
- In sql-orm-client tests, assert the whole result shape (`toEqual`/snapshot) with explicit `select`: `.agents/rules/sql-orm-client-whole-shape-assertions.mdc`.
- Keep docs current (READMEs, rules, links): `.agents/rules/doc-maintenance.mdc`. Before a doc change that teaches or claims something is done, run the `doc-review` skill.
- `Decimal`/`bigint`/int8 exist to hold values a JS number would round, so never convert one to a number for convenience without proving it exact, nor override `valueOf`/`Symbol.toPrimitive` to make operators work; use `BigNumber`'s own methods (`a.lt(b)`).

## Typesafety rules

- Never use `any`.
- Never use `@ts-expect-error` outside of negative type tests; never use `@ts-nocheck`.
- Never suppress biome lints.
- Minimize type casts: prefer explicit types that make casts unnecessary. If unavoidable, narrow the cast as far as possible — never cast a whole object/class when casting one property would suffice.
- No bare `as` in production code. Use `blindCast<T, "Reason">` or `castAs<T>` from `@internal/utils/casts`; see the `no-bare-casts` skill for the decision tree. `as const` and test files are exempt. The `no-bare-cast` plugin + CI ratchet enforce no per-PR cast increases.

## Common Commands

```bash
pnpm build                 # Build via Turbo
# Full suites: CI runs them; locally, run your packages' tests (.agents/rules/running-tests.mdc)
pnpm test:packages         # Package tests
pnpm test:integration      # Integration tests (PGlite + mongodb-memory-server, no external DB)
pnpm test:e2e              # E2E tests (also self-contained)
pnpm test:all              # Everything
pnpm coverage:packages     # Coverage (packages only)
pnpm lint:deps             # Validate layering/imports — fix violations, never bypass
pnpm fixtures:check        # Use this rather than ad-hoc emit-and-diff
```

## Core Concepts

### Contract Flow

1. **Authoring**: Write `schema.psl` or use TypeScript builders → canonicalized Contract IR
2. **Emission**: Emitter validates and generates `contract.json` + `contract.d.ts`
3. **Hydration**: `contractFromJson` (facade `/static`) validates `contract.json` into the typed contract
4. **Usage**: DSL functions (`sql()`, `schema()`) accept the contract and propagate types

### Key Patterns

- **Type Parameter Pattern**: JSON imports lose literal types. Name the `contract.d.ts` type where the JSON enters — `contractFromJson<Contract>(contractJson)`, then `postgres({ contract, url })`; `validateSqlContractFully<Contract>(contractJson)` in client-less tests. Never a generic like `SqlContract<SqlStorage>`.
- **ExecutionContext**: Encapsulates contract, codecs, operations, and types. Pass to `schema()`, `sql()`, `orm()`.
- **Interface + factory pattern for stateful services**: Stateful services (registries, runtimes, adapters, drivers) expose an interface plus a `createX()` factory; the implementing class stays package-private, unless another package has to extend it, and consumers depend on the interface, never it. See [TypeScript and Architecture Patterns](docs/reference/typescript-patterns.md#interface-based-design-with-factory-functions).
- **Three-layer polymorphic IR for AST/IR class hierarchies**: AST/IR nodes (Contract IR, Schema IR, migration ops) go framework interface → family abstract base → target concrete classes. Concrete classes are the target's exported IR alphabet and call `freezeNode(this)` in their constructor; target packs add entity kinds via `AuthoringContributions.entityTypes` (see [`docs/reference/typescript-patterns.md`](docs/reference/typescript-patterns.md) § "AST/IR class hierarchies"). The layers, and the JSON on disk: [Data Contract](docs/architecture%20docs/subsystems/1.%20Data%20Contract.md#in-memory-representation-polymorphic-ir-class-hierarchy).
- **Capability Gating**: Features like `returning()` require capabilities in the contract; gating is enforced at authoring time.
- **Builder chaining**: Methods return new instances — always chain calls.
- **Column access**: Use `table.columns.fieldName` to avoid conflicts with table properties.

### Package Organization

Organized by **Domains → Layers → Planes**:

- **Domains**: Framework (target-agnostic), SQL, Document, Targets, Extensions
- **Layers**: Core → Authoring → Tooling → Lanes → Runtime → Adapters
- **Planes**: Migration, Runtime, Shared

See `architecture.config.json` for the complete mapping and `pnpm lint:deps` to validate.

## Frequent Tasks

- Shape and deliver a project (spec → plan → implement): run `drive-start-workflow`; methodology in [prisma/ignite](https://github.com/prisma/ignite/blob/main/docs/engineering/drive-process.md); project artifacts live under `projects/` (see [`projects/README.md`](projects/README.md))
- Cut the next npm minor release: `.agents/skills/publish-npm-version/SKILL.md` ([`docs/oss/releasing.md`](docs/oss/releasing.md))

## Check requests and proposals against the vision

Before you judge a feature request or pull request, or propose a feature or solution, read the [purpose](docs/design/purpose.md), the [vision](docs/design/00-purpose/vision.md) and [Declined features](docs/design/subjects/declined-features.md), then judge it by [direction fit](docs/oss/pr-triage.md#step-5--direction-fit).

## Ask First

- Significant refactors to rule scope (`alwaysApply`) or architecture docs.
- Changes that affect demo, examples, or CI.

---

**Remember**: Focus on clear docs that reflect implemented behavior.
