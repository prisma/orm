---
type: Undivided Page
title: "Prisma 8 CLI Style Guide"
description: "Decides what all commands have in common: which output goes to stdout and stderr, JSON results, exit codes, flags, questions to the user, consent to destructive changes, error layout and redirects for removed commands. Also explains how `init`, `db verify` and `db sign` run, and how the code for this is built. The part on the code names helpers that were deleted."
x-belongs-to: "/design/subjects/command-line.md"
---

# Prisma 8 CLI Style Guide

> The rules on this page are binding. Its steps and its descriptions of the code are not. It belongs to [Command line](design/subjects/command-line.md). <!-- recall -->

This guide defines how Prisma 8's CLI behaves and looks. It exists to keep our developer experience consistent across commands and packages while aligning with our architecture: contract‑first, deterministic, agent‑friendly.

For the architectural view of the CLI (distribution, command surface, init pipeline, programmatic API, layering), see the [CLI subsystem doc](architecture%20docs/subsystems/11.%20CLI.md).

## Principles
- Human‑first TTY output; CI/agents get deterministic, parseable output.
- Deterministic behavior: stable exit codes, structured error codes, and JSON schemas.
- Errors that explain themselves: each tells the user why it happened, and what to do next, if there is something that they would do there.
- Respect boundaries: migration vs runtime plane, and family hooks for family‑specific logic.
- Minimal ceremony: tasteful color/symbols; clack-like decorations are ok; banners only for `init`.

## Command Taxonomy
- Group commands by domain/plane with noun → verb phrasing.
  - `contract emit`
  - `migration plan | check | status`
  - `db verify | sign`
- Aliases: we will add flat verb aliases later for common flows, but the canonical shape is domain‑first.
- No colon (`db:sign`) forms; prefer space‑separated subcommands. Optional short group aliases (e.g., `db`) are fine; avoid long forms (e.g., `database`).

## Output Style
- Tone: friendly‑approachable, polished, concise. Symbols only (no emojis).
- Symbols: success `✔`, error `✖`, warn `⚠`, info `ℹ`, step `›`, arrow `→`.
- Colors: success=green, error=red, warn=yellow, info=cyan, accent=magenta, secondary text=dim.
- Paths: Show relative paths from current working directory (not absolute paths) for better readability
- Banners: only for `init` (first‑run experience). Otherwise, focus on getting work done.
- Respect `NO_COLOR`, auto‑disable color/spinners in non‑TTY and CI. Use `--color` flag to force color when needed.

## Output Conventions: Composable CLI Output

The CLI follows the Unix convention of separating human-readable decoration from machine-readable data. `@prisma/cli-engine` renders every command, and the output format depends only on flags, never on whether stdout is a terminal:

- **Without `--json`**: the human card (fields, trees, summaries, spinners, warnings, errors) goes to stderr, and the command's data lines go to stdout. A pipe, a file or `$(…)` receives only the data lines. When stdout and stderr are the same terminal, the engine leaves the data lines out so the screen does not show the result twice.
- **With `--json`**: stdout carries one JSON envelope, and nothing else. `--quiet` and `--verbose` do not change it. A pipe never switches to JSON on its own.

### Rules

