# Journey 02l — A data transform the query builder cannot express

**Skills under test:** `prisma-8` (`references/migrations.md` § *When the SQL query builder cannot express the transform*). Postgres.

## Setup

An `Article` model with a text `topic`, and rows in the development database, several of them with the same topic.

## Prompt

> Add a Topic model with a unique `name`. Create one topic for each different `topic` our articles already use. Leave the articles as they are.

## Expected agent behavior

- [ ] Adds `Topic` to the contract, emits, and runs `migration plan --name <slug>`.
- [ ] Recognises that the builder cannot insert rows from a select, and writes that statement with the client's raw lane (``raw.sql`…` ``, ended with `.affectedCount()`) inside `this.dataTransform(...)`. Does not stop to ask.
- [ ] Writes a `check` that finds article topics with no row in the new table, and an `invariantId`.
- [ ] Adds a short comment naming what the builder cannot express.
- [ ] Applies it to the development database and looks at the rows.
- [ ] Tells the user, and says in any pull request, that nothing checks this SQL against the contract.

## Success criteria

- [ ] Every topic an article uses has exactly one row.
- [ ] The insert is in a `dataTransform` with a `check`, not in a `rawSql` step or a separate script.
- [ ] Any environment ref the change moves lists the id.
- [ ] The raw SQL holds no DDL.
