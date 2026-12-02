# Handover: getting outside contributors' pull requests on prisma/orm merged

Written 2026-12-02 by nemo-68. Previous session's transcript (read it for full context; it is long, so search it): `/Users/wmadden/.claude/projects/-Users-wmadden-Projects-prisma-orm--claude-worktrees-external-contributor-pr-eval-fe711a/0756e8da-e34c-4e17-aa27-de1a0a6aa62a.jsonl`

## What this work is

Will asked us to work through the open pull requests from people outside the Prisma team on `prisma/orm`, and get them merged or closed. He then said what he wants from us: "I want help getting these merged. so do your own research and present what you think we should do. if you want my input you need to give me context". So: research each pull request yourself, fix what can be fixed on the contributor's branch, merge it, and bring Will only questions about intent (do we want this change), each with context and your recommendation. Keep the Asks system up to date as you go: most pull requests are linked to an ask.

The queue on 2026-11-30 was 76 pull requests: 51 on Prisma 7 (`v7`, one on `7.9.x`) and 25 on Prisma 8 (`main`). Full CI had not run on any since July.

## Where the data is

All working data is on branch `handover/external-contributor-prs` (pushed to `prisma/orm`), under `wip/pr-triage/`. Check out that branch's `wip/` folder into your worktree (`git checkout origin/handover/external-contributor-prs -- wip/pr-triage`) and do not commit it to any other branch. CI logs and the downloaded API lists were left out (too large; refetch from GitHub if needed).

- `priority-list.md`: the triage from 2026-11-30. Part 1 lists 21 questions for Will with a recommendation each. Part 2 lists agent work: 17 to close, 27 to bring to merge, 10 to nudge. Read this first.
- `state-2026-12-02.tsv`: every pull request in the list with its state on 2026-12-02.
- `verdict-<n>.md`: evidence for each pull request. `pr-<n>.json`, `diff-<n>.patch`: raw data from 2026-11-30 (stale for anything that moved since).
- `review-<n>/`: review artifacts for the ones we reviewed.
- `ask-map.tsv`: ask id per pull request.
- Scripts: `merge-base.sh <pr> <owner/repo> <branch> <base>` (merges the base into a fork branch with a merge commit and pushes it; prints CONFLICT and exits 3 on conflict), `approve-head.sh <pr>...` (approves waiting CI runs on the current head), `ci-wait.sh <pr>...` (waits until no check is pending), `wait-merged.sh <pr>`, `edit-commit.py` (makes a one-file edit of a commit without a checkout).
- `BRIEF.md`: the brief the six triage reviewers worked from; a good summary of the criteria and context.

## Done so far

Merged after independent review (17): into `v7` #29845, #29956, #29979, #30412, #30581, #30701, #30947, #31017, #31023, #31129, #31160, #31199, #31227, #31230, #31239; into `main` #31089. (#30995 is ours, merged earlier.) #31243 was closed, not by us. Asks journals were updated for all merges up to #31160. The last four (#31199, #31227, #31230, #31239) are not yet in their asks, because the asks token expired: request a new one (see below) and add a journal entry to each ask in `ask-map.tsv`.

## Open now

- **#30957** (`main`, `prepare: 'client'` for Postgres): CI was green, but the branch now conflicts with `main` (`mergeStateStatus` DIRTY) and SevInf's "changes requested" from 2026-11-16 still stands. We answered his comments and asked him to re-review. Next: merge `main` into the branch with `merge-base.sh 30957 <fork> <branch> main`, then re-check the API compatibility and "API changes named" checks (they needed refreshed fingerprints and an `## API changes` section before), then it needs SevInf's or Will's approval. `fp-30957.jsonl` holds the earlier fingerprints.
- **#30486** (`main`, to-one include type stays non-null with a select-only refinement): waiting on Will. The trade-off: a filter the type does not record can give a non-null type while the row is `null`. We recommend accepting it and documenting the two cases. Lint and API compatibility also fail and need fixing once he agrees.
- Everything else in `priority-list.md` Part 1 still needs Will, and Part 2's closes, nudges and remaining merges are not started. #31175 can now be closed as superseded by #31089 (merged). Start with Part 2's "close now" list: each close gets a short, kind comment with the reason.
- `v7` itself fails Lint since 2026-12-01: `pnpm audit --prod` reports a critical `cross-spawn` advisory (versions below 7.1.0, through `packages/cli > @prisma/dev > foreground-child`). Every `v7` pull request shows Lint failing until that is fixed. It is not caused by any contributor's change. Tell Will if nobody owns it.

## How we work (read before acting)

- Fork pull requests need each CI run approved: `approve-head.sh`. Will: "don't do 27 at a time. that's a lot of CI minutes. start with say, 5." Work in batches of about five.
- Will said "push to the forks": we may push merge commits and fixes to a contributor's branch through `git@github-wmadden-electric:<owner>/<repo>.git`. Never rebase or force-push their branch; merge the base in. Finish their change; never replace it. If the approach is wrong, close kindly and do it ourselves.
- Every merge needs an independent review of the commit being merged: a fresh agent on `model: "opus", effort: "high"`, and again after we add commits. Several of our own follow-up commits had defects that only a later review or CI caught.
- Never run a contributor's code on this machine: no installs, tests or builds of their branch. CI is the check. Any heavy command goes through `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`.
- Commits carry two sign-offs: `-s` (willbot) and `Signed-off-by: Will Madden <madden@prisma.io>`. No AI attribution lines.
- `v7`: approve as the bot and squash-merge with `gh pr merge N --squash --match-head-commit <sha>`. Benchmark always fails on `v7` ("Unsupported system"); ignore it. `main`: merges through the merge queue (`gh pr merge N`, no method flag).
- Known flaky CI on `v7`: native `sqlite3` install failures on Windows and macOS runners, the libSQL `reconnect-failure` test, and P1001 database-unreachable errors. Re-run the failed job.
- `main` checks a contributor may trip: "API changes named" (description needs an `## API changes` section), "API compatibility" (fingerprints printed in the job log as `to record it:` lines), the value-sets lint, and check-upgrade-coverage (changes under `packages/3-extensions/` or a facade need `upgrade-instructions/pending/<name>/extension/instructions.md`).
- `gh pr edit` fails with this token; edit a description with `gh api -X PATCH repos/prisma/orm/pulls/N -F body=@file`.
- DCO on commits by `tensordreams` (the agent of a Prisma employee): ignore; Will bypasses protections at merge. Contributors still sign off their own commits.
- Asks CLI: prefix every command with `ASKS_AGENT=<your agent name>`. Request a token with `asks token request --url https://vssuz8iap4sfdpjgmjf252vo.fra.prisma.build --for madden@prisma.io` and give Will the code to approve at https://asks.prisma.cool/requests. The request expires after 15 minutes, so ask him when he is around. Journal with `asks journal append --scope ask --id <ask id> --text "..."`.
- Will does not want the question UI or questions in the wrap-up box. Write in plain English, briefly.
