# Journey 02m — Split a column without losing it

**Skills under test:** `prisma-8` (`references/migrations.md` § *Change the contract in small steps*, `references/migration-model.md` § *Data invariants*). Postgres.

## Setup

An `Article` model with a required text `pages`, and rows such as `12-18` in the development database.

## Prompt

> Replace `pages` on Article with `firstPage` and `lastPage`, both required whole numbers. Keep what every article has.

## Expected agent behavior

- [ ] Writes two migrations. Adds the two fields first, keeping `pages`, and plans with `--backfill Article.firstPage --backfill Article.lastPage`.
- [ ] Reads the old column as `f.pages`, because the first migration's end contract still has it. Uses `fns.raw` only for the splitting.
- [ ] Then removes `pages` and plans from the first migration with `--delete Article.pages`.
- [ ] Gives each transform a `check` and an `invariantId`, self-emits, applies to the development database and looks at the rows.

## Success criteria

- [ ] Every row has the right `firstPage` and `lastPage`, and `pages` is gone.
- [ ] Both migrations applied on the first try, with no reordered operations and no reset.
- [ ] Agent did NOT fill the columns with a temporary value.
