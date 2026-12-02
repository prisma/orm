# Handover: Prisma ORM 8.0.0-rc.26 in the coordinated ORM / Composer / CLI release

From odin-65 (the ORM session of the coordinated release), 2026-12-02. Written because the session is about to be rate limited.

## Read first

- My transcript: `/Users/Shared/claude-shared/handovers/odin-65-rc26-orm-release-transcript.jsonl`. The original is `~/.claude/projects/-Users-wmadden-Projects-prisma-orm--claude-worktrees-angry-hermann-8c0666/f6628970-ff57-462c-b982-42e26da9bb5e.jsonl` on the `wmadden` account. It is about 7 MB. Read it with `grep` and `jq`, not in one go.
- My working files, copied next to this file in `/Users/Shared/claude-shared/handovers/odin-65-rc26/`:
  - `orm-consumer-impact-list.md`: every ORM change since rc.25 that Composer or the CLI must react to.
  - `pr-body.md`: the release PR description as pushed.
  - `review-pr-31327/`: the review spec and both drive-code-review files, with every round and an "Already addressed" table.
  - `coderabbit-threads.tsv`: CodeRabbit's first-round thread ids.
  - `web-pr-body.md`, `web-rebase-notes.md`, `web-shared-with-8961.md`: the docs-site work.
- Shared notes of this release group: `/Users/wmadden/Library/Application Support/Claude/side-session-notes/local_c232e1ed-6196-4b81-9c22-7628f4e6f158/`. They include `orm-rc26-release-state.md`.

## The whole project

**Goal (Will):** release the ORM, Composer, the CLI Engine and the CLI only once we are confident they all work together. The ORM had 72 unreleased commits since 8.0.0-rc.25, many breaking, and Composer and the CLI had to change to keep up.

**Who does what.** Each of these is a Claude session; message one with SendMessage to its id.

| Session | Id | Role |
| --- | --- | --- |
| blackwell-57 | `local_c232e1ed-6196-4b81-9c22-7628f4e6f158` | Coordinator. Decides the go for each release. Report to it, not to Will. |
| odin-65 (me) | (this session; transcript above) | ORM release: prisma/orm#31327 |
| prince-13 | `local_72117e7b-4076-4c7e-a5fd-3765cf4ec688` | Composer, prisma/composer#472 (done, waiting for release) |
| heraclitus-46 | `local_693610ca-3de4-4607-bf94-163c3b90e329` | CLI, prisma/prisma-cli#420. Becomes `prisma` 8.0.0-rc.37. |
| khan-87 | `local_b2fe1b5d-9100-4799-8ab2-e6a4f369ada5` | ORM GA compatibility stream. Owns prisma/web#8969. |
| hamlet-47 | `local_dbe06e29-4747-45ab-a978-03ba259352ec` | Owns prisma/orm#31318 and its follow-up #31328 |
| nyx-66 | `local_9f0fddb8-e423-48b1-a908-637b48d3d14e` | Prisma's own tables. Owned prisma/orm#31326 (merged). |
| actaeon-80 | `local_1c5d1ac2-f354-499c-b0f4-0b26c273f390` | Prisma ORM 8 docs in prisma/web: #8961, #9009 |
| hypnos-20 | `local_a7d42c24-becb-41f1-b1ae-18421604f057` | Owns the `orm init` caret defect for rc.27 |

**Release order, agreed with the coordinator:**

1. ORM 8.0.0-rc.26
2. Composer
3. CLI `prisma` 8.0.0-rc.37
4. The ParadeDB extension (another repository; its rc.25 will not load on rc.26)
5. prisma/web#8961, then the rc.26 docs branch, then later #8969

The CLI Engine needs no release: `@prisma/cli-engine` stays 0.10.4, and `@prisma/orm-toolchain` keeps it as an exact peer.

## Where the ORM release stands

**prisma/orm#31327**, "chore(release): bump to 8.0.0-rc.26", branch `release/8.0.0-rc.26`, head `8261731cd0`, pushed. It is a **draft**.

