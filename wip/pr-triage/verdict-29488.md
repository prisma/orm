# #29488 test(client): add functional tests for orderBy on to-many relation scalar fields (v7, DevFigueiredo)

**What it changes.** Adds one functional test suite for a new query feature: `orderBy: { localization: { name: 'asc' } }` where `localization` is a to-many relation. The feature itself lives in an open prisma-engines pull request by the same author, prisma/prisma-engines#5807.

**Safety (step 0).** Three new test files. Safe.

**Line and scope.** Base `v7`. Although titled `test`, this is the client half of a new feature: it adds a public query shape. On Prisma 7 a contributed feature is accepted only when a maintainer judges it in line with Prisma 7's design (`docs/oss/versioning.md`, ADR 295 amended 2026-10-23).

**Direction.** Issue #5837 ("Support for deep orderBy sorting / querying", 2021, 92 upvotes) shows real demand. But:
- Ordering parents by a scalar of many children has no single meaning when a parent has several children. The tests only use one child per parent, so they do not pin which child wins. That is a design question, not a test detail.
- It needs the engines change merged, released and the `v7` engine version bumped, plus the generated client types, before these tests can pass.
- The team builds no features for Prisma 7, so the design review would fall to us on a maintenance line.

My recommendation: decline for Prisma 7 and thank them. On `main`, Prisma 8's ORM client is a different code base, so this PR does not carry over; the idea could be raised there as an issue.

**Quality.** CI on 2026-07-21 failed 41 jobs, all in the shard that runs this suite, as expected while the engine lacks the feature.

**Mechanics.** No DCO sign-off; the one other commit is a merge by `aqrln`. Nobody from the team has replied.

**Wait.** On us since 2026-04-18.

**Verdict: Blocked on us** — a direction call on a new Prisma 7 feature. Recommend Close.

**Draft reply (if declined)**

> Thank you for this and for the engines work behind it, and sorry for the silence. Prisma 7 is now a maintenance line: we take fixes, and community features only when they fit its existing design. Ordering by a field of a to-many relation is a new query shape whose meaning with several related rows still needs a design decision, and it depends on an engines change, so we are not taking it on Prisma 7. Prisma 8, on `main`, has a new client; if you would like this there, an issue describing the use case would be the best start.
