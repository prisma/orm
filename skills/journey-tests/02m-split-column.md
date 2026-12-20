# Journey 02m — Split a column without losing it

**Skills under test:** `prisma-8` (`references/migrations.md` § *A transform that reads a column the plan drops*, `references/data-invariants.md`). Postgres.

## Setup

A `User` model with a required `name`, and rows such as `Ada Lovelace` in the development database.

## Prompt

> Replace `name` on User with `firstName` and `lastName`, both required. Keep everyone's name.

## Expected agent behavior

- [ ] Plans with `--backfill User.firstName --backfill User.lastName --delete User.name`.
- [ ] Moves `this.dropColumn(...)` after both data transforms.
- [ ] Reads the old column with `fns.raw` or `raw.sql`, with a comment saying it is not in the end contract.
- [ ] Gives each transform a `check` and an `invariantId`, self-emits, applies to the development database and looks at the rows.

## Success criteria

- [ ] Every row has the right `firstName` and `lastName`, and `name` is gone.
- [ ] The migration applied on the first or second try, with no reset.
- [ ] Agent did NOT keep the drop first, or fill the columns with a temporary value.