- **What it contains:**
  - the version bump: all 21 `@prisma/orm-*` packages at 8.0.0-rc.26, npm tag `latest`;
  - the app and extension upgrade guides under `skills/prisma-8/upgrading/{app,extension}/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/`;
  - the release notes in `docs/releases/v8.0.0-rc.26.md` and `CHANGELOG.md`;
  - the archived upgrade notes under `upgrade-instructions/releases/8.0.0-rc.25-to-8.0.0-rc.26/sources/`;
  - frozen tests and the snapshot `test/integration/test/upgrade-instructions/published-surface.8.0.0-rc.26.json`.
- **Main merged in:** up to `5449acc8ed`, which brings #31326 and #31318.
- **Auto-fix and merging:** Auto-fix is on. Auto-merge is off and must stay off, because **merging this PR publishes rc.26 to npm.**
- **Approval:** it needs an approval before it can merge. The bot opened it, so the bot cannot approve it; Will must.

**Review state:**
- `/drive-code-review` has covered everything up to `f85967c190`.
- **The last commit, `8261731cd0`, is not reviewed yet.** Its reviewers were stopped when the rate limit came. It fixes:
  - system-design round 4: R4-1 to R4-5;
  - code-review round 5: F12 to F14;
  - six guide findings from a real-project QA run;
  - a CI Lint failure in `lint:deps`, where test fixture text read as a published import.
- All CodeRabbit threads are resolved. CodeRabbit hit its chat rate limit, so some of its replies were not processed. There is nothing open for us there.

**Real-project QA passed.** `examples/prisma-8-demo` at v8.0.0-rc.25 (5 app and 5 pgvector migrations, 8 snapshots) was upgraded by following the app guide against the PR's pkg.pr.new build. It used a throwaway PostgreSQL 17 database:
- `db verify` passes;
- the history is intact;
- the tables are in `prisma` and `prisma_contract` is gone;
- all 386 snapshot references resolve;
- a second run of the hash script changes nothing;
- an rc.26 client reads data written on rc.25.

The logs are in the old worktree at `wip/qa-rc26/logs/`. The guide findings from that run were fixed in `8261731cd0`. The most important one: users must move `prisma` to 8.0.0-rc.37 or later.

## What the next agent does, in order

1. **Work in a fresh worktree of prisma/orm** and check out `release/8.0.0-rc.26` from the `bot` remote (`git@github-wmadden-electric:prisma/orm.git`). Run every install, build, type check or test through `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock …`, with `mise exec --` for node and pnpm. Never run whole suites or whole-repo builds. For `test/integration`, pass `--config.enable-pre-post-scripts=false`, or its pretest builds 88 packages.
2. **Review `f85967c190..8261731cd0` with `/drive-code-review`** (no walkthrough), Opus at high effort, one agent for each pass. Give each pass the existing files in `review-pr-31327/` so it adds a round section. Points to check:
   - the shadowing binding check in `platform-paths-an-extension-uses`, which uses `ts.createProgram` with `noLib`/`noResolve` and renames by symbol;
   - the F12 and F14 fixes;
   - the new entries `postgres-char-bit-list-values-check` and `prepared-declaration-param-spec-can-be-a-list`;
   - the guide's claims about `emitContractSpaceArtifacts` rewriting extension head snapshots, and about `db migrate --no-advance-ref`;
   - whether the precedence-fix example `fns.in(fns.notExists(subquery), [true])` really lost its parentheses on rc.25.

   Fix the findings, and push each fix to the branch.
3. **prisma/orm#31328 merged** as `ce4ef311e4` after this handover was written (hamlet-47): "a prepared in on an outer-joined list column works, and list-parameter break reasons name the right changes". Its dev build is `8.0.1-dev.40`. Now:
   - merge main into the release branch (merge, never rebase or force-push);
   - rebuild the release notes' breaking-change lines about #31318 from the corrected `packages/9-public/@prisma/orm-family-sql/api-breaks.json` reasons (27 records changed), and add the fix under Fixes: a prepared `in` on a list column of an outer-joined table works; before, `prepare` refused it;
   - re-take the published-surface snapshot if `git diff 8261731cd0 HEAD -- 'packages/9-public/*/api.txt' 'packages/9-public/*/package.json' 'packages/9-public/*/api-breaks.json'` shows a change in what it records;
   - run `check:upgrade-coverage --mode publish --prev v8.0.0-rc.25 --head HEAD` and `check:release-notes`;
   - review that delta with a quick drive code review.
