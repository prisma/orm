# Plan: MongoDB driver and server versions

The spec is [spec.md](spec.md). The coordinator of the MongoDB GA work and the product manager approved the design as a whole on 2026-12-24. Each slice is one pull request. Each is a draft until both review passes, manual QA and CI cover its last commit, and the coordinator of the MongoDB GA work has judged it. Will approves it, and its implementer merges it.

| # | Slice | Outcome | Depends on | State |
| --- | --- | --- | --- | --- |
| 1 | MongoDB 9.0 works, and CI runs it (TML-4452, TML-4466) | Requirement 8, and a CI job for 9.0 that takes the server version as an input | | Merged in prisma/orm#31622 |
| 1b | The advice on an interrupted copy is right on every server (TML-4481) | For a copy that somebody wrote, a user is never told that it has ended while it still runs. For the move into a time-series collection that `migration plan` prints, TML-4732 does this, before General Availability. Found while testing 9.0 | 1 | In progress |
| 1c | Copies between collections with different collations work on 9.0 (TML-4497) | A migration that moves documents, and the documented way to copy them back, don't fail with MongoDB's error 51183 | 1, 1b | Not started |
| 2 | Our published types no longer depend on one driver major (TML-4102) | Requirement 4 | | Merged in prisma/orm#31630 |
| 2b | Our packages bring no `bson` of their own (TML-4102) | Requirement 11, and one `bson` in requirement 1 | The project on migration values, which builds BSON values in the family package | Drafted |
| 3 | Drivers 7 and 8 are accepted (TML-4265) | Requirements 1, 2, 3 and 5, and the drivers in 9 and 10 | 2, 2b | Not started |
| 4 | 7.0 is the oldest server, and older ones are refused (TML-4180, TML-4018) | Requirements 6 and 7, and the servers in 9 and 10 | 1 | Specified |

- Slice 2b carries the riskiest assumption, that the BSON classes can be handed over at run time, so it begins with a trial.
- The feature audit of requirement 7 is done: [audit-7.0.md](audit-7.0.md). It confirms 7.0, which compound wildcard indexes need. Slice 4 writes the notes it asks for into the documentation: three uses need a newer server, six corner cases differ, and `$out` into a time-series collection needs 7.0.3. The minimum stays `7.0`, because one documented step is no reason to refuse a server.
- Slice 2 was split after its review: the types can start at once, the values wait for another branch. Both land before the release that makes MongoDB GA.
- Until slice 4, every ordinary job runs 8.2.6, so tests of index use run on an 8.x server already. Slice 4 moves those jobs to 7.0, and then nothing runs on 8.x. The first test with `explain` comes with prisma/orm#31625. Whichever of the two merges second adds the CI step that runs those tests on 8.0, and corrects the sentences in ADR 222 and on the page Supported platforms that say nothing runs on 8.x.
- Slice 3 tells extension authors that the driver's `CreateIndexesOptions` no longer holds index options in version 8, and that `IndexOptions` does. The upgrade trial of slice 2 ran into it.
- Slice 3 also runs the transaction tests on version 8 of the driver. They come with prisma/orm#31627.
- The upsert tests of prisma/orm#31621 start a replica set that MongoDB 9.0 refuses. The transaction fixtures of prisma/orm#31627 have a `startReplicaSet` that works there. The job for 9.0 needs the upsert tests to use it, so whichever of slice 1 and prisma/orm#31621 merges second makes that change.
- Slices 2 and 3 change what the three packages publish, so the project that reduces the published names has to know about them.

## Close-out

Manual QA on the packed packages, the page on prisma.io in prisma/web, Linear states, and the removal of this folder once ADR 219, ADR 222 and ADR 335 hold what lasts.
