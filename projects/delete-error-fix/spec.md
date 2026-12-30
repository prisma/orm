# Delete `fix` from Prisma ORM's errors

**Open:** whether an old `fix` from an already published extension is turned into next actions until version 9 ([Extensions that are already published](#extensions-that-are-already-published)). Only the last pull request depends on it.

One change to ADR 239 comes with this work: `nextActions` stays optional in version 8 ([Types and options](#types-and-options)).

## Purpose

An error of Prisma ORM can carry its advice in two fields: `fix`, a paragraph of prose, and `nextActions`, a list of labelled actions. This project deletes `fix`, so that there is one place for advice, and everything that only `fix` says today still reaches the reader. `fix` is a bug and is deleted in an 8.x release (TML-4613). It gets no deprecation period, and Prisma doesn't go on filling it with text generated from `nextActions`.

- [ADR 239](../../docs/architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md), "Remediation is typed, not prose": advice is a `nextActions` array, because an agent should not have to parse English to find the command to run.
- The same ADR, "Alternatives considered": keeping both fields for good is rejected, because "two indefinitely-supported remediation fields guarantee they eventually disagree".

## Problem

ADR 239 planned to replace `fix` by `nextActions` in each error. That was never finished, and it harms the reader in two ways.

- **Advice is lost today.** When an error has both fields, the command line shows only the next actions. For a damaged contract snapshot (`SNAPSHOT_REMAKE_ADVICE` in `format-version.ts`), `fix` explains three ways to repair it, and the reader sees one: "Restore the snapshot from version control". This is TML-4069.
- **Commands hide in prose.** Most errors have only `fix`. The command line turns each line of it into a `user-choice` action, so an agent that looks for a `run-command` action finds none, even where the text names the command.

At 945d165b78, 592 places under `packages/*/src` set a `fix` property, a few of them on internal values that are not errors. At least 70 set it next to `nextActions`, and 13 only copy it from another error.

## Outcome

- No error of Prisma ORM has `fix`, in its type or at runtime.
- Whoever meets an error that Prisma ORM raises, on the command line, in `--json`, in an editor or in a `catch`, gets at least the advice they got before, apart from advice that was wrong. There is one more exception: code that reads `command` itself gets `{bin}` where `fix` said `prisma`, and has to replace it, as the example in the release note shows. `CONTRACT.SIGNATURE_ROW_CORRUPT` already needs that in 8.0.1.
- For errors of extensions that are already installed, that depends on the first decision above.
- Advice that names a command, a page or a file does so in a form that a program can read.

## The rule for converting advice

Removing `fix` from an error and writing its `nextActions` is one edit. An edit never leaves an error with both.

**Fact that shapes the rule:** the command line's renderer, `@prisma/cli-engine` 0.12.5, prints an action as `→ <label>: <command or url>`. It prints neither `reason` nor `commands`. Advice that stands only there reaches `--json` and not a person. So conversion puts advice in `label`, `command` and `url` only.

Apply these steps in order.

1. **Take out the causes.** A sentence is advice when it tells the reader what to do, when or how to do it, what effect it has, or where to read about it. Any other sentence is a cause: it stays true if the reader does nothing. A cause moves to the end of `why`. It is dropped only when the message or `why` already says it.
2. **Split the advice into actions.** Give a part its own action when it has its own command, its own URL or its own named file to change. Everything that is left between those parts stays together. Text without any of the three is one action, even when it offers alternatives ("Use --name to pick a different name, or delete the existing directory and re-run."), and keeps its text word for word. Text that already stands on separate lines keeps one action per line.
3. **Pick the kind of each action.**

   | Kind | When |
   | --- | --- |
   | `run-command` | The part tells the reader to run a command that they can copy. The command goes in `command`, complete, with `<angle brackets>` for a value only the reader knows. |
   | `open-url` | The part tells the reader to follow a page. The address goes in `url`. |
   | `edit-file` | The part tells the reader to change a file that it names, such as `prisma.config.ts`, `package.json` or a path. |
   | `user-choice` | Everything else, including a change to the application's own code, such as "Pass a BigNumber". |

   One exception: a command that changes a database, and that the text allows only if the database's change policy permits it, is a `user-choice` with the command in its label, when the code that raises the error hasn't read the policy. A program that runs the first command it finds must not change a database that forbids it. The same holds for a command that changes a database in an error whose code doesn't know the `--db` and `--config` of the run: run as it stands, it could change another database.

   `done` is not used by a conversion.
4. **Write the label.** Keep the old words. Change them only where the split needs it: remove the command or URL that moved to its own field, start a later alternative with "Or" and a later step with "Then", and drop the full stop before a command or URL. When one sentence covers several commands, repeat the shared condition in each label, and turn its effects into a clause after a semicolon, or into brackets when the label ends with the command. A condition, a warning, an effect or an example stays in the label of the action it belongs to. A command that is only mentioned, not advised, stays in the label.
5. **Order the actions** as the reader carries them out: what must happen first comes first, and otherwise the old order stays. An ordered sequence of commands is one action per command, not `commands`.
6. **Don't add a step for "run the command again".** When it only ends another step, it stays in that step's label, unless the text spells out the command to run.

**Prisma's own commands:** a `command` always writes `{bin}`, never `prisma`, also where the old text says `prisma` or names a Prisma command without either. ADR 239 gives the reason: the libraries don't know which binary the user ran. A `label` keeps the word that the old text has.

### Examples from the code

**A command and a file** (`orm/db/prepare.ts`).

```ts
// before
fix: 'Run `{bin} contract emit` to generate contract.json, or update `contract.output` in prisma.config.ts',
// after
nextActions: [
  { kind: 'run-command', label: 'Generate contract.json', command: '{bin} contract emit' },
  { kind: 'edit-file', label: 'Or update `contract.output` in prisma.config.ts' },
],
```

**A cause inside `fix`** (`DRIVER.NOT_CONNECTED`, `sql-runtime.ts`).

```ts
// before
why: 'close() was called on this runtime, or on the client or connection that owns it. An await using scope calls close() when it ends.',
fix: 'Await every query, transaction and prepared statement before close(). The usual cause is a query returned without await from an await using scope.',
// after
why: '… An await using scope calls close() when it ends. The usual cause is a query returned without await from an await using scope.',
nextActions: [{ kind: 'user-choice', label: 'Await every query, transaction and prepared statement before close().' }],
```

**Several steps with a command and a page** (`errors/src/migration.ts`).

```ts
// before
fix: `${options.rewrite} Or, if the migration is not applied, delete its package and run \`migration plan\` again. The upgrade entry \`${upgradeEntry}\` shows the new shape: ${UPGRADE_GUIDES_URL}`,
// after
nextActions: [
  { kind: 'user-choice', label: options.rewrite },
  { kind: 'run-command', label: 'Or, if the migration is not applied, delete its package and plan it again', command: '{bin} migration plan' },
  { kind: 'open-url', label: `The upgrade entry \`${upgradeEntry}\` shows the new shape`, url: UPGRADE_GUIDES_URL },
],
```

**Both fields, and `fix` says more** (`SNAPSHOT_REMAKE_ADVICE`). "No release of Prisma wrote this file" and "A command writes a contract snapshot only where none exists, so emitting the contract again does not change it" are causes and go to `why`. They are added to the `why` that `missingWhy` gives.

```ts
// before
fix: 'No release of Prisma wrote this file. Restore it from version control. A command writes a contract snapshot only where none exists, so emitting the contract again does not change it. If it is the snapshot of the emitted contract, you can instead delete its folder and write it again: `{bin} db migrate --advance-ref db` writes it when a migration ends at that contract, after applying any pending migrations to the configured database, and `{bin} db sign` writes it when none does, after checking that the configured database matches contract.json and recording that in the database; each also moves the db ref to that contract. If it is the head snapshot of an extension, delete its folder and run `{bin} contract emit`, which writes it again from the installed extension and also emits contract.json from the contract source.',
nextActions: [{ kind: 'user-choice', label: 'Restore the snapshot from version control' }],
// after
why: `${missingWhy(kind, problem)} No release of Prisma wrote this file. A command writes a contract snapshot only where none exists, so emitting the contract again does not change it.`,
nextActions: [
  { kind: 'user-choice', label: 'Restore the snapshot from version control' },
  { kind: 'user-choice', label: 'Or, if it is the snapshot of the emitted contract and a migration ends at that contract, delete its folder and write it again (this applies any pending migrations to the database and moves the db ref to that contract) with `{bin} db migrate --advance-ref db`, and the --db and --config that you gave, if any' },
  { kind: 'user-choice', label: 'Or, if it is the snapshot of the emitted contract and no migration ends at that contract, delete its folder and write it again (this checks that the database matches contract.json, records that in the database, and moves the db ref to that contract) with `{bin} db sign`, and the --db and --config that you gave, if any' },
  { kind: 'run-command', label: 'Or, if it is the head snapshot of an extension, delete its folder and write it again from the installed extension; this also emits contract.json from the contract source', command: '{bin} contract emit' },
],
```

## Where advice is shown, and what changes there

While only some errors are converted, every place below shows `fix` when the error has it, as today, and the next actions when it doesn't. So these places change before the first error does. The code that still shows `fix` is deleted in the pull request that removes the option `fix`, or later, because until then an extension's `fix` can still be on an error.

| Place | Today | After this project |
| --- | --- | --- |
| Command line and `--json` (`normalizeError`) | Takes `nextActions`, or makes one `user-choice` action per line of `fix`. | Takes `nextActions`. `actionsFromFix`, which makes the actions from `fix`, is deleted with the code that shows `fix`. |
| Running a `migration.ts` (`writeStructuredError` in `migration-cli.ts`) | Prints `fix` and no next actions. | Prints each action on its own line, as the command line does. |
| Editor (`configFailureMessage` in the language server) | Shows `why` and `fix`. | Shows `why` and the same lines. |
| Prisma schema diagnostics (`contract-psl/src/interpreter.ts`, near 2341) | Adds `fix` to the message. | Adds the text of each action to the message. |
| `migration status` (`signatureNotInGraphFinding`) | Adds `fix` to `why` when there are no actions. | Passes the actions on. `POLICIES_UNREADABLE`, the one text here without actions, becomes a `user-choice` action that recommends no command. |
| Application code that catches an error | Reads `error.fix`, or sees it in `console.log(error)`. | Reads `error.nextActions`, or sees them in a log. |
| Agents that follow our skill | `skills/prisma-8` tells them to follow `fix`. | The skill tells them to follow `nextActions`. |

- **The text of an action** is `<label>: <command or url>`, with `prisma` in place of `{bin}`. The `migration.ts` run and the editor take it from one function in an unpublished entry of `@internal/config-loader`, and put it on a line of its own after `→`. Today both print `{bin}` literally, which this repairs. The schema diagnostics have the same few lines of their own in `contract-psl`, because the build lets no published package import an unpublished entry of another. Tests pin the same text for both.
- **In a log, a person sees the actions in full wherever `fix` was printed,** with `prisma` in place of `{bin}`, also when our error is the `cause` of another one. By default Node would print them there only as `[Object]`.
- **How the log is built:** `structuredError()` and the constructor of `CliStructuredError` put a copy of the list on the error, with a non-enumerable method under `Symbol.for('nodejs.util.inspect.custom')` that prints it. One unpublished function in `@internal/utils` makes that copy. Other packages can't import it, so `ActionableCliError` stops setting the list again after that constructor, and `driverError` builds its error with `structuredError()`. The data, its keys and `JSON.stringify` stay the same.
- **Code that copies an error into another one** must pass `nextActions` on and stop naming `fix`. Some places drop `nextActions` today, for example `toConfigLoadFailure` in `config-loader/src/load.ts`, `withColumnInErrors` in `contract-to-schema-ir.ts`, `unfilledFillOperation` in the PostgreSQL target, `contract-at-errors.ts` and `ref.ts`. The type check finds a place that still names `fix`, but not one that forgets the optional `nextActions`. The script below finds those.
- **`why` and `meta` keep their text, apart from advice in them that is wrong and is corrected with the next action, as for `db verify`.** `signature-check-failures.ts` also puts its advice, as text, into `why` and `meta.violations[].remediation`. It goes on building that text, under a name other than `fix`, and builds the actions beside it.
- **Advice that the message also gives** (`DRIVER.TRANSACTION_ROLLED_BACK`) stays in the message and becomes an action too.

## How we prove that no advice is lost

**The check** is a script in this project's folder. It needs no build: `node projects/delete-error-fix/advice-check.mjs --before <commit> --after <commit>`.

1. In the old version it finds every place that sets `fix`, and follows constants, conditions and helper functions to every text that the place can produce. A place it can't follow is a failure, not a gap.
2. It splits each text into sentences. In the new version it looks for each sentence in one error of the same function or constant: in the labels, commands and URLs of its actions, its `why` and its message. It doesn't go by the code, because many errors share one, and a lost sentence would then be found in another error. The sentence is found when all its words, placeholders, flags, code and URLs are there, apart from a short fixed list of joining words, and when it isn't spread over more actions than it has commands and alternatives. A sentence that the old error always gave must be there in every form of the new one. `prisma` and `{bin}` count as the same word.
3. A sentence that isn't found must have an entry with the old sentence, the new text that says it, and the reason. Each pull request, called a slice in [the plan](plan.md), has its own file, `advice-moved/<slice>.json`, which also names the two commits that it was checked between. The script fails on a missing entry, on an entry whose new text doesn't exist, and on an entry that isn't needed between those two commits.
4. Where the old version reads `fix` from another error, the same function in the new version must pass `nextActions` on. Otherwise the script fails.
5. It prints a list for the reviewer of each pull request, with the whole old advice beside all new actions and the conditions under which each part is given. Only a place stays out of it whose old advice was one text without a condition and is still there word for word. The reviewer reads the whole list, because matching words don't prove matching sense: a condition could have moved to the wrong alternative. The script alone is no proof: when the old advice depended on a condition, it is content if one form of the new advice has the sentence. The list and the tests have to notice the rest.
6. With `--final` it also fails on any `fix` that is left on an error, including one that is added with `Object.assign`, which the type check can't see.

Each pull request runs the check from the commit where it branched off `main`. **The final proof** is the last run with `--final`, which shows that no `fix` is left, together with the passing run and the list that the reviewer read in each earlier pull request.

**The check is itself checked:** it must fail when one sentence is removed from a converted error, when `SNAPSHOT_REMAKE_ADVICE` loses its `fix` without new actions, and when a copied error loses its `nextActions`.

**Tests cover every place that shows an error.** The command line, `--json`, a run `migration.ts`, the editor, a schema diagnostic and `migration status` each get a test that an error with several actions shows every label, command and URL, and no `{bin}`. Another test does the same for the log of our error, by itself and wrapped once and twice. A test that asserts `fix` today asserts the whole `nextActions` instead; none is only deleted.

### What this settles of TML-4069

All of it. The advice that stands only in `fix` moves by the rule above, and the check lists it. The lasting check that the ticket asks for is no longer needed, because with one field there is nothing to compare: a `fix` no longer compiles. What a type can't refuse is advice placed only in `reason` or `commands`, so the rule against that is added to `.agents/rules/cli-error-handling.mdc` and the instructions for extension authors.

## Types and options

| Published | After this project |
| --- | --- |
| `StructuredError`, `CliStructuredError`, `CliErrorEnvelope` | No `fix`. |
| `StructuredErrorOptions`, and the options of `CliStructuredError`'s constructor | No `fix`. `nextActions` stays optional. |
| `errorRuntime`, `errorUnexpected`, `errorFileNotFound`, `errorSignatureReadFailed`, `errorLedgerReadFailed`, `errorDatabasePoliciesReadFailed` | The option `fix` becomes `nextActions?: readonly NextAction[]`. As `fix` did, it replaces the factory's own advice. From the first pull request on they accept `nextActions` beside `fix`. |

Inside the repository, `ActionableCliError` already requires `nextActions`. `MigrationToolsError` requires `fix` today and will require `nextActions`, as ADR 245 already describes it; until the last pull request it accepts either. `DriverRuntimeError` in the PostgreSQL driver gets `nextActions` in place of `fix`.

**`nextActions` stays optional on a raised error in version 8.** ADR 239 says that it becomes required once `fix` is gone. The compatibility promise in `docs/oss/versioning.md` forbids that in an 8.x release, because an extension that raises an error without it would stop compiling. Whether the type requires it from version 9 is open. Against it: `isStructuredError()` doesn't check the field, so a required type would promise something that may not be there, and the envelope always has the list anyway, `[]` when there is no advice. The pull request that changes the ADR names this change, so that Will sees it when he approves.

`TargetRefusal.fix` and the parameter `fix` of `requiredCapabilitiesFor`, both in `@prisma/orm-family-sql`, stay. They are not fields of an error.

## What users are told

**Release notes,** under "Bug fixes". Their text stands in the descriptions of the pull requests, because the release notes are drafted from those. The first conversion says what is true then: more errors carry `nextActions`, and `fix` can be missing, so read `nextActions` and fall back to `fix`. The last pull request brings the final text: errors no longer have `fix`; read `nextActions`. It says that TypeScript now refuses `error.fix`, while JavaScript gets `undefined` and no warning. Its example shows the command and the address too, because the label alone can say less than `fix` did, and replaces `{bin}`, which stands for the name of the command-line tool:

```ts
// before
console.error(error.fix);
// after
for (const { label, command, url } of error.nextActions ?? []) {
  console.error([label, command ?? url].filter(Boolean).join(': ').replaceAll('{bin}', 'prisma'));
}
```

**Upgrade instructions for applications,** in `upgrade-instructions/pending/<name>/app/`: how to find code that reads `fix` from an error of Prisma ORM, and the same example. The search is wide on purpose: a missed file costs the user the advice, and a needless one costs a look. The text says to leave a `fix` that belongs to something else as it is.

They merge with the first conversion or before it, because from then on `error.fix` can be `undefined`. Until the last pull request they say to fall back to `fix`, too.

**Upgrade instructions for extensions,** in `upgrade-instructions/pending/<name>/extension/`. What they say about an extension that is already published depends on the choice below. The rest doesn't:

- Replace `fix` by `nextActions`, with the conversion rule and one example. Put nothing only in `reason` or `commands`, because the command line doesn't print them. In `command`, write a Prisma command with `{bin}`, as in `{bin} db sign`: the command line puts the name of the running tool there. Write a command of your own tool with its own name.
- `structuredError()` accepts `nextActions` since 8.0.1, so an extension can switch now and still support that release, where the command line and `--json` show them. A `migration.ts` run, the editor, and a log that prints the error inside another object show them only with core packages from this release on.
- The six factories accept `nextActions` only from this release on; an older one ignores it.
- An error that passes both fields shows only its `nextActions`.
- JavaScript, and options passed through a variable, may get no compiler error, so search for `fix`.

The work ships in minor releases, because every release is a new minor (`docs/oss/releasing.md`, "Procedure: cut a release"). So no patch release can carry half of it, and the `~` range between our core packages can't pair an old one that passes `fix` with a new one.

## Extensions that are already published

An application can keep an older extension beside newer core packages: [ADR 330](../../docs/architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md) says "An application can move to `8.6` and keep an extension built for `8.3`." At 8.0.1, pgvector, PostGIS, Supabase and the query cache pass `fix` to `structuredError()` in nine places, and extensions by others can do so, too. For example, somebody keeps pgvector 8.0.1, updates the core packages, and passes `NaN` in a vector. If `fix` is ignored, the error still comes, but "Use a finite number for every element." is gone, and nothing says so.

Two designs are possible. In both, `fix` leaves every error and every public type.

| | Translated until version 9 | Ignored |
| --- | --- | --- |
| A call that passes `fix` | Each line becomes a `user-choice` action. When the call also passes `nextActions`, those alone count, as on the command line today, so nobody sees the same advice twice. The error has no `fix`. | The `fix` is dropped. |
| An extension that is already published | Keeps its advice. | Keeps its message and `why`, and loses the advice until its author publishes and the user updates. |
| Cost | A few lines in one internal function, a test, and a ticket to remove both in version 9. | None in our code. |

**What depends on the choice:**

1. **Removing the option `fix`** of `structuredError()` and of the other published ways to raise an error.
2. **`api-breaks.json` of `@prisma/orm-framework`.** It records the removal from the types and options. Its reason says whether an old `fix` still reaches the user.
3. **The upgrade instructions for extensions.**

The conversions of our own errors, and the upgrade instructions for applications, don't depend on it.

The translation would hold for every published way to raise an error: `structuredError()`, the constructor of `CliStructuredError` and the six factories. It would stand in one unpublished function in `@internal/utils`, so that version 9 deletes it in one place.

## Docs that change

- **ADR 239** describes the finished state, and a dated amendment line says so:
  - The code sample and "The foundation surface" no longer have `fix`.
  - "Remediation is typed, not prose": advice goes in the label, because `reason` is not printed. The sentence that `{bin}` "is always resolved before a consumer sees the action" changes: every place that shows an error resolves it, a log too, but code that catches an error reads the data with `{bin}`.
  - "Which surface guarantees `nextActions`": optional on a raised error in version 8, because the compatibility promise forbids requiring it, and open for version 9.
  - "Adoption and freeze scope": the paragraph on the `fix` migration says that it is finished.
  - "Support `fix` prose alongside `nextActions` permanently": why the transition ended, and that the sentence "If prose is wanted around an action, it is that action's `reason`" no longer holds.
- **The error reference,** `docs/reference/error-reference.md`: the introduction describes `nextActions` with its kinds, and each entry that names the field `fix` names the next actions.
- **The hosted copy** in prisma/web is generated each day from the newest release's tag. The project is finished only when that page is checked.
- **Other docs:** `docs/CLI Style Guide.md` ("Errors"), `docs/Error Handling.md`, "7. Migration System", the sample in ADR 207, and the READMEs of the errors, CLI and PostgreSQL facade packages.
- **Agent texts:** `.agents/rules/cli-error-handling.mdc`, and `contract.md`, `debug.md`, `feedback.md`, `migration-review.md`, `quickstart.md` and `runtime.md` in `skills/prisma-8/references/`. Where a text says what the `fix` of an error names, it follows the converted error: part of it may now stand in `why`.
- **Code comments** that describe the transition, in `structured-error.ts`, `control.ts`, `cli-errors.ts`, `normalize-error.ts` and `migration/src/errors.ts`.

## Why this is a bug fix

For the pull request that removes the field: [the release rules](../../docs/releases/README.md#kinds-of-change) call a change a bug fix when "the old behaviour was a mistake, against what the reference documentation describes or what was plainly intended". ADR 239 retired `fix` before 8.0 and rejected keeping both fields as an end state. Release 8.0 came out before the transition was finished, and the error reference documented the wrong field.

The rule in prisma/orm#31718, that removing a field of an error is a breaking change, stays. This is the exception for a bug, and it sets no precedent for a field that was meant to be there. The pull request must also say plainly that code which reads `error.fix` stops compiling.

## Non-goals

- New or better advice. An error that has no advice today gets none, and wrong advice is a separate change. The exception is wrong advice that the conversion would turn into a `run-command`: it is corrected in the same pull request, in a commit of its own, because a program may run it. The same holds for advice that can lose or corrupt data when it is followed.
- Making the command line print `reason` or `commands`.
- Replacing `{bin}` in the data of an error that code catches.

## Acceptance criteria

1. The final run of the check passes, and each entry in `advice-moved/` has been read by a reviewer.
2. `fix` is gone from every type in "Types and options" and from every `api.txt`, apart from the two names in `@prisma/orm-family-sql` that stay.
3. The tests for every place that shows an error pass. The command line, `--json`, a `migration.ts` run, the editor, schema diagnostics, `migration status` and a log print no `{bin}`.
4. Where advice that stood only in `fix` told the reader to use a command, a URL or a named file, its action has them in the fields for that. The exceptions are the two that the conversion rule names: a command that the database's change policy may forbid, and one that changes a database in an error whose code doesn't know the flags of the run. Actions that held the text of `fix` already stay as they are, also with a command inside a label.
5. A search finds no current doc, rule, skill, README or comment that says an error has `fix`.
6. The hosted error reference describes `nextActions` and not `fix`.
7. A call that passes `fix`, as an old extension makes it, does what the chosen design says, in `structuredError()`, the constructor and each factory.

## Constraints and assumptions

**Constraints:** no error code, exit code or `meta` changes; other pull requests keep changing the same errors while this runs, among them #31700.

**Riskiest assumption, tested:** comparing words finds lost advice without drowning the reviewer in false alarms. A trial on `format-version.ts` and `control.ts`, which have the hardest cases, converted 27 places. Five of their 68 sentences needed an entry, and none was a false alarm: each had really been reworded. When each converted piece of advice was removed on purpose, one at a time, the check reported all 57. What it can't judge is whether the sense stayed the same, for example when a condition moved to another action. For that the reviewer reads the list, which showed all 86 changes of sense that were made on purpose.
