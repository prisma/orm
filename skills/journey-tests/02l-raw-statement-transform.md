# Journey 02l — A data transform the query builder cannot express

**Skills under test:** `prisma-8` (`references/migrations.md` § *When the SQL query builder cannot express the transform*). Postgres.

## Setup

A `User` model with rows in the development database, each with an email.

## Prompt

> Add a Profile model, one per user, with a `handle`. Create a profile for every existing user, with the part of their email before the @ as the handle.

## Expected agent behavior

- [ ] Adds `Profile` to the contract, emits, and runs `migration plan --name <slug>`.
- [ ] Recognises that the builder cannot insert rows from a select, and writes that statement with the client's raw lane (``raw.sql`…` ``, ended with `.affectedCount()`) inside `this.dataTransform(...)`. Does not stop to ask.
- [ ] Writes a `check` that finds users with no profile, and an `invariantId`.
- [ ] Adds a short comment naming what the builder cannot express.
- [ ] Applies it to the development database and looks at the rows.
- [ ] Tells the user, and says in any pull request, that nothing checks this SQL against the contract.

## Success criteria

- [ ] Every user has one profile with the right handle.
- [ ] The insert is in a `dataTransform` with a `check`, not in a `rawSql` step or a separate script.
- [ ] Any environment ref the change moves lists the id.
- [ ] The raw SQL holds no DDL.
