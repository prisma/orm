# Getting a Prisma Postgres database from the CLI

We want people who use Prisma to know we offer a database, and to get one easily when they need one. We also want to keep Prisma ORM a tool people trust: it works the same with every database host, and it doesn't advertise.

This is how we'll do both.

## The ORM stays neutral, and the `prisma` CLI offers our database

Prisma ORM supplies its commands to the `prisma` CLI as the `prisma orm` command group. Those commands are vendor-neutral, like the rest of the ORM. Their output, help and errors won't promote Prisma Postgres or any other hosted product.

The `prisma` CLI's own commands, create-prisma and Composer are Prisma's platform tools. They can offer Prisma Postgres when someone is setting up a project or asks for a database. That's what Cloudflare, Neon and Vercel do in their platform CLIs, and not in their open-source libraries.

## A temporary database from the `prisma` CLI

Creating a temporary database is something our platform does, so the CLI will have commands for it:

- `prisma postgres create --temporary` creates a database without signing in. It prints the connection string, a claim link and when the database will be deleted (72 hours unless claimed). It does what `create-db` does today.
- `prisma postgres claim <claim-url>` signs you in if needed and moves the database into your account, so it isn't deleted.

## `prisma init --db` works again

Many tutorials and coding agents still use Prisma 7's `prisma init --db`. Today it says to run `prisma postgres create`, which needs an account and a Project.

`prisma init --db` will prepare the project as `prisma init` does now, then create a temporary database. It writes the connection string to `.env` as `DATABASE_URL`, where Prisma ORM's generated client reads it:

- If there is no `.env`, it creates one and makes sure `.gitignore` lists it.
- If `.env` has no `DATABASE_URL`, it adds the line.
- If `.env` already has a `DATABASE_URL`, it leaves it alone and prints the new connection string.

It prints the claim link and the deletion time, and also writes the claim link as a comment in `.env` so it isn't lost.

`prisma orm init` won't get `--db`, because the ORM works with any database host.

## What changes in Prisma ORM

- `prisma orm init` sets up what the ORM needs, the way `git init` sets up a repository. It doesn't create a database, so it will no longer tell you to "Set DATABASE_URL". If the variable is missing when a command needs it, the error says so and links to its page in the error reference.
- Those error reference pages can list `create-db` next to the other ways to get a database.

## Agents

- `prisma --help` lists the `postgres` commands, so agents that read the CLI's help find them.
- The Prisma agent skills say how to get a database when a project has none (prisma/orm#31420), and to claim a temporary database before deploying (prisma/orm#31422).
- `npm create prisma` explains what deploying creates before it asks "Deploy to Prisma now?" (prisma/create-prisma#156, merged).

## What we won't do

- Offer a database in `prisma orm init`, or in Prisma ORM's errors.
- Add "Need a database?" text to commands that have nothing to do with databases.
