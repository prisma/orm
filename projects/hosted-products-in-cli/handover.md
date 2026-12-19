# Handover: getting a Prisma Postgres database from the CLI, without ads in Prisma ORM

## Read this first

This brief is our best effort, written at the end of a long design discussion with Will Madden (maintainer of Prisma ORM, owner of the `prisma` CLI and Prisma Postgres teams). Treat it as strong guidance, not a fixed spec. Before you build anything:

1. Check each instruction against the motivation below. If an instruction doesn't serve it, or a better way does, say so with your evidence.
2. Check each factual claim against the current code in `prisma/orm`, `prisma/prisma-cli` and `prisma/create-db`. The code moves fast; this was written 2026-12-19.
3. Where the brief and the code disagree, or the brief turns out wrong or incomplete, tell Will before building something different. Don't build what you believe is wrong, and don't depart from the brief silently.

Context for the whole discussion is in the previous session's transcript: `/Users/wmadden/.claude/projects/-Users-wmadden-Projects-prisma-orm/f01c1548-25c4-4a99-a48d-d6f35c9c40f7.jsonl` (JSON lines; read the user and assistant messages). The two companion files in this folder are `plan.md` (the write-up for the team) and `decisions.md` (every point agreed).

## Terms

- **Prisma ORM** (repository `prisma/orm`, this one): the open-source, vendor-neutral data layer. It supplies its commands to the `prisma` CLI as the `prisma orm` command group (`prisma orm init`, `prisma orm db …` and so on). Its packages are named `@prisma/orm-*`.
- **The `prisma` CLI** (repository `prisma/prisma-cli`): Prisma's platform CLI. It mounts the ORM's commands and has its own commands for Prisma's hosted products, such as `prisma postgres create`, `prisma init`, `prisma deploy`.
- **Prisma Postgres**: Prisma's hosted PostgreSQL product.
- **create-db** (repository `prisma/create-db`, package `create-db`): a separate tool, run as `npx create-db@latest`, that creates a temporary Prisma Postgres database with no account. It prints a connection string and a claim link. The database is deleted after 72 hours unless the user claims it with a free Prisma account.
- **create-prisma** (`npm create prisma`, repository `prisma/create-prisma`): scaffolds a new app, sets up Prisma Postgres and asks "Deploy to Prisma now?".
- **Composer**: Prisma's deploy tooling.

## Motivation

Gregory (product team) saw sign-ups to Prisma Postgres fall after March, when the docs stopped telling people to run Prisma 7's `prisma init --db`, which created a database in the first command. Over several weeks he proposed adding a line offering `create-db` to Prisma ORM's output. Tyler Hogarth (leadership) has since framed the goals as:

1. Make Prisma ORM users aware that we offer a database.
2. Improve sign-ups from the CLI.
3. Give people a database when it's relevant and useful to them.

Gregory added: `prisma init --db` is still in tutorials and agent training data, and doesn't help someone without an account.

