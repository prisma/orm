---
type: Guide
title: "Coordinating the MongoDB GA work"
description: "How to take over the coordination, start sessions, answer them, judge pull requests and reach Will."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T10:19:23Z" }
---

# Coordinating the MongoDB GA work

**The halt is over since 2027-01-02:** Will lifted it for all work, and wants everything done and through Steward. That includes the hold on new pull requests of 26 December, so work that needs a pull request of its own can have one; the open ones still come first. The order follows from what depends on what: #31655, #31648, #31620, #31784 and #31647 are finished; #31646 follows #31648, and #31696, #31769 and #31660 follow #31646; #31633 follows #31784; #31650 follows #31647; #31644 follows #31631, and #31640, which isn't ours, takes in main after #31631: tell its owner, the Prisma ORM 8 GA Release Coordinator bot on the Mac, when #31631 has merged (told on 2 January that #31640 needs its own entry in ADR 252); #31643 follows #31627. What depends on nothing open goes on now: #31657, #31625, #31631, #31651, #31658, #31627, #31695 with #31702, #31700, and #31641, cut down. Each is first held against its purpose: who meets this, doing what, and is this the smallest change that helps them. When #31625 goes on, its first tests that check index use should run on 8.0 too; whichever of #31625 and #31655 merges second adds that CI step and corrects the two sentences, in ADR 222 and on Supported platforms, that nothing runs on 8.x.

**Before TML-4753 and the migration of Prisma's own collections are ready (2027-01-02):** the longer validators for `Int` would also change `prisma_config`, whose `_id` is an `Int`. ADR 339 allows only new indexes and optional properties there within Prisma 8, and says that the runner must first write the space's signature after each of its migrations, or a stopped run refuses Prisma's own collection. kurtz-37 finds out whether that validator has to change, and shows a stopped run and an older Prisma beside it. A change of ADR 339 is a decision of its own for Will.

**From outside:** prisma/orm#31666 (a contributor, 24 December) proposes a fix for TML-4738, the fields of a variant that is read through its base model. It waits for #31620, which changes the same functions. Then the session that takes project 1.5 judges it first, by the procedure for contributors.

**Steward, since 2027-01-02:** the author asks for the public evaluation with a comment that mentions `@prisma-steward`, as soon as the pull request is ready, CI has passed, the review bot has read the last commit and every thread is answered. An author gets three results, and none above 100 files that count; then only an owner can ask, and the coordinator asks Will for that. An objection is resolved, and a decision that Steward leaves to an owner goes to Will with an independent judgement. The paragraphs below on the halt and its exceptions are history.

**One exception, 2026-12-28:** Will asked, through Primer, to try Steward on one of these pull requests first. It is #31621. Its description was completed for that. Steward rejected it on 2026-12-28 with four failed checks. Will then allowed the fixes on this pull request only, and ragnar-94 made them. The second result, on 19f1566185, has two failed checks, and both are right. One result is left; don't use it before Will has decided. **Decided by Will on 2026-12-29:** the ORM never retries an `upsert`. It sends one command, MongoDB settles a race on exactly the unique key, and every other duplicate-key error reaches the caller, because the application has to choose what to do. The project intent page stays unchanged. ragnar-94 changes #31621 that way; the task is in `wip/drive/mongodb-ga/upsert-retry/decision.md` of the coordinator's workspace. The coordinator checks that every objection of Steward's is handled before anybody asks CodeRabbit or Steward again. The third and last result, on a4527c68f7 (2026-12-29), is a rejection with two failed checks: ADR 359 said what `upsert` returns and the description didn't, which ragnar-94 mends together with one outdated sentence in the MongoDB Family page; and an owner has to authorize the changes to project positioning. An author gets no fourth evaluation, but an owner has no limit. So when ragnar-94 has pushed, CI is green and CodeRabbit is done, the coordinator asks Will to comment `@prisma-steward` on the pull request himself, or to approve it without that. That was done at 85a583aae7, but on 2026-12-29 Will said that inserting `create` is the definition of `upsert` and no decision, and that such implementation detail doesn't belong in the MongoDB Family page. ragnar-94 changes the documents accordingly; ask Will for Steward after that. Agents don't mention Steward there again. Will asked for the fourth evaluation on 2026-12-29. It has nothing against the design or the code; two sentences were missing in the description, and ragnar-94 adds them. Primer has the result with our view. The coordinator recommended to Will to approve without a fifth evaluation. Nobody turns on auto-merge. #31633 and #31643 still contain the old name `_prisma_upsert_inserting` and take the new one in after the halt.

