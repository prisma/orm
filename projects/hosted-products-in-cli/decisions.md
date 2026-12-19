# Hosted products in Prisma's CLI: points agreed

Discussion of Gregory's goals (Slack thread in project-prisma-orm-8, December 2026). Tyler's mandate: solve them without ads in the CLI. To become a decision record on the steering list once the discussion ends.

## Agreed

1. The ORM does not promote Prisma's hosted products in anything it supplies to the CLI: the `prisma orm` command group's output, help, next steps and errors. The boundary is the one that already exists: the ORM supplies its command group to the CLI package. Reason: the ORM is vendor-neutral; the manifesto gives hosted products "the same access and no more" than any other extension; ads in CLI output harmed how users saw Prisma 7.
2. The platform side (the `prisma` CLI's own commands, create-prisma, Composer) can offer our products where the user is setting up or asked for one.
3. Listing a platform command for creating a database in `prisma --help` is documentation of a platform command, not an ad.
4. Adding a "Need a database?" message to the help or output of commands unrelated to databases is an ad, and we don't do it.
5. An ORM error may link to its page in the error reference. That page is documentation and can list `create-db` next to the alternatives.
6. The purpose of `prisma orm init` is to set up whatever the ORM needs to function, like `git init`. It does not create a database. Write this down in the ORM's docs.

## Already in place or in progress

- create-prisma offers Prisma Postgres when a new app is created (create-prisma#156 merged).
- Agent skills say how to get a database when a project has none (prisma/orm#31420).
- Skills tell agents to have users claim a create-db database before deploying (prisma/orm#31422).

## A temporary database in the `prisma` CLI, and `prisma init --db`

- Add a platform command to the `prisma` CLI that creates an unclaimed database (what `create-db` does), since it is a function the platform performs. It works without signing in. Add a command to claim one.
- `prisma init --db` works again: it prepares the project, then runs that command. `prisma orm init` does not get `--db`: the ORM is target-agnostic.
- `prisma init --db` writes the connection string to `.env` as `DATABASE_URL`, where the client file `orm init` generates reads it. It creates `.env` if missing (and makes sure `.gitignore` lists it), adds the line if absent, and never replaces an existing `DATABASE_URL` (it prints the new one instead). It prints the claim link and deletion time, and writes the claim link as a comment above the line. `orm init` already leaves an existing `.env` untouched.
- `--db` is no longer a retired flag, so its entry in prisma-cli's Prisma 7 redirect table (`packages/cli/src/v7-redirects.ts`) is removed. The earlier plan to point that redirect at `create-db`, and to change the redirect tests to allow it, is no longer needed.
- Update the `init` section of prisma-cli's `docs/product/command-principles.md`. It says `init` "calls no platform API" and does not "provision resources"; with `--db` it does both, when asked.
- `orm init` stops printing "Set DATABASE_URL in your environment" as a next step: in the human output, in the Prisma 7 path, and in the `nextActions` for agents. `.env.example` still names the variable, and a missing `DATABASE_URL` is reported by the error when a command needs it.

## Command names

- `prisma postgres create --temporary` creates a temporary database without signing in, a Project or a name, and prints the connection string, the claim link and the deletion time. A flag on `create` because it creates the same kind of database, and users and agents look under `create`. "Temporary" is the word the `create-db` docs already use. `prisma init --db` runs it.
- `prisma postgres claim <claim-url>` signs in if needed and moves the database into the user's account and linked Project, so it is not deleted. It takes the claim link `--temporary` printed and `prisma init --db` wrote into `.env`.

## Background

- `prisma init --db` has had a redirect in prisma-cli's Prisma 7 redirect table since prisma-cli#390, merged 2026-11-13, so every release since (rc.39 to rc.43 at least) has it. It points to `prisma postgres create <name>`, which needs an account and a linked Project. So the flag didn't fail with no hint; it gave a hint that a user without an account can't follow.
