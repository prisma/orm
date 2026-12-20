# Journey 02m — Split a column without losing it

**Skills under test:** `prisma-8` (`references/migrations.md` § *A transform that reads a column the plan drops*, `references/data-invariants.md`). Postgres.

## Setup

An `Article` model with a required text `pages`, and rows such as `12-18` in the development database.

## Prompt

> Replace `pages` on Article with `firstPage` and `lastPage`, both required whole numbers. Keep what every article has.

## Expected agent behavior

- [ ] Plans with `--backfill Article.firstPage --backfill Article.lastPage --delete Article.pages`.
- [ ] Moves `this.dropColumn(...)` after both data transforms.
- [ ] Reads the old column with `fns.raw` or `raw.sql`, with a comment saying it is not in the end contract.
- [ ] Gives each transform a `check` and an `invariantId`, self-emits, applies to the development database and looks at the rows.

## Success criteria

- [ ] Every row has the right `firstPage` and `lastPage`, and `pages` is gone.
- [ ] The migration applied on the first or second try, with no reset.
- [ ] Agent did NOT keep the drop first, or fill the columns with a temporary value.