**prisma/orm#31629 merged on 2026-12-30 at 18:13 UTC,** so this exception is finished. **Third exception, 2026-12-29, and the first in priority:** Will said "prioritize" prisma/orm#31629. neville-65 finishes it and puts it through CodeRabbit and Steward, without merging it. Steward's first result (2026-12-29) rejected it with six issues. Three came from the coordinator's idea to refuse `Bytes` ids until #31632, which contradicts ADR 306. Will then decided to put #31632 into #31629, so that neither waits for the other. neville-65 does it, zhenghe-92 answers its questions, and #31632 is closed. Its second result had two faults, now mended, and the third run stopped at Steward's cost limit without a result. On Primer's advice Steward doesn't run again; Will has been asked to decide on 2026-12-29.

**Consolidation, 2026-12-30:** a ticket doesn't need a pull request of its own. Will: "ignore the halt. just go ahead". What a user meets as one thing and what touches the same code goes into one pull request, up to about 50 files, because Steward stops at 8 dollars and Will has to judge it. The halt is lifted for these: #31703 into #31698, #31702 into #31695 (#31700 stays alone: it asks Will something else, and only 5 files are shared), #31707 into #31696, #31652 into #31626. New work is planned in such groups, and still starts only when the open pull requests have merged.

**Halt lifted for three more, 2026-12-30:** prisma/orm#31646, #31648 and #31686 are updated and go through CodeRabbit and Steward, without merging. ceres-98 leads; #31648 is geronimo-11's.

**What is finished first, since the evening of 2026-12-31:** #31655 and #31648, then #31647, #31620 and #31784. On that day, eight pull requests were in review at once and one merged. #31641 is cut down to what the ordinary user needs. After its next push, a pull request changes only for harm or for an objection of Steward's; everything else becomes a ticket. Will gets one question at a time.

**Merge order, 2026-12-31:** #31683 merged on 2026-12-31. #31648, directly on `main`; then #31646; then #31696, reduced to TML-4578, an index that is replaced under its name; then #31695, #31700 after it, and #31702 after that. #31698 was closed on 2026-12-31: ADR 339 lets no 8.x release add a collection for Prisma on MongoDB, and nothing known needs one. #31769, #31696 and #31660 follow #31646. #31626 was closed on 2026-12-31: see decisions.md. #31633 and #31620 can merge in either order, but the second one changes the names (`db.orm.users` or `db.orm.User`) in what the first has added, above all in the loop of `upgrade-instructions/pending/mongo-reads-refuse/app/instructions.md`, which users run as printed. Git shows no conflict for it. #31633 is divided since 2026-12-31: first the builder's names, then `db.orm` by model name with about 150 files. The author can't ask Steward for more than 100 files, but an owner can: ask Will for the mention together with his approval. If it stops at 8 dollars, tell Primer's Steward chat. Don't cut a release between #31648 and #31646 without need: alone, #31648 can stop a run where the wrong signing let it pass, and the next run then repeats the finished migrations once more. #31686 is closed since 2026-12-31, with the agreement of Will: the note in #31646 takes its place.

**What left #31646 and #31648 on 2026-12-31,** because it doesn't follow from their central points, and becomes pull requests of its own after the pause: (1) what an error says after a stop: the rewritten steps, the refused rename, going around a migration and planning one again, TML-4681; (2) two commands at once: the comparison before each operation, and the stops for an outdated run from #31686; (3) an index that exists under another name (TML-4484), and when two index filters count as the same; (4) codes for the driver's errors, TML-4673. The work exists on branches of ceres-98 and geronimo-11.

**Merging, 2026-12-30:** Will: "you don't need to halt that. if it's approved, get it merged." What he has approved on GitHub gets auto-merge at once, in the agreed order, and without asking him again. The halt holds for everything that isn't approved and isn't named here. prisma/orm#31624 merged at 14:15 UTC.

**Second exception, 2026-12-29:** Will allowed ceres-98 to update prisma/orm#31624 and put it through CodeRabbit and Steward, without merging it. #31646, #31648 and #31686 would follow, but Will hasn't lifted the halt for them. Steward passed eight checks at fa8767b858 on 2026-12-29 and escalated the ninth to an owner; Will has been asked to approve.

