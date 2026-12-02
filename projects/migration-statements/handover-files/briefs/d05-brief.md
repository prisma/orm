# Fix round 4: review round 3, storage takeovers PR 1

Same branch and rules as `d02-brief.md` (tests first and check they can fail, one test file at a time, every heavy command under `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock`, `mise exec --`, no suites or whole builds, no framework-domain change outside `3-tooling/cli`, commit with both sign-offs and no AI attribution, do not push, never /tmp). Leave the `migration plan` swap behaviour alone.

Read both round-3 reviews: `projects/migration-statements/slices/storage-takeover/reviews/system-design-review.md` and `reviews/code-review.md`. Our judgment below; where the code shows better, do better and say why.

## Snapshot replacement (design 1, 4; code F18, F21)

The snapshot under a storage hash is shared by every database at that hash. Replacing it without anyone answering the question a plan from the old snapshot would ask is the silent pairing this slice exists to stop. So:

- One step, called by every writer (`db init`, `db update`, `db sign`, ref advancement, `migration plan`), decides whether to replace. It replaces only when a plan from the existing snapshot to the new contract asks no question, or when this run answered every question that plan asks. Otherwise it keeps the snapshot and the command says so in one line (that other databases at this storage will still be asked).
- Replace the dependency on the deprecated `databaseStorageHash` in the `--delete` warning with something that holds for a project with no migrations.
- Tests: `db init --db` at a contract that renames `Account` to `Person` on the same storage keeps the snapshot and says so; a following `db update` on another database at that storage asks. `db sign` with no ref: covered.
- ADR 240's definition must fit what the code does, `migration plan` included.

The lasting fix (each database or ref records its own contract) stays in `deferred.md`; make sure the entry says so.

## Routes (design 2; code F19)

Under unchanged storage there is one route, the same in the question and in every refusal: delete or change the data by hand in each database, then `db update --delete <subject>` once to record it. Say exactly what that run does to the database (if it deletes again, say so, or make the wording "delete" not "change"). No branch may say "plan again" when planning again refuses again. Test each branch's wording and follow the route in a journey.

## Checks and indexes (code F16, F17; design 3)

- **F16 (constraint lost):** `migration plan --delete` of a reused column must add back the check on that column. Fix the contract side so checks record the columns they use, as the database side now does with `conkey`, or handle it in the drop step. Test with a text-backed enum on the reused column through `migration plan`, and add a `migration plan` journey on PostgreSQL alongside the existing `db update` one.
- **F17:** expression indexes: same treatment if small; otherwise record it in `deferred.md` with the evidence.
- The Migration System doc says, in a sentence, how check dependencies are read.

## Smaller

- **F20:** the key-column refusal finds foreign keys from every namespace. Add a journey following its three-plan route, or cut the route to one you can follow and test.
- **F22:** the skill reference and the Migration System doc mention the key-column refusal, the refusal before asking and its route, and the `--delete` warning, briefly.
- ADR 324: replace the reference to the project plan's row 9 with the reason, citing ADR 286 if that is where native enums are decided.
- `docs/reference/error-reference.md`: the variant-to-plain-model route matches the code.
- `deferred.md`: the debt entry about the CLI reading a model's `fields` from storage says the MongoDB PR must check it.

Done when the changed test files, typecheck, lint, `pnpm lint:deps`, `pnpm lint:ratchets`, upgrade coverage and the error-code check pass. Append to `d01-notes.md`. Report per item, departures, and tests that failed first.
