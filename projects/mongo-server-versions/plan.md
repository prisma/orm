# Plan: MongoDB driver and server versions

The spec is [spec.md](spec.md). Each slice is one pull request. Each is a draft until both review passes, manual QA and CI cover its last commit, and the coordinator of the MongoDB GA work has judged it. Will approves it, and its implementer merges it.

| # | Slice | Outcome | Depends on | State |
| --- | --- | --- | --- | --- |
| 1 | MongoDB 9.0 works, and CI runs it (TML-4452) | Requirement 8, and 9.0 in requirement 9 | | Specified |
| 2 | Our types and values no longer depend on one driver major (TML-4102) | Requirement 4. The family and target packages have no `bson` or `mongodb` of their own | | Not started |
| 3 | Drivers 7 and 8 are accepted (TML-4265) | Requirements 1, 2, 3, 5, and the drivers in 9 and 10 | 2 | Not started |
| 4 | 7.0 is the oldest server, and older ones are refused (TML-4180, TML-4018) | Requirements 6 and 7, and the servers in 9 and 10 | 1 | Not started |

- Slice 2 carries the riskiest assumption, so it starts beside slice 1 once the machine allows. Only one implementer runs at a time, so it follows as soon as slice 1 is in review.
- Slice 4 starts with the feature audit, before the constant changes. If the audit finds a documented feature that 7.0 lacks and that cannot simply be documented, the choice of 7.0 is reopened.
- Slices 2 and 3 change what the three packages publish, so the project that reduces the published names has to know about them.

## Close-out

Manual QA on the packed packages, the page on prisma.io in prisma/web, Linear states, and the removal of this folder once ADR 219, ADR 222 and ADR 335 hold what lasts.