You hold the plan, start a session for each project, answer those sessions, judge their pull requests, and are Will's one contact for all of it. You don't build features. Will Madden owns this work and approves pull requests in prisma/orm.

If a teammate coordinates this with their own agent, "Will" below means the person that agent works for, except for approvals that only Will can give.

The general way of working is in Will's `drive` skill, `references/several-projects.md` and `references/product-manager.md`. This file holds what is particular to MongoDB, and enough to work without that skill.


## Taking over

1. Read [index.md](index.md), [plan.md](plan.md), [decisions.md](decisions.md) and this file in full. Use [research/](research/README.md) when a topic needs it.
2. Read the design docs on `main`: "1. Data Contract" and "10. MongoDB Family" in `docs/architecture docs/subsystems/`, `docs/design/00-purpose/`, the `mongodb-*` files in `docs/reference/`, and `.agents/rules/never-change-the-framework-domain.mdc`.
3. Compare the plan with reality: the Linear initiative, open pull requests in prisma/orm, and the sessions in [sessions.md](sessions.md).
4. Tell every live session who you are and where to send questions. In Orca, only the chat that started a worker can continue it. If that chat is gone, start a new session from the same branch, with the same brief and the state of the work.
5. Update [sessions.md](sessions.md) and push.

## Without Orca, or without Will's skills

Nothing in the plan needs them; they only save steps.

- **Start a session:** open an agent in its own checkout of prisma/orm. Give it the project's brief, then `briefs/every-brief.md`, and tell it to carry the project through: settle the design, have the spec reviewed by an agent that didn't write it, build in slices of one pull request each, and have each slice reviewed twice by agents that didn't build it, once for design and once for code. Leave out the shared lock, which belongs to one machine.
- **Questions and answers** go through whatever you both have, such as the Linear project or a document.
- **The test for a public interface:** is it consistent with the rest of this product and our others, is it how comparable products do it, does it meet users' expectations, and would we want to change it later?

## Keeping the plan