Tyler also gave Will the mandate to meet these goals without ads in the CLI. Will's position, which the team accepted: Prisma ORM is vendor-neutral. Prisma 7's CLI printed ads for Accelerate, Optimize and Prisma Postgres, users hated them (prisma/orm#22513, #23192, #24865, a Discord thread titled "Disable CLI ads"), and they hurt how people see Prisma as an open-source tool. The Prisma ORM manifesto commits the ORM to giving Prisma's hosted products "the same access and no more" than any other extension.

## History

- prisma/orm#30831 (earlier) put a `create-db` line in `orm init`; declined.
- prisma/orm#31024 moved the same line into `@prisma/orm-postgres`. Closed with Will's full reasoning: https://github.com/prisma/orm/pull/31024#issuecomment-7398437574
- prisma/orm#31337 (offer in the connection-refused error), prisma/orm#31338 (docs pointer in the missing-connection error) and prisma/prisma-cli#426 (`init --db` that signed in and created a Project and database) were closed with short replies linking to that comment.
- Gregory then proposed five places for an offer. Outcome: create-prisma#156 merged (explains what deploying creates); prisma/orm#31420 (skills tell agents how to get a database when there is none) approved; prisma/orm#31422 (skills tell agents to claim a temporary database before deploying) had open review threads. Offers in `orm init` and in ORM errors were refused.
- The design below is what Will and the previous session agreed afterwards. Will is telling Gregory himself; don't message Gregory or the Slack thread.

## The line we hold

- The ORM does not promote Prisma's hosted products in anything it supplies to the CLI: the `prisma orm` command group's output, help, next steps and errors.
- The `prisma` CLI's own commands, create-prisma and Composer may offer Prisma Postgres where the user is setting up or asked for one.
- Listing a database command in `prisma --help` is documentation, not an ad. Adding "Need a database?" text to commands unrelated to databases is an ad; don't.
- `prisma orm init` sets up what the ORM needs to function, like `git init`. It never creates a database and never gets `--db`.

## The work

### In `prisma/prisma-cli`

1. **`prisma postgres create --temporary`.** Creates a temporary database with no sign-in, no Project and no name. Implement it by adding the `create-db` package as a dependency and calling its exported `create()` function (`packages/create-db/src/index.ts` in `prisma/create-db`), not by calling create-db's service URL directly. With `--temporary`:
   - the `<name>` positional is optional and unused;
   - `--project` and `--branch` are refused with an error saying a temporary database is its own Project;
   - `--region` is passed to `create()`;
   - output: the connection string (printed once, as `postgres create` does today), the claim link, and the deletion time; the same fields in `--json`.
   - the claim link carries `utm_source=prisma-cli` and `utm_medium` naming the command (`postgres-create` or `init`), so the path can be measured. Check how `create()` accepts these.
   - update the command's help and examples.
2. **`prisma postgres claim <claim-url-or-project-id>`.** Claiming happens on a web page today: `create-db claim <projectId>` prints or opens the claim page, and the user signs in there. There is no interface for claiming into a linked Project, so this command does what `create-db claim` does: prints the claim link and opens it in the browser (with a flag to skip opening, matching create-db's). Reuse create-db's exported helpers if it exports them; otherwise ask Will before reimplementing.
3. **`prisma init --db`.** Works again. It runs `prisma init` as today, then creates a temporary database the same way as step 1, then writes the connection string to `.env` in the directory `init` ran in:
   - no `.env`: create it, and make sure `.gitignore` lists `.env`;
   - `.env` without `DATABASE_URL`: append `DATABASE_URL="<connection string>"`;
   - `.env` with `DATABASE_URL`: leave it unchanged and print the new connection string, saying it wasn't written;
   - above the line it writes, add a comment with the claim link and deletion time;
   - print the claim link and deletion time.
   The variable is `DATABASE_URL` because the client file `prisma orm init` generates reads `process.env['DATABASE_URL']` and may import `dotenv/config` (see `packages/1-framework/3-tooling/cli/src/commands/init/templates/code-templates.ts` in `prisma/orm`). `prisma orm init` leaves an existing `.env` untouched (`packages/1-framework/3-tooling/cli/src/orm/init-scaffold.ts`), so running `prisma init --db` then `prisma orm init` keeps the real URL.
4. **Remove the Prisma 7 redirect for `init --db`** from `packages/cli/src/v7-redirects.ts`; the flag is no longer retired. Update `packages/cli/tests/v7-redirects.test.ts` accordingly.
5. **Update the `init` section of `docs/product/command-principles.md`.** It says `init` works "entirely locally", "calls no platform API" and does not "provision resources". Change it to say that without `--db` that stays true, and with `--db` it creates a temporary database and writes `.env` as above. Also update the platform skill (`skills/prisma-platform-core-concepts/SKILL.md`), which today points to `npx create-db@latest`, to name `prisma postgres create --temporary` and `prisma init --db`.

### In `prisma/orm`

6. **Stop telling users to "Set DATABASE_URL" after `prisma orm init`.** Remove the step in all three places: the normal next steps and the Prisma 7 next steps in `packages/1-framework/3-tooling/cli/src/commands/init/output.ts`, and the agent `nextActions` in `packages/1-framework/3-tooling/cli/src/orm/init-blocks.ts`. Reason: `orm init` adds the ORM to a project; `.env.example` still names the variable; a command that needs a missing `DATABASE_URL` already fails with an error saying what to set and linking its error-reference page. Update the tests that match "DATABASE_URL" in this output. Check the "Getting started" and quickstart docs in this repo and the skills under `skills/` for text that relies on that step.

### Not in scope

- Error-reference pages on the docs site (prisma/web) listing `create-db`. Allowed by the line above, but not part of this work.
- A decision record on the ORM's steering list for "the ORM doesn't promote hosted products". Will will do it later.
- Measuring claimed databases.

## How to deliver

- Two pull requests: one in `prisma/prisma-cli` for steps 1 to 5, one in `prisma/orm` for step 6. They don't depend on each other.
- Follow Will's global agent guidance in `/Users/Shared/claude-shared/CLAUDE.md`: work as the `wmadden-electric` bot, run every build, install, typecheck or test command under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, run only the test files you touch (never whole suites), use `pnpm` not `npm`/`npx` in `prisma/orm`, run `/drive-code-review` (no walkthrough) on each PR, and have the PR description read by a fresh reviewer before opening it.
- Don't post in the Slack thread or on Gregory's PRs.