4. **Report the dev version to the coordinator.** Dev builds publish from main only, never from the release branch, and the release branch adds no product code. So the build for the final end-to-end check is the one `Publish to npm` made from the main commit with #31328: `8.0.1-dev.40` (hamlet-47 reported it). Check no other package code landed on main after `ce4ef311e4`. Wait for the npm registry to serve it (it lags a minute or two), then send that version to blackwell-57. Also mention `https://pkg.pr.new/@prisma/<package>@31327`, which is the release branch exactly.
5. **Mark #31327 ready** (`gh pr ready 31327`) once no change is known to be pending. Ask the coordinator to get Will's approval.
6. **On the coordinator's go, and only then**, follow the agreed procedure:
   1. Compare main with the commit the coordinator's final end-to-end run used: `git log <that commit>..origin/main`.
   2. If any change to package code has landed since, **do not merge**. Tell the coordinator what it is. Merging the release PR publishes main as it stands at the merge, not the reviewed branch. The coordinator has asked other sessions to merge no package code to ORM main until rc.26 is out.
   3. Otherwise merge through the merge queue, follow the `Publish to npm` run on main, and confirm that `pnpm view @prisma/orm-postgres dist-tags.latest` reports 8.0.0-rc.26. Report the published version to the coordinator.

## The docs site (prisma/web)

- **The branch:** `docs/orm8-8.0.0-rc.26` in prisma/web, pushed to the bot remote, with head `0e8666f0e347`. It updates 79 pages for rc.26: signature wording, required capabilities, Prisma's tables in `prisma`, `prisma/config` instead of `@prisma/cli-engine`, and version numbers. No PR is open.
- **The platform packages are left out on purpose.** prisma/web#8961 (actaeon-80) owns them, and is being retargeted to rc.26.
- **Merge order:** #9009 (fences change from `text` to `terminal` on 54 pages, plus the migration-graph component), then #8961, then this branch, which goes after the CLI rc.37 release. #8969 (khan-87) comes later; khan-87 merges main into it and keeps our content.
- **Before opening the PR:**
  - rebase over #9009 and #8961, as `web-rebase-notes.md` says;
  - re-run the command transcripts against published ORM rc.26 and `prisma` rc.37, because hashes and `orm init` output change;
  - set `prisma` to rc.37;
  - use `web-pr-body.md` as the description, after a fresh-reader check;
  - get a drive code review.

  Open the PR as a draft once the ORM is published, and merge it last.

## Decisions taken, open to evidence

- **#31326 (nyx-66)** stops the control client's `readAllSignatures()` and `readLedger()` (without a space) from listing the `_prisma` space. Composer needed it, and it is merged.
- **#31318** is in rc.26 at Will's request. It is breaking: list columns in the PostgreSQL SQL builder are now typed as lists. Composer and the CLI branches use none of its changed names. I checked #472 at 70cf1c2 and #420 at 04779ef.
- **The `orm init` caret defect under npm** is not in rc.26 (the coordinator agreed). hypnos-20 has it for rc.27. The reason it matters: the CLI's own pinned copy of the ORM refuses to run after an `npm update` moves the ORM packages through the caret.
- **Fixes to upgrade scripts go in the published copies** under `skills/.../scripts/`. The archive keeps each script as its PR wrote it; the README now says this.
- **One CodeRabbit finding was declined:** deleting an old snapshot whose profile differs from the snapshot rc.26 emitted at the same storage hash. Snapshots are keyed by storage hash, and the deploy signs with the rc.26 profile. The system-design review agreed, and CodeRabbit withdrew the finding.
- **`@prisma/orm-extension-paradedb`** has no rc.26 release. The release notes list it under "Known problems", and the guide says to stop if an extension has no rc.26 release.

## Rules that apply (from Will's global guidance)

- Act as the `wmadden-electric` bot: push to the `bot` remote, and commit with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`. No AI attribution lines.
- Never amend, rebase or force-push.
- Reviewers are Opus at high effort; implementers are Opus at medium.
- Pass the load limits and the lock to every subagent.
- Never add product code that detects which build it is in.
- Write PR text with the `write-pr-description` skill, and get a fresh-reader check.
- Report to the coordinator, not to Will, unless a question changes the design or what users are promised.