- Push to `planning/mongodb-ga` straight from a commit: `git push origin HEAD:planning/mongodb-ga`. Fetch and merge first, never rebase; others may push too. Never open a pull request from it. The repository is public, so leave out private details and internal conversations.
- When a decision is made, write it into [decisions.md](decisions.md) with its reason, change [plan.md](plan.md) if the scope or order changes, and push in the same turn. The branch is only useful if it is true when somebody picks it up.
- **Keep the Linear initiative current, so that Will can follow the progress there** (asked again on 2026-12-29). The session changes its own ticket in the same turn in which its pull request changes state, links the pull request, and gives every slice a ticket. The coordinator compares all tickets with the pull requests whenever one merges, is approved or is sent to Will, and at least once a day. The coordinator then posts a project update with a health on each project that changed: what merged, what waits and for whom, what is next. Once a week, and when the largest risk changes, it posts one on the initiative. A project that hasn't started has one ticket that stands for it.
- **Steward stops an evaluation at a cost of 8 dollars,** which a large pull request reaches before all nine checks are settled (#31629 with 384 hunks and #31624, both on 2026-12-29). Such a result counts as one of the author's three. The next evaluation goes on from it and judges again only what changed and what wasn't settled, so mend the issues in few files and one push. Don't join pull requests that are large already.
- **CodeRabbit takes 25 messages an hour from our bot account, for all pull requests together.** A request for a review counts, and so does every reply in one of its threads, also without a mention (seen 2026-12-29). Resolve a thread that is fixed without a reply, and reply only where you don't follow the comment.
- **A pull request that is stacked on another one wakes its owner when the lower one changes.** So when some work is halted, also tell the sessions that own stacked pull requests, the closed ones too, not to react to a conflict. On 2026-12-29 three halted drafts got pushes that way.
- **Keep the status page true at all times** (Will, 2026-12-30). A script brings merges, approvals and conflicts every five minutes. Everything in words is the coordinator's: change `status/items.json` and `status/projects.json` in the same turn in which a pull request gets a new step, joins another, waits for somebody else, or needs Will, and run `status/update.py`. Before each report to him, read the page once as he would.
- **The status page shows the progress by stream and project,** in the form of the plan for PostgreSQL's GA, as Will asked on 2026-12-29. It counts from `status/projects.json`, which maps each ticket of a project to its pull requests; whether those have merged comes from GitHub. When you compare the tickets, also add new ones there, map each new pull request, and correct `next` and `note`. `"more"` in a ticket's list means that work remains after those pull requests; `"decision"` marks a project that waits for a decision by Will.
- Project state and tickets live in Linear. Will reads the progress there, on the initiative page, not here (2026-12-24). It is only right if every slice has a ticket in the right state, so check that when you go through the release checklist. Merging a pull request closes the ticket in its title even when work remains, so check states against the code.
- Project numbers such as 1.5 are this plan's. The inventory files number their own sections, so name the file when you mean one of those.
- [rollout.md](rollout.md) is the release checklist. Update it when an item's pull request merges, and go through all of it at least once a week. Whatever a session reports that must happen at the release goes in at once.
- A pull request may not make a known defect worse and leave the fix to the checklist. The checklist covers the GA release, and an ordinary release can come first.
- Never drop or postpone a project alone. Agree it with Will.

## Starting a project's session

Use `scripts/start-piece.sh` of the `drive` skill. It adds the standard text and [briefs/every-brief.md](briefs/every-brief.md) to a brief from [briefs/](briefs/), and refuses a brief that lacks the problem, what Will knows, or what the design says at that point:

```bash
bash ~/.claude/skills/drive/scripts/start-piece.sh planning/briefs/<project>.md --environment local --worktree new-child --name mongo-<project> --base-branch origin/main --task-title 'MongoDB GA: <project>'
```

A brief names the problem as a user meets it, the evidence, and the passages of the design that say what should happen. It says that the design in it is a best effort, open to challenge. It gives a decision with its reason, never as an order from Will.

Nine projects at once, each with its own implementers, reviewers and QA, was too much: on 2026-12-24 the machine ran out of memory and had to end agents. Keep about ten agents of this work running at once, and start no project until two or three have finished. Six sessions at once is a lot when several are designing. The machine has 23 GB of memory, and heavy commands share one lock. What runs out first is Will's attention and yours.

## Between the sessions and Will

Will asked for this on 2026-12-24. The process comes from the coordinator of the user journey evals, who had been running ten sessions this way.

**A session decides alone** when it can show all five: the fix is checked; it follows the documented design, with the passages; it stays inside the project's layers, principles and decisions; public interfaces stay as they are or match our other products, prior art or convention; and we would be happy to keep them for good. If one doesn't hold, it changes the fix.

**Otherwise it asks you.** For a question about users, scope or what GA needs, ask the product manager ([product-manager.md](product-manager.md)) unless the records answer it plainly. Give it the question and the evidence, without your own view. Try to settle the question from the design docs and the evidence, and say what your answer rests on. Don't pass a question on because it is hard, and don't guess what Will thinks.

**It goes to Will** only if you and the product manager can't settle it from the plan and the ORM's recorded direction, architecture and design. That is when a brief can't be met, something we believed is wrong, a recorded decision would have to be reversed, a stored format or public interface is one we aren't sure we can keep, or it stays ambiguous after you have read what there is. Before you write to Will:

- Read the evidence yourself. Don't recommend from memory.
- Read the design docs for the topic, all of them, before the first sentence with an opinion.
- Look up what Will last said about it, in the sessions' chats too.
- Ask what the thing is for before how it works.

Then write one subject per message, from the beginning, in full plain sentences, starting with what a user does and sees. Will has none of it in mind. Give your own view and what would change it. Don't ask for agreement on something you can decide.

**Give a session the passage, not "Will agreed".** A session can't treat your message as his approval, and its permission check may refuse a step that rests on it. That happened with a one-line framework change on the first day. Name the design passage or the recorded decision. If only his own word will do, tell him once which chat needs it.

**Bring the answer back** in Will's words, and say what a go-ahead was for. Agreement to start isn't agreement to a design. Record the decision in [decisions.md](decisions.md) and Linear.

If a question turns into one of product direction, give it a session that works on it with Will directly, before you propose anything.

## Approving a design

Will asked on 2026-12-24 that you and the product manager both approve each project's design as a whole, before anything of it merges. Send the product manager the spec without your own view, and read it yourself. One of you sees users and the bar, the other sees the architecture and what other projects are changing. Combine both answers into one reply to the session. A design that changes much afterwards comes back.

## Judging a pull request

Each pull request stays a draft until it has passed. The review bot CodeRabbit skips drafts, so the session asks it for a review on the draft; on the first day it found defects in two pull requests just after they were marked ready, one of them already approved. The session first gets both passes of `drive-review` clean, manual QA done and checks green on the pushed commit, and tells you. Then the product reviewer of `drive-review`, who didn't build it (Opus, medium effort), reviews it.

Give that reviewer the fixed text "What to tell a reviewer" in the `drive-review` skill and nothing else: no questions, no doubts, nothing you call settled. Will on 2026-12-25: "You give them the brief, spec, design and the implementation and tell them to review." Until then our judging briefs held seven questions and often a point to look at above all, and a reviewer with questions answers them and stops looking. Fill in:

- **Who you are:** `reviewers/product.md` of the skill.
- **The work:** the worktree and range, the description and the diff in the coordinator's `wip/drive/mongodb-ga/judge/`.
- **It answers to:** [the plan](plan.md), whose section "The bar" says what GA requires, then the project's brief or spec, then the slice's spec.
- **Sources:** `docs/design/00-purpose/`, the subsystem documents and decision records the spec names, [decisions.md](decisions.md), [rollout.md](rollout.md), `docs/oss/versioning.md` and `.agents/rules/`.

A doubt of your own goes into the project's spec, or you look into it yourself. Then decide, with the review and with what Will looks at: whether the change has a place and is wanted now, whether it fits the direction and the architecture, whether it stayed on its problem, and whether it commits us to an interface or a format we can't keep.

When a slice reworks existing reading or writing and should change nothing for users, also ask for the section "Run the old version against the new" of `drive-review`: a third reviewer runs both versions side by side. In another project this found a query that could hang, after three rounds of reading had passed it. To tell whether a value is a promise, use `isThenable` from `@internal/utils/promise`: `instanceof Promise` is wrong when an application replaces the global one, and MongoDB rows then came back empty without an error.

**When it stores something new,** look whether it extends the projects in `test/integration/scripts/stored-samples/` (ADR 331, "Samples from real releases"). prisma/orm#31647 didn't, and I had missed it: Steward found it on 28 December. After the release that saves the samples it is too late.

**Steward, a bot, compares each pull request with the design docs** and comments on it. It blocks nothing, but it has found real gaps. So tell Will that a pull request is ready only when Steward has read the last commit, or tell him that it hasn't: on 28 December prisma/orm#31655 was ready and a draft again within minutes. Where we disagree with it, `weigh` in `items.json` says why.

Read its evidence critically; the verdict is yours. Write each verdict beside what Will then decides, with his reason, in the table below. Where they differ, the reviewer has something to learn.

| Pull request | Verdict | Will's decision |
| --- | --- | --- |
| prisma/orm#31623 create requires an id MongoDB can't fill | Send. The strongest argument against: it breaks `where({ sku }).upsert({ create: { name } })`, which stored the right document. SQL requires the whole record too, and only the strict choice can be loosened later | Approved, 2026-12-24 |
| prisma/orm#31621 `upsert` stores `create` on insert | The reader: send. The coordinator: send back once, because `inc` on a stored `null` would succeed in `upsert` and fail in `updateFirst`, which could not be tightened after GA | |
| prisma/orm#31619 `include`, `create` and updates | Send back once: for a refused `upsert` the error advises two steps that can create a document twice, where one combined operation is enough | |
| prisma/orm#31627 transactions in the runtime | Sent, after two sentences that become false were corrected. Back in work since 27 December: Will objects to "there are no nested transactions", which came from the project brief and which I had accepted. vader-75 settles it with Will. prisma/orm#31643 depends on it. Judge both again after that | |
| prisma/orm#31630 types that don't depend on the driver | Send, after the description says that it departs from ADR 219 | Approved, 2026-12-24 |
| prisma/orm#31628 a model is embedded only by its owner | Send back once: for an owned model the message leaves out that its documents are in a collection named after it | |
| prisma/orm#31626 validators derived in one place | Send | |
| prisma/orm#31643 `db.transaction()` | Send back once: an error advises a step its reader can't take yet, and the skill's replacement for `onDelete` leaves out that Prisma 6 may still write | |
| prisma/orm#31622 unchanged collations, and CI on 9.0 | Send back once: removing a collation setting would pass in silence though the signed contract shows it, and "supports 9.0" leaves out a known failure | |
| prisma/orm#31632 a `Uuid` type, and `Bytes` refuses UUIDs | Send back once: a team that can't stop its programs doesn't find the way out where it meets the error | |
| prisma/orm#31637 indexes on a collection with a default collation | Send back once: `db update` can drop a unique index and fail to build the new one, and neither the description nor the instructions say so | |
| prisma/orm#31624 BSON values in migration files | Send back once: the new rule for file formats below GA was worded so that this change breaks it | |
| prisma/orm#31641 advice after an interrupted copy | Send, after ADR 198 and the project plan are corrected | |
| prisma/orm#31655 MongoDB 7.0 is the oldest server | Send, after a few statements are corrected | |
| prisma/orm#31620 a read fails when a value doesn't fit | Send, after corrections of text. The strongest argument against: one old document can stop a page that works today, and the only warning is a script | |
| prisma/orm#31633 names on the client | Send, after two corrections of text. The strongest argument against: an update used as a claim lets every caller through, with no compile error | |
| prisma/orm#31652 two validators are compared by the fields they hold | Send, after small corrections, one of them an error that could make an agent delete documents too soon | |
| prisma/orm#31647 the contract format | Send, after corrections of text. It departed from the rule on format versions without saying so | |
| prisma/orm#31650 dates and ids in index filters | Send, after corrections of text: the page claimed that every filter giving a wrong index is refused, and an id written as text is not | |
| prisma/orm#31657 transforms with the typed builder | Send, after corrections of text: a change that reaches ordinary client queries was presented as one for migrations | |
| prisma/orm#31660 rules added by hand to a validator | Send back once: the option that accepts a removal goes by name, so a different rule of the same name in production is deleted in silence | |
| prisma/orm#31660, second time | Send at 378f3b9668: the option takes the value, and a fresh agent finished three tasks on a real server without losing a rule | |
| prisma/orm#31646 a stopped `db migrate` goes on where it stopped | Send back once, for its texts: 8.0.1 can delete documents here, and neither the page nor the upgrade instructions said so | |
| prisma/orm#31646, second time | Send at 3a635c5f2a: the loss comes first on the page and in the upgrade instructions, which a fresh agent followed on five databases without losing a document. Only wording changed after that, and I read the last version | |
| prisma/orm#31648 `db migrate` waits for an unfinished index build | Send back once, for its texts: databases that 8.0.1 already signed for an index they lost are told that they have nothing to do | |
| prisma/orm#31648, second time | Send at f21c856f0b: a fresh agent repaired two damaged databases with the new instructions and lost nothing | |
| prisma/orm#31683 `db update` keeps the collections of extensions | Send after three corrections to its texts: the general advice for a collection that exists contradicts the new section, and following it loses the extension's collection | |
| prisma/orm#31686 `db migrate` stops before it drops what 8.0.1 renamed into place | Send back once, for its messages: a team that rebuilds a collection in two deploys is stopped too, and the message leads it to put the old documents back. Corrected; on Will's list since 25 December | |
| prisma/orm#31695 `db init` beside undeclared collections; what `db update` says it drops | Send after three corrections. The reviewer got the fixed text for the first time, and found that a hand-made index MongoDB allows still blocks `db init`. Corrected; on Will's list since 25 December | |
| prisma/orm#31700 What `db init` advises when it refuses | Send after one addition. Only texts, so I read it myself and started no reviewer. A third advice that ends in `db update` had no warning. Added; on Will's list since 25 December | |
| prisma/orm#31698 Names that begin with `prisma_` are reserved on MongoDB | Send once its texts are corrected. The reviewer said "ready". One case stays without a warning: no copy of the signed contract, and the new collection exists already. The documents stay, and the instructions say so | |
| prisma/orm#31702 `db update` names and warns when it switches off change stream images | Send once the way out for a project with a Prisma schema is right. A small change, so I read it myself and started no reviewer. Corrected; on Will's list since 25 December | |
| prisma/orm#31703 `db sign` and `db verify` explain a reserved collection name | Send once its texts are corrected. The rename has to reach the application that still runs with Prisma 6, or it creates the old collection again. A small change, so I read it myself and started no reviewer | |
 Problems go back to the session. When it passes, the session marks it ready, and you give Will the link, what changes for a user, the trade-offs and what can't be undone. Will approves on GitHub, and the session merges. Don't approve, push or merge for a session.
| prisma/orm#31704 two sentences of the CLI, on every database | Send. Text only, so I read it myself. It touches `packages/1-framework`, but no type, export or concept | |
| prisma/orm#31696 with prisma/orm#31699 the record of finished operations | Send back once: the page says all four tickets were tested on a server, but the replaced indexes (TML-4578), the only case a planned migration meets, have no test. And its 17 points to accept bury the important ones. Both corrected; #31699 is merged into it, and it is on Will's list since 26 December. TML-4606, a rare loss found by reading, gets its own pull request before GA, so that this one isn't reviewed again | |
| prisma/orm#31696, second time: `db update` goes on with an extension's unfinished migration | Send. On Will's list since 26 December. The review bot found four gaps in the advice after a stop, one of which I had read and missed: advice that tells people to change data by hand needs a trial, not only a reading. The last texts have been read and not tried. The conflict with prisma/orm#31683 is resolved once that is in `main`, and ceres-98 reads the merge. About 200 lines of code changed, so I read them myself; the engineer who knows the record had approved the rule. No new field. A stopped `db update` had left a project without migrations with no command that worked | |
| prisma/orm#31707 (TML-4606) an update that replaces a value isn't taken for one that only fills | Send. One condition in one function, so I read it myself. The loss was real on a server, and so was a second form. It costs an extra stop for hand-written updates only. On Will's list since 26 December | |

If you notice that you pass things on without judging them, start a separate review coordinator.

### Before a pull request goes to Will

**Everybody who can judge a version gets the same one at the same time, on the draft** (`drive`, since 2026-12-31): the author's cold reviewers and newcomers, the coordinator's new reader of the whole, the local run of Steward's evaluation, CodeRabbit by a comment, and manual QA. So the author says when the draft is ready for that, and not after each reviewer. All findings are answered in one push, and one reader reads these fixes once, all together. After that only harm is a reason for another push, or an objection of Steward's, because Will approves over none. Steward itself comes last, on the finished page. Don't wait for a paused CodeRabbit.

1. **Somebody new has read the whole on its last commit.** If only fixes came after that reading, the reader who checks the fixes is enough. You know the work too well: on 25 December the coordinator saw two extras in prisma/orm#31646 and let them pass. Give a reader who knows nothing of your chat (`fresh-reader.sh` in `/Users/Shared/claude-shared`) the slice's spec as it was reviewed, the whole diff and the published page. Ask what the central point is, what in the diff doesn't follow from the spec, and what in the spec doesn't follow from that point. Ask also what happens if we don't merge it at all: prisma/orm#31698 had passed every review before somebody asked, and it wasn't needed. Save the answer as `wip/drive/mongodb-ga/judge/<number>-<first ten characters of the commit>.md`. The status page lists a pull request for approval only if that file exists for its last commit, so a push takes it off the list.
2. **It can be judged without another open pull request.** If an objection is answered with "another one settles this", the border between the two is probably wrong.
3. **What the change breaks, it mends.** If it makes a command say or do something wrong that was right before, that is corrected in the same pull request. It isn't listed under "Reasons against it" with a ticket, also when the correction needs the framework folder: then the question about that goes to Will by itself, before the pull request does. In prisma/orm#31648, `db verify` newly reported an unfinished index and printed steps to change the contract, and the coordinator had put that off.
4. **"Reasons against it" has the size of the real thing.** It holds what this change makes worse for ordinary users. A danger that exists without the change isn't a reason against it, and neither is a small thing that our maturity level allows, such as one more permission that the built-in roles have. Such facts stand in "Everything that changes" and in the upgrade instructions, plainly and completely.
5. **Nothing is still to come.** The description is final before Steward is asked, because an edit marks its result as outdated and folds it, and Will then sees none (prisma/orm#31695 on 31 December). Also through: CI, CodeRabbit without an open thread, and Steward, which has no objection left. The only thing that may be open is an authorization that Steward itself asks an owner for, of a change that contradicts nothing. CodeRabbit reviews again when a draft is marked ready, so wait for that. What Steward leaves to an owner is judged by the reader first: is what it says true, and does it do harm? Will gets that judgement with ours, because his approval answers only what he knew of. An objection is resolved in the pull request. That `main` has the same fault, that it is rare, or that a ticket follows isn't an answer to it, and Will isn't asked to approve over it (prisma/orm#31655 and #31641 on 31 December). If you are sure that Steward is wrong, show it the passage that decides it, or have the passage corrected. When the author has no evaluation left, the local run shows first whether the objection is gone, and then an owner is asked for one. If a correction is still planned, it is a draft.

Then set its tickets to "In Review" in Linear, which means exactly "waits for Will", and back to "In Progress" when it becomes a draft again. Ask once, and again only if something has changed for him.

## The page of what needs Will

Will asked on 2026-12-25 for one place that shows what needs his attention and stays current, because he can't keep track of it in the chat. It is [the README of the branch `planning/mongodb-ga-status`](https://github.com/prisma/orm/blob/planning/mongodb-ga-status/README.md). [update.py](status/update.py) writes it from GitHub's live state and from [items.json](status/items.json). The Orca automation "MongoDB GA status page" runs it every five minutes through `status/refresh.sh`, which always fails on purpose, so that no agent starts. Errors, approvals and merges go to `wip/drive/mongodb-ga/status-news.log` of the coordinator's workspace. The log wakes nobody, and Orca lets a script send no mail in the name of a session. The owner of a pull request is woken when it merges and reports it to you. That can release work of another session, so pass it on, and read the log whenever you are awake:

| Merged | Tell |
| --- | --- |
| prisma/orm#31640, #31621, #31625 (told about #31619 on 27 December) | neville-65 (2.1) |
| prisma/orm#31655, #31641, when approved | parmenides-35 (1.8), who turns on auto-merge. The two conflict with each other in texts, so the second one takes in main once more. prisma/orm#31622 merged on 27 December |
| prisma/orm#31637, #31648, #31650 | geronimo-11 (1.11) starts TML-4560 |

Every message that asks him for an approval links to it: he had to ask where the list is although it existed.

GitHub can't tell what Will should weigh, so `items.json` is yours to keep. When a pull request is ready for him, set `asked` and `weigh`. Until then, `next` says what it waits for. Remove an entry from `other` when he has dealt with it. Commit the file; the page takes it from the working tree.

## What Will hears, and when

**Before a question goes to Will, answer it yourself in this order.** Who meets this, doing what, and how often? If you can't name an ordinary user, it is a ticket of low priority and no question. If it is real, do the recorded design, the principles or the bar settle it? Then decide, and he sees it in the pull request. Only what is left is for him: whether we want something, a recorded decision that has to fall, or a step that only he can take. The need for his permission, as for a change in the framework folder, doesn't make a problem real. On 30 and 31 December the coordinator asked him about twenty times for such a permission, for two first deploys at the same moment on a new database. An unanswered question isn't asked again in each message: it stands on the status page.

Something is ready for approval, a question needs Will, or Will asks. No progress reports. When nothing needs Will, keep working and don't wait to be told: on the first day the plan was in Linear and nobody had started the first sessions, although nothing stood in the way.

## Mistakes already made here

- **Questions taken to Will that the plan already answered.** Whether GA includes nested indexes, and whether a reader may accept `onDelete`, both followed from the bar and from a principle he had just explained. Try the principles, the bar and PostgreSQL's design first. The same happened with a one-line framework fix that ADR 250 already called for: the framework rule asks you to tell Will before it is built, not to ask him whether a correct fix is allowed. If they should have answered a question and didn't, improve them.
- **Designs proposed without reading the docs.** The coordinator suggested keeping `onDelete` in the contract with a warning, called `NoAction` harmless, and suggested changing the framework's relation type. The Data Contract doc, a ticket and a repository rule each said otherwise.
- **Old features treated as gaps.** Every construct the Prisma 6 reader refuses looked like something Prisma 8 had to gain. The reader translates or refuses.
- **Tests queued on the machine instead of in CI.** The brief sent every build and test through one lock with plain `flock`. After four hours most first slices had code and none had a pull request, with 32 commands waiting for the lock. Will had to ask why. Look at what your sessions are waiting for, not only at what they send you.
- **Will asked about the machine.** When the disk ran low, the coordinator asked him whether to delete unused container images. Upkeep of the machine has an owner, the Primer bot, who already had the report. He has no more context for such a question than you do, and it takes his attention from the work.
- **A new process invented.** The first proposal had its own definition of GA, when the one for PostgreSQL existed and worked.
- **Pull requests that grew by review findings until nobody could judge them.** By 31 December prisma/orm#31646, #31648 and #31626 had two to four parts that didn't follow from their purpose, and descriptions of 3000 words. Each round of review had checked the new sentences, and none the whole; the coordinator's scope check came once, before the growth. The rule on reading the page as a stranger existed, but nothing showed that it had been skipped, and Will was asked several times for an approval that he couldn't give. Our brief also told authors to open with what he has to accept, which buried what the change is. Primer's evaluation of 31 December found the cause: of each finding we asked whether it was right and serious, and never whether it belonged to the pull request. `drive` asks that now, and somebody new reads the whole before Will is asked.
