# Plan: the indexes a MongoDB schema implies

Spec: [spec.md](spec.md). Each slice is one pull request with its docs, upgrade instructions and tests.

Merge policy: the MongoDB GA coordinator checks each pull request after its reviews and manual QA, and brings it to Will for approval.

| # | Slice | Depends on | Spec | State |
| --- | --- | --- | --- | --- |
| 0 | An index on a collection with a default collation migrates and verifies (TML-3612) | – | The migration-values spec, section 3 | In review, #31637. Taken over from that project, because slice 1 would make more schemas meet the defect |
| 1 | A relation gets an index (TML-4459), and the config helpers refuse a default control policy they would apply too late (TML-4468) | 0; TML-4378 (ORM wrong data) | Section 1; criteria 1, 2, 3, 8, 11, 12, 14 | In review, #31625. It merges after 0 and TML-4378 |
| 1b | Prisma waits until MongoDB has finished an index before it takes it as done (TML-4483) | – | [slices/unfinished-index.md](slices/unfinished-index.md) | In progress, on `main`, before #31646. It merges before slice 2, whose plan drops the old unique index after creating the new one |
| 1d | `db migrate` names an index that exists under another name (TML-4484), and its payload changes before GA (TML-4686) | The steps in the errors, which left #31646 | The tickets | Split from 1b. Starts when new pull requests are allowed again |
| 2a | A filter of an index holds dates, ObjectIds and other BSON values (TML-4504) | #31624 (the converter); #31647 (`documentShapes`, contract-fields group B) | Section 2, "Values JSON can't hold"; criteria 6, 8 and 13 for filters a user writes | In progress, stacked on #31624 |
| 2a-2 | `contract emit` refuses a filter that can't match its field: a value of another type, an operator a partial filter can't have, mongosh syntax; and settles field names the contract doesn't know (TML-4560) | 2a | [index-filter-checks.md](index-filter-checks.md). Before MongoDB is generally available, because it refuses schemas that are accepted today | Not started; next after 2a, once one of the open pull requests has merged |
| 1c | `db migrate` can be run again after a migration that replaces several indexes stopped between them (TML-4578) | TML-4477 (#31646), which changes the same loop of the runner; 1b | The ticket. The fix has to work for a migration that is already on disk | Moved to the project of TML-4477, which records each finished operation of a migration and so also ends TML-4579 and TML-4580. It merges before 2b or with it |
| 2b | `@unique` on an optional field ignores documents without a value (TML-4460) | 1; 1b; 1c; 2a; 2a-2; ships with contract-fields group B | Section 2; criteria 4 to 9, 11 to 14 | Not started |
| 3 | A relation to one document needs a unique key on the other side (TML-4385, TML-4463) | 2b | Section 3; criteria 10, 11, 14 | Not started |

Validation in every slice: the test files it touches, `typecheck` and `lint` for each touched package, `lint:deps` when imports change. CI runs whole suites and `fixtures:check`.