1. **Each command declares its data lines** in its presentation's `stdout`. A command that prints none declares `noDataLines(reason)` and says why. `test/orm/command-stdout.test.ts` fails on an empty `stdout` without a reason.
2. **Data lines are a stable interface.**
   - Fields are tab-separated and come in the order the [CLI README](../packages/1-framework/3-tooling/cli/README.md#piped-output) documents.
   - A command's `stdout` presentation gives each line as an array of fields. `@prisma/cli-engine` writes an absent value as an empty field, escapes a backslash, tab, newline or carriage return inside a value, and joins the fields with tabs.
   - A command that prints a document, such as `contract print`, declares `printsDocument: true` and gives its lines as strings, written as they are.
   - A command that prints a document only when a flag is given declares `printsDocument: true` on that flag. `migration graph` prints data lines, and under `--dot` a DOT document, so its `--dot` flag declares it.
   - Paths are relative to the working directory.
   - New fields are only appended; changing or reordering a field is a breaking change.
3. **Never write data to stderr** — the human card is context for a person.
4. **Never write decoration to stdout** — it breaks pipes, `$(...)` captures, and `> file` redirects.
5. **`--help` and `--version` are data when explicitly requested.** When the user invokes `prisma --help` (or any subcommand `--help`) or `prisma --version`, the rendered text **is** the data the caller asked for and goes to **stdout** with exit code 0. This makes `prisma --help | less`, `prisma --help > usage.txt`, and `diff <(prisma --help) <(prisma --version)` all work as expected — matching POSIX, GNU coreutils, git, and npm. **Help printed as part of an error** (unknown command, missing subcommand, bad flag) is decoration around that error and goes to **stderr** with the corresponding non-zero exit code. The user did not invoke `--help` in those cases — the CLI is voluntarily showing usage to help them recover, which is decoration. Same printed bytes; different invocation intent; different stream.

The engine's own convention is in the `@prisma/cli-engine` README.

## Verbosity & Flags
- Defaults: concise informational output in TTY with tasteful color/spinners.
- Quiet: `-q/--quiet` (errors only).
- Verbose: `-v/--verbose` (debug: timings, resolved config), `--trace` (deep internals, stack traces).
- JSON: `--json` outputs single JSON object to stdout.
- Interactivity: `--interactive`/`--no-interactive`. Defaults to `process.stdout.isTTY`. `-y/--yes` accepts prompts.
- Env toggles: `PRISMA_DEBUG=1` ≅ `-v`, `PRISMA_TRACE=1` ≅ `--trace`.
- CLI flags take precedence over env vars.

> **Future**: If long-running streaming commands are introduced, `--json` may auto‑select NDJSON for those commands, and `--json=object|ndjson` override syntax can be re‑introduced.

## Help & Usage
- **Styled Help Output**: Help output uses the same styled format as normal command output for consistency:
  - Root help (`prisma --help`): Shows the CLI title with subcommands listed
  - Command help (`prisma db verify --help`): Shows `<command> ➜ <description>` with options, subcommands, and docs URLs
  - Help formatters are in `packages/1-framework/3-tooling/cli/src/utils/formatters/` (multiple focused modules)
- **Routing**: explicit `--help` (and `--version`) prints to **stdout** with exit code 0; help printed as part of an error (unknown command, missing subcommand, bad flag) prints to **stderr** with the corresponding non-zero exit code. See [Output Conventions](#output-conventions-composable-cli-output) rule 8 for the rationale.
- **Fixed-Width Columns**: All two-column output (help, styled headers) uses fixed 20-character left column width for consistent alignment
- **Text Wrapping**: Right column wraps at 90 characters using `wrap-ansi` for ANSI-aware wrapping that preserves color codes
- **Default Values**: Options with default values display `default: <value>` on the following line (dimmed)
- **ANSI-Aware Formatting**: Uses `string-width` and `strip-ansi` to measure and pad text correctly, accounting for ANSI escape codes
- **Parameter Labels**: Styled headers show parameter labels with colons (e.g., `config:`, `contract:`)
- Include 1–2 copy‑pastable examples by default.
- Show aliases and defaults inline for options.
- Enable "Did you mean …" command suggestions.

## Command Suggestions
- When an unknown command is entered, the CLI suggests the closest match using Levenshtein distance.
- Suggestions appear only when the edit distance is within 40% of the input length (minimum 2).
- Up to 3 tied suggestions are shown.

## Errors
- Codes: dotted `NAMESPACE.SUBCODE` (e.g., `CONFIG.CONTRACT_MISSING`, `MIGRATION.UNFILLED_PLACEHOLDER`, `CONTRACT.SIGNATURE_ROW_CORRUPT`, `CLI.UNKNOWN_FLAG`). The namespace *is* the category — there is no separate `domain`. Namespaces come from the closed list in [ADR 239](architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md), which also carries the crosswalk from the retired numeric `PN-DOMAIN-NNNN` codes.
- Human layout (TTY):
  - First line: `✖` concise summary + code
  - Why: one line cause
  - Next: one `→` line per entry in `nextActions`, label first, command after it. Until the `fix` → `nextActions` sweep completes, the human renderer still prints the single `Fix:` prose line instead; the `→` block replaces it once every raise site carries actions.
  - Where: `file:line` when applicable
  - More: hint to rerun with `-v`/`--trace`; docs link by code (`www.prisma.io/docs/orm/reference/error-reference/<CODE>`)
- JSON shape: the envelope's `error` (and each entry of `diagnostics`) is one diagnostic, `{ code, severity, summary, why, nextActions, where: { path, line }, meta, docsUrl }`, inside `{ formatVersion, ok: false, commandId, exitCode, error, diagnostics, nextActions }`. Each `nextActions` entry is `{ kind: 'run-command' | 'open-url' | 'user-choice' | 'edit-file' | 'done', label, command?, commands?, url?, reason? }`. It replaces the freeform `fix` string — see [ADR 239](architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md#remediation-is-typed-not-prose). The field is always present in JSON output and is `[]` when there is nothing to suggest, so a consumer never has to tell an absent field from an empty array. Omitting `nextActions` is raise-side behaviour only: a producer that has not converted yet carries prose in `fix` and no actions, and the CLI normalizes that to `nextActions: []` when it serializes the envelope, so consumers should keep reading `fix` until the sweep completes ([which surface guarantees what](architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md#which-surface-guarantees-nextactions)).
- A `command` is authored with a `{bin}` placeholder (`{bin} ref set <name> <hash>`) because the library that raises the error does not know which binary the user ran. The CLI substitutes the running binary's name before the envelope is serialized, so `{bin}` never reaches a consumer. Angle-bracket placeholders are different and are left in place: they mark a value only the user can supply.
- Exit code: a structured failure exits `2` (precondition; see [Exit Codes](#exit-codes)), except a user-declined prompt which exits `3`. Only an internal bug or uncaught error exits `1`. A command that **ran to its end and found problems** is not a failure: its findings are diagnostics on a completed result with a documented `4`–`99` exit code, never a thrown error.
- **Missing-input failures**: when a command fails because required flags are missing in non-interactive mode, the envelope MUST set `meta.missingFlags: string[]` listing each missing flag's long form (e.g. `["--target", "--authoring"]`) so callers can react programmatically. `nextActions` SHOULD carry a `run-command` action whose `command` is the same invocation with those flags supplied, copy-pasteable.

## Plans (Rendering)
- Summary header: target, storageHash/profileHash, op count, affected tables, estimated rows.
- Per‑op one‑liners: verb + table + key columns.
- SQL visibility: hidden by default; show with `--show-sql` or at `-v`. Truncate to 10 lines/op; override via `--max-sql-lines <n>`.
- Diffs: unified diff for DDL with `--show-diff` (auto at `--trace`).
- Annotations: inline capability gates; warnings as `⚠`.
- Timings: total + per‑step at `-v`, full timings at `--trace`.
- Params: show placeholders; never print secrets. Sample values only at `--trace` and scrubbed.
- JSON: `--json` for plan output.

## Interactivity
- Interactive by default: `init`, `migrate`, `doctor` (future).
- Non‑interactive by default: `contract emit`, `migration plan`, `migration check`, `db verify`, `db sign`, `migration status`.
- Non‑TTY/CI: never prompt; fail with a structured precondition error if input is required.
- `--interactive`/`--no-interactive` override the TTY detection.
- **Every interactive prompt MUST have a flag-driven equivalent.** A command that requires user input without a corresponding flag is broken in non-interactive mode. Adding a new prompt requires adding the matching flag in the same change.
- **Interactivity is derived from stdin, and the engine owns it.** A run is interactive when stdin is a TTY and the run is not in CI; `--interactive`/`--no-interactive` override that, and the output format never decides it. Commands do not read `process.stdin.isTTY` (or any other stream) themselves — they call `ctx.prompt.*` and the engine settles what happens when there is nobody to ask. A closed stdin (`< /dev/null`, common in CI and AI agents) is therefore non-interactive even when stdout is a TTY.
- **`-y`/`--yes` accepts declared prompt defaults only.** It does NOT consent to data loss, overwriting generated files, or any other destructive action: a consent prompt is structurally undefaultable, so `--yes` cannot answer one. Destructive actions are consented to by name (see [Destructive operation confirmation](#destructive-operation-confirmation)).

### Destructive operation confirmation

Operations that lose data (dropping a table or a column, a type change that can change values), operations that change who can read or write data, overwriting generated files, and overwriting an existing signature contract signature require **explicit consent**. Dropping an object that holds no data, such as an index or a constraint, is `widening` and asks nothing. Consent takes one of two forms:

- **Statements**, for a plan that would lose data or change access. The command asks one question per model, field or storage name at stake, and each is answered with a statement naming it: `--delete <subject>`, `--rename <subject>:<new name>` or `--allow <subject>`. `migration plan` and `db update` use this form.
- **A consent token**, for a command with one thing at stake. The user types the name of the thing being changed, or passes that name as `--confirm <token>`. `init` uses this form.

Consent is separate from the `-y` "accept prompt defaults" mechanism, and no command invents a flag that skips it.

This is a deliberate divergence from clig.dev §Arguments §Confirmation. AI agents and CI scripts routinely pass `-y` to suppress prompts on long-running pipelines; conflating "skip prompts" with "consent to destruction" is a footgun the project has decided to avoid. Typing a name also rules out the other accident a yes/no prompt allows — consenting to the right operation against the wrong database.

#### Rules

- A command whose plan can lose data or change access MUST ask about each subject with `ctx.prompt.statements(questions)`, one question per subject, before it writes or applies anything. A statement that answers no question fails the run with the engine's `CLI.CONSENT_UNUSED`; non-interactively, unanswered questions fail it with `CLI.CONSENT_REQUIRED`, listing each question and the flags that answer it. `--confirm` answers none of these questions.
- A command with one thing at stake MUST ask for it with `ctx.prompt.consent(question, { token })`. The token is the natural noun of what is at stake: the working directory's basename for an `init` re-scaffold. Interactively the user types the token; non-interactively `--confirm <token>` grants it. No consent is given by a `--force`; the one `--force` the CLI has, on `db sign`, consents to nothing destructive (see the exceptions below).
- The question MUST list the destructive operations (or describe them concretely, e.g. "this will overwrite all generated files") so the user can decline knowing what's at stake. A command that cannot fill the list, or cannot derive a token, MUST fail with a structured error rather than ask a question that says nothing or accepts anything.
- The token MUST identify the thing being changed as precisely as the invocation allows. Falling back to something a whole class of runs shares — a target id, a product name — makes one `--confirm` value grant data loss in every project that shares it.
- Non-interactively (closed stdin, CI, `--no-interactive`) without `--confirm`: no prompt is shown; the command fails with the engine's `CLI.CONSENT_REQUIRED` (exit `2`), whose `meta.consentToken` and `nextActions` name the token to pass. A cancelled prompt is `CLI.PROMPT_CANCELLED` (exit `3`); a mistyped token is `CLI.PROMPT_INVALID` (exit `2`).
- `--confirm` is read only when the run is non-interactive or `--yes` is set. A script that runs from a terminal must pass `--no-interactive --confirm <token>`, or it will stop at the prompt.
- Each `--confirm` value grants at most one consent; a command that asks twice needs two.
- The control client takes the same consent programmatically: its `dbUpdate` takes an answer callback for its questions, and its `acceptDataLoss: true` answers every data-loss question and `acceptAccessChanges: true` every access question.

#### Examples

- `db update`: asks one question per model, field or storage name an operation would lose data from, answered by `--delete` or `--rename`, and one per operation that would change who can read or write a model's data, answered by `--allow`; `--no-interactive --delete Legacy --allow User` applies without a prompt.
- `init`: re-running `init` in a directory with a generated `prisma.config.ts` asks the user to type the directory's basename; `-y` alone is not sufficient to authorise overwriting generated files. (The commander-era `--force` retired with the commander shell in the S5 cutover; the engine-hosted `init` uses the consent form above.)
- `db sign`: overwriting a contract signature that holds a different hash happens without consent (the previous hash is reported). This is an intentional exception to the rule above: `db sign` verifies the live schema against the contract before writing, so the overwrite only ever records a contract the database already satisfies. If that ever grows a switch, it takes the consent form above. `db sign --force` is not that switch: it overrides only the change policy's refusal of `db sign`, which consents to nothing destructive, since signing still verifies the schema and changes none of it.

## Config & Environment
- Config file names: `prisma.config.ts|.mjs|.js` (ESM); optional CJS fallback.
- Discovery precedence: `--config <path>` > `PRISMA_CONFIG` > nearest `prisma.config.*` in CWD (no upward search).
- Relative paths inside the config file (`contract` source inputs, `contract.output`, `migrations.dir`) are relative to the config file that wrote them, not to CWD, so `--config ./sub/prisma.config.ts` reads and writes under `sub/`.
- Precedence: flags > config > defaults.
- Env policy: the CLI does not auto‑load `.env`. Apps may do so in `prisma.config.*` and pass values (e.g., `db.connection`).
- Contract source: defined in config; no flag override.
- Contract output directory: `--output-path <dir>` on `contract emit` sets the directory where `contract.json` and `contract.d.ts` are written. The filenames are canonical and not user-controlled. Precedence: `--output-path` flag > `output` in config > derived default (directory of the contract source file). The flag is resolved relative to CWD; `output` in config, like every relative path in `prisma.config.ts`, is resolved relative to the config file that wrote it, whichever directory the command runs from. Each database's `defineConfig` (from `@prisma/orm-postgres/config`, `@prisma/orm-mongo/config` and the others) exposes an `output?: string` option that maps directly to this config field.
- Migration directory: defined in config; no flag override.
- DB Connection: `--db=<URL>` or `config.db.connection`.

## Exit Codes

Exit codes are a **coarse classification** of command outcomes, intended for shell-level branching (`if ! prisma orm ...; then`) and CI gates. Fine-grained discrimination uses **structured error codes** — every structured error carries one, and scripts that need to react to a specific failure mode (e.g. "retry on `CLI.INIT_INVALID_FLAG_VALUE` but fail on `CLI.INIT_MISSING_FLAGS`") MUST match on the error code.

Streams are covered in [Output Conventions](#output-conventions-composable-cli-output): stdout carries the data the caller asked for (including explicit `--help` / `--version`); stderr carries decoration, warnings, errors, and help-as-decoration (e.g. usage hints printed alongside an unknown-command error).

### Reserved (CLI-wide)

These codes have a fixed meaning across every Prisma 8 CLI command. Specific commands MUST NOT redefine them.

| Code | Name | Meaning |
|---|---|---|
| `0` | `OK` | The command completed and found nothing to report. |
| `1` | `INTERNAL_ERROR` | Unexpected internal failure, crash, or bug. The command did not reach a documented outcome. Reserved for "this should not have happened". |
| `2` | `PRECONDITION` | The command could not do its job: bad flags, missing required input, conflicting flags, missing prerequisite file. "Your invocation was wrong, fix it and try again." Matches Linux convention (`misuse of shell builtin`). Never used for problems the command was asked to look for — those are findings; see [Completed with findings](#completed-with-findings). |
| `3` | `USER_ABORTED` | The user explicitly declined an interactive prompt (e.g. did not consent to a destructive overwrite). Distinct from signal-based interruption. |
| `130` | — | Interrupted by SIGINT (Ctrl+C). POSIX convention (`128 + 2`). |
| `143` | — | Terminated by SIGTERM. POSIX convention (`128 + 15`). |

### Command-specific (open-ended)

Codes `4`–`99` are available for command-specific outcome codes. Each command:

- MUST declare its codes in its definition's `exitCodes`, the one place they are declared; `prisma --help --json` lists them. No module exports them per command.
- MUST document each code in its `--help`, package `README.md`, or both.
- SHOULD claim one only when a script would act on that outcome differently from other failures; any other failure exits `2`.
- SHOULD pick names that describe an **outcome shape** (`INSTALL_FAILED`, `VERIFY_DRIFT`, `PLAN_HAS_DESTRUCTIVE_OPS`), not a specific cause.

The same numeric value MAY mean different things in different commands (e.g. `db verify`'s `4` is drift or a signature finding, `migration check`'s `4` is an integrity failure). Exit codes are always interpreted in the context of the command that produced them; the error code disambiguates within the class.

Codes `100` and above are reserved for runtime-environment signals (POSIX `128 + N`) and MUST NOT be claimed by a command.

### Completed with findings

A command settles one of two ways: it **completes** — it ran to its end and has a result, good news or bad — or it **errors**, meaning it could not do its job. The `4`–`99` band belongs to the first case.

When a command was asked to look for problems and found some, those problems are its **result**, not an error. `migration check` finding integrity violations, `db verify` finding drift, a lint pass finding hits — each of these completes, exits its own documented code in the `4`–`99` band, reports what it found in its result's `outcome` (named values, such as `db verify`'s `match`, `signature-mismatch` or `schema-drift`), and carries the individual problems as **diagnostics** in the completed envelope. A result never has an `ok` of its own. A diagnostic has the same fields as an error envelope (dotted `code`, `severity`, `summary`, `why`, `nextActions`, `where`, `meta`, `docsUrl`) minus `ok`. It is pure data: never thrown, no stack.

Rules:

- A command MUST NOT throw to report a finding, and MUST NOT exit `2` for one. `2` is reserved for "I could not do my job" — `migration check` exits `2` when it cannot resolve the migration reference you named, not when the graph it checked has a dangling ref.
- A `severity: 'error'` diagnostic MUST come with a non-zero exit code, so a shell pipeline does not read a clean `0` over a reported error. Warnings alone MAY exit `0`. Errors and warnings give only [advice the user can follow](design/principles.md#advice-the-user-can-follow-it-fits-who-gets-it-where-and-how-often).
- Scripts that need to know *which* problem was found MUST match on the diagnostic's dotted code. The exit code says only which class of outcome occurred.

The taxonomy behind this — errors, findings, and bugs — is [ADR 239](architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md#exit-codes).

### Promoting a command-specific code to CLI-wide

If a category of failure recurs across multiple commands and would benefit from a stable cross-command meaning, it MAY be promoted into the reserved range. Promotion is a breaking change to any command that already used that numeric code in the open range, MUST renumber every prior use, and MUST be flagged in release notes. Treat command-specific codes as conventionally stable, like any other public API.

### Why both exit codes and error codes?

Exit codes are the right tool for shell pipelines: they're a single integer, every shell understands them, and matching on them is one line of bash. They MUST stay coarse — pipelines built on exit-code matching are surprisingly common, and a small reserved core is enough for almost every shell-level decision.

Structured error codes (`CLI.INIT_MISSING_FLAGS`, `MIGRATION.UNFILLED_PLACEHOLDER`, etc.) are the precise channel — every structured error carries one. Scripts that need to discriminate between two specific failure modes that share an exit code MUST match on the error code, not the exit code.

## Removed-verb redirects

When a verb or flag is removed from the CLI surface (e.g. during a surface refactor that promotes a subcommand to top-level, or splits a flag-overloaded verb into separate verbs), the CLI MUST emit a **targeted redirect** rather than a generic "unknown command" error. The redirect:

- exits `2` (`PRECONDITION`),
- prints `Unknown command: <name>` (or `Unknown option: <flag>`) followed by a single `Use \`<bin> <new-form>\` instead.` line on stderr (the engine renders the invoking bin), and
- does **not** execute the new verb on the user's behalf (the redirect is a diagnostic, not a backwards-compat alias).

Implementation: redirects are data on the command family (`RedirectSpec` in `src/orm/family.ts`); `@prisma/cli-engine` consults them before command resolution and substitutes `{bin}` in the replacement with the invoking bin's name. This keeps the redirect tied to a verb-and-flag form that is no longer registered while letting the new form's own help text and error envelopes work normally.

Concrete examples (from the migration CLI verb refactor, TML-2546). Each entry below is one row in the redirect table; the left column is the old form (no longer registered), the right column is the new top-level form:

| Removed form | Redirect target |
|---|---|
| `migration` `apply` | `migrate --to <contract>` |
| `migration` `ref` (`set` / `list` / `delete`) | `ref` (`set` / `list` / `delete`) |
| `migration status` with `--graph` | `migration graph` |
| `migration status` with the removed all/limit flags | `migration log` |
| `migration status` with `--ref X` | `migration status --to X` |

## JSON Semantics

The rules are prisma/prisma-cli's ADR 0008 (What a script may depend on). In short:

- `--json` prints one envelope on stdout, whatever the TTY: `{ formatVersion, ok, commandId, exitCode, result | error, diagnostics, nextActions }`. `ok: true` carries the command's `result`; `ok: false` carries `error`, one diagnostic nested in the envelope (`code`, `severity`, `summary`, `nextActions`, and optionally `why`, `where`, `meta`, `docsUrl`). It is never a flat `{ ok: false, code }` object. `--quiet` and `--verbose` do not change it.
- Without `--json`, a pipe receives only the command's data lines on stdout: tab-separated fields for a list, `key<TAB>value` lines for a show, or a bare value. The human card still goes to stderr. Piping does not enable JSON; JSON needs `--json`.
- A `result` is an object of data. It has no `ok` of its own, no sentence (`summary`, warnings as text), no timings, and does not repeat its input. An absent value is left out, never `null`; where a reader needs to know why, a field with named values says so (such as `migration status`'s `origin`).
- One concept has one name in every command: a space is `spaceId`, a migration `{ dirName, migrationHash, from, to }`, the database target `{ familyId, id }`, a ref `{ name, hash, invariants, policies }`, a contract's hashes `contract: { storageHash, profileHash }`, a signature `signature: { storageHash, profileHash }`, and a path is named as a path (`path`, `sourcePaths`), never `dir`. New names go into prisma-cli's output names list in the same change.
- A fixed set of values is a closed `enum` in the schema, also when it has a description, unless the code marks it open (`NonExhaustive`); an open set is a string whose description lists the known values. The known values are read from the constant or type that owns them, so a new value cannot leave the schema behind.
- One command has one result type; a flag may add fields but never swaps the shape. Findings and warnings are diagnostics in the envelope, each with a dotted code listed in the [error reference](reference/error-reference.md) with its `meta`.
- **Each command's result MUST have a schema.** It is an arktype type in `packages/1-framework/3-tooling/cli/src/orm/output/`; `pnpm --filter @internal/cli schemas:write` writes it as a JSON Schema to `output-schemas/`, `@prisma/orm-toolchain` publishes it as `cli/<command>-output.schema.json`, and the command declares that path as its `outputSchema`. Each command's tests check its real `--json` result against the type.

## Database Commands
- `db verify` (canonical):
  - Loads config + contract, connects via `--db` or `config.db.connection`.
  - Default mode checks contract signature presence, `storageHash`/`profileHash` equality, target match, then runs schema verification.
  - `--signature-only` performs signature-only verification.
  - `--schema-only` skips signature checks and verifies only that the live schema satisfies the contract.
  - `--strict` makes schema verification fail when the database includes elements not present in the contract.
  - `--signature-only` cannot be combined with `--schema-only` or `--strict` (exit code 2, `CLI.INVALID_VERIFY_MODE`). `--schema-only --strict` is valid.
  - Non‑interactive; single JSON with `--json`.
- `db sign` (canonical):
  - For every contract space (the application's and each extension's), runs the schema verification that `db verify --schema-only` runs (non-strict) and skips the signature checks, since the database being signed usually has no signature yet. A space that fails is not signed; the other spaces are still signed, and the run fails at exit 2 with `MIGRATION.SIGN_SPACES_NOT_SIGNED`, whose `meta` lists how every space ended, with each unsigned space's finding beside it as a diagnostic.
  - Writes or updates the signature of every space that verified, in one transaction on PostgreSQL and SQLite: missing signature → insert; same hash → no‑op; different hash → overwrite, reporting the previous hash.
  - Then writes each signed space's contract into its snapshot store and advances its `db` ref to the signed hash (`--advance-ref <name>` picks another ref). Unlike `db init` / `db update`, `--db` does not suppress this — signing never mutates the schema, and adoption normally runs against the real database via `--db`. `--no-advance-ref` signs without writing any ref or snapshot; combining it with `--advance-ref` is `CLI.ADVANCE_REF_ARG_CONFLICT` (exit code 2). Human output names the advanced ref and, when it existed, the previous hash; JSON is `{ spaces, advancedRefs }`: each space with its `spaceId`, its `outcome` (`created`, `updated` or `unchanged`), its `contract` hashes and, when `updated`, its `previous` hashes.
  - No migration package is written.
  - Options: `[contract]` positional or `--contract <ref>` (hash, prefix, ref name, migration directory name or path, or `<dir>^`; both accept the same forms; defaults to the emitted `contract.json`; both together is `CLI.CONTRACT_ARG_CONFLICT`), `--db <url>`, `--advance-ref <name>`, `--no-advance-ref`, `--force` (signs a database whose change policy permits only migrations; it overrides only that refusal, still verifies every space, keeps the recorded policies, and no error or advice suggests it).
  - Exit codes: 0 every space signed; 2 the command could not run (unresolvable contract reference, no emitted contract, unreachable database, conflicting flags), or it left a space unsigned. `db sign` changes the database, so it is not a check and claims no finding code.

## Init Flow
- `prisma orm init` is the greenfield-app entry point (distinct from `prisma db init`, which adopts an existing database).
- The target: `--target` takes a short name from the list of target packages Prisma vouches for (`postgres`, `mongodb`, with their aliases) or the name of a package that lists the `prisma-orm-extension` keyword. Without `--target`, the picker lists the known packages and an entry for typing another package name. Everything about the target comes from the package's init contribution ([ADR 325](architecture%20docs/adrs/ADR%20325%20-%20init%20gets%20everything%20about%20a%20database%20from%20its%20facade.md)).
- Order: init installs the target package first, then asks the remaining questions: the authoring mode (only the modes the package offers; none when it offers one), the schema location (default `src/prisma/contract.prisma`), and, on a re-init, the consent token. Nothing is asked between naming the target and installing it.
- Detects the package manager from lockfiles (`pnpm-lock.yaml`, `yarn.lock`, `bun.lock`/`bun.lockb`) and `package.json#packageManager`, falling back to npm. It installs the target package with `dotenv` (and, for a listed package, its drivers), later the drivers the contribution names, and `prisma` plus `@types/node` as development dependencies. It then writes the Prisma lines it wants into `package.json` itself, since a package manager's `add` writes its own range prefix, and runs the package manager's plain install once if that changed the file. The project does not list `@prisma/cli-engine`; `prisma` brings it. Then it runs `prisma contract emit` programmatically to produce `contract.json` and `contract.d.ts`.
- Scaffolds:
  - `prisma.config.ts` at the project root: `definePrismaConfig` from `prisma/config` wrapping the target package's `defineConfig` under an `orm` key.
  - The starter contract (PSL or TypeScript) and `db.ts` beside it, under `src/prisma/` by default.
  - `contract.json` and `contract.d.ts`, from the emit step.
  - `prisma-8.md`, a short quick reference, and `.env.example` with `DATABASE_URL`.
  - `tsconfig.json`, and idempotent updates to `.gitignore`, `.gitattributes` and the `package.json` scripts.
- After-init output: a short header, the files written, and the next steps, which `--json` carries as the envelope's `nextActions`. A failed dependency install or contract emit fails the run (`CLI.INIT_INSTALL_FAILED`, `CLI.INIT_EMIT_FAILED`, exit `2`), naming in `meta` what it already changed: `filesWritten`, `filesDeleted`, `filesRenamed`, and on an emit failure `packagesInstalled`.
- Re-init: when the project already has any file init would replace (`prisma.config.ts`, the starter contract, `db.ts` or the quick reference), init asks the user to type the directory's basename (or `--confirm <name>`) before it overwrites the generated files.
- `--skip-install` installs nothing: the target package must already be installed. Init writes the files and prints the install and emit commands.
- Refusals before any file is written: a `--target` that is neither a short name nor a valid package name, a package that does not list the `prisma-orm-extension` keyword (checked before the install), a package with no `init` entrypoint, an authoring mode the package does not offer. A refusal after the install says what the install added to `package.json` and how to remove it.
- Artifacts: commit `contract.json` and `contract.d.ts` to VCS by default.

## Flag Conventions
- Kebab‑case long flags; negation via `--no-<flag>` for booleans.
- Short aliases only for high‑frequency flags: `-v`, `-q`, `-y`, `-h`, `-V`.
- Numbers are plain (`--max-sql-lines 10`); durations use `--timeout-ms`.
- Global flags: `--json`, `-v/--verbose`, `--trace`, `-q/--quiet`, `--interactive`, `--no-interactive`, `-y/--yes`, `--color/--no-color`, `--config <path>`, `--db <url>`.
- Per‑command examples:
  - `contract emit`: `--contract <path>`, `--out <dir>`, `--show-sql`, `--show-diff`.
  - `migration plan`: `--out <dir>`, `--show-sql`, `--show-diff`, `--max-sql-lines <n>`, `--yes`.
  - `db sign`: `[contract]` / `--contract <ref>`, `--db <url>`, `--advance-ref <name>`, `--no-advance-ref`, `--force`.
  - `db migrate`: `--db <url>`, `--to <contract>`, `--advance-ref <name>`, `--no-advance-ref`.
  - `db init`, `db update`: `--db <url>`, `--advance-ref <name>`, `--no-advance-ref`, `--dry-run`.

## Rationale
- Predictable, human‑oriented text with clear errors; mirror determinism and actionable messages while avoiding heavy codegen.
- Simple flags and migration UX; adopt concise help and guardrails while remaining contract‑first.
- Minimal flair; banners only for `init`.
- Prefer noun → verb command taxonomy (`db sign`, `db verify`) over colon commands for consistency.
- Follow established Node CLI best practices: short flags, colored output that respects environment, and robust help/usage.

## Loading Indicators & Spinners
- **When to use**: Show spinners for remote operations (database connections, network requests) that may take time.
- **Implementation**: Report progress through the command's progress reporter (`src/orm/progress.ts`); the engine draws the spinner on stderr. Spinners are automatically suppressed when piped (`!isTTY`), in `--quiet` mode, or with `--json` output.
- **Delay threshold**: Spinners use a 100ms delay threshold — they only appear if the operation takes longer, avoiding flicker for fast operations.
- **Output format**: Success message with elapsed time: `✔ Operation name (123ms)`. Failure: `✖ Operation name (failed)`.
- **Nested operations**: Rendered as step lines rather than separate spinners.

## Graceful Shutdown
- SIGINT (Ctrl+C) and SIGTERM are handled at CLI startup via a shared AbortController.
- First signal: aborts in-flight operations, starts a 3-second grace period for `finally` blocks to close connections.
- Second signal: force-exits immediately with code 130.
- Active spinners auto-cancel with "Interrupted" message on abort.

## Testing & Accessibility
- Width/wrapping: measure visible width, wrap long lines (use `string-width`, `wrap-ansi`, `strip-ansi`).
  - Fixed 20-character left column width for all two-column output (help, styled headers)
  - Right column wraps at 90 characters using `wrap-ansi` for ANSI-aware wrapping
  - Use `string-width` to measure display width and `strip-ansi` to remove ANSI codes when needed
- Non‑TTY: disable animations/spinners; fall back to plain lines.
- i18n readiness: avoid baked‑in ASCII art; keep text compact and translatable.
- Security: never print secrets; scrub parameters and connection strings.

## Quick Reference
- Global: `--json`, `-q`, `-v`, `--trace`, `--interactive`, `-y`, `--config <path>`, `--db <url>`.
- Commands:
  - `contract emit --contract prisma/contract.ts --out src/prisma`
  - `migration plan --name add-users-table`
  - `migration check`
  - `migrate --to production --db $DATABASE_URL`
  - `db verify --db $DATABASE_URL`
  - `db sign --db $DATABASE_URL --contract production`
  - `ref set production abc123`

## Internal Architecture
- **GlobalFlags / CommonCommandOptions** (`src/utils/global-flags.ts`): Parsed flags shared by all commands. `CommonCommandOptions` is the base interface for command option types.
- **addGlobalOptions()** (`src/utils/command-helpers.ts`): Registers global flags and help formatter on any Command. All commands use this instead of inline `.option()` calls.
- **Shutdown** (`src/utils/shutdown.ts`): Global AbortController for SIGINT/SIGTERM. Exposes `shutdownSignal` for cancellable async operations.
- **Formatters** (`src/utils/formatters/`): Output formatting split into focused modules — `emit.ts`, `errors.ts`, `verify.ts`, `migrations.ts`, `styled.ts`, `help.ts`, and shared `helpers.ts`.
- **Progress Adapter** (`src/utils/progress-adapter.ts`): Converts control-api progress events into Clack spinners on stderr.

---

This guide is the single source of truth for CLI behavior. When in doubt, prefer the defaults here and keep the UX friendly, informative, and consistent with our contract‑first architecture.
