# Plan: the indexes a MongoDB schema implies

Spec: [spec.md](spec.md). Each slice is one pull request with its docs, upgrade instructions and tests.

Merge policy: the MongoDB GA coordinator checks each pull request after its reviews and manual QA, and brings it to Will for approval.

| # | Slice | Depends on | Spec | State |
| --- | --- | --- | --- | --- |
| 0 | An index on a collection with a default collation migrates and verifies (TML-3612) | – | The migration-values spec, section 3 | Next. Taken over from that project, because slice 1 would make more schemas meet the defect |
| 1 | A relation gets an index (TML-4459) | 0; TML-4378 (ORM wrong data) | Section 1; criteria 1, 2, 3, 8, 11, 12, 14 | In review: [#31625](https://github.com/prisma/orm/pull/31625). It is built before TML-4378 merges, and merges after it |
| 2 | `@unique` on an optional field ignores documents without a value (TML-4460) | 1; the converter from migration-values slice 1; ships with contract-fields group B | Section 2; criteria 4 to 9, 11 to 14 | Not started |
| 3 | A one-to-one relation needs a unique key (TML-4385) | 2 | Section 3; criteria 10, 11, 14 | Not started |

Validation in every slice: the test files it touches, `typecheck` and `lint` for each touched package, `lint:deps` when imports change. CI runs whole suites and `fixtures:check`.
