# Plan: the indexes a MongoDB schema implies

Spec: [spec.md](spec.md). Each slice is one pull request with its docs, upgrade instructions and tests.

**Order now:** first a pull request of its own that corrects the check of API compatibility (TML-4736), because that check fails on #31648 over a value that breaks nobody. Then #31648. Then #31625 and #31650, each as soon as it is ready; #31650 also needs #31647 first. Before GA, TML-4468 and TML-4560 have to merge as well, because each refuses something that is accepted today.

Each pull request holds one thing and is held against the page of its slice.

Merge policy: the MongoDB GA coordinator checks each pull request after its reviews and manual QA, and brings it to Will for approval.

| # | Slice | Depends on | Spec | State |
| --- | --- | --- | --- | --- |
| 0 | An index on a collection with a default collation migrates and verifies (TML-3612) | – | The migration-values spec, section 3 | Merged, #31637 |
| 1 | A relation gets an index (TML-4459) | 0 and TML-4378 (ORM wrong data), both merged | [slices/relation-index.md](slices/relation-index.md). Section 1; criteria 1, 2, 3, 8, 14, the first half of 11, and 12 without the config helpers | In progress, #31625. Being reduced to this one thing |
| 1e | The config helpers refuse a default control policy that they would apply too late (TML-4468) | 1, whose ADR gets a paragraph | Section 1, "Collections Prisma doesn't manage"; the rest of criterion 12. It also changes ADR 224 | Not started; split from 1. Before GA, because it refuses a config that is accepted today |
| 1f | `contract emit` warns about the relations of a Prisma 6 schema that no index serves (TML-4752) | 1, whose rule it uses | Section 1, "A Prisma 6 schema"; the second half of criterion 11. To settle first: how a team that doesn't want an index silences the warning, which otherwise returns at every emit | Not started; split from 1. Not tied to GA, because it changes no contract |
| 1b | Prisma waits until MongoDB has finished an index before it takes it as done (TML-4483, TML-4510) | TML-4736 | [slices/unfinished-index.md](slices/unfinished-index.md) | In review, #31648, before #31646. It merges before slice 2, whose plan drops the old unique index after creating the new one |
| 1d | `db migrate` names an index that exists under another name (TML-4484), and its payload changes before GA (TML-4686) | The steps in the errors, which left #31646 | The tickets | Not started; split from 1b |
| 2a | A filter of an index holds dates, ObjectIds and other BSON values (TML-4504) | #31624 (the converter), merged; #31647 (`documentShapes`, contract-fields group B) | [slices/filter-values.md](slices/filter-values.md). Section 2, "Values JSON can't hold"; criteria 6, 8, 13 and 14 for filters a user writes | In progress, #31650. Being reduced to this one thing |
| 2a-2 | `contract emit` refuses a filter that can't match its field: a value of another type, an operator a partial filter can't have, mongosh syntax, a field name that no document has, a whole embedded document, or a number that would be rounded (TML-4560) | 2a | [index-filter-checks.md](index-filter-checks.md). Before MongoDB is generally available, because it refuses schemas that are accepted today | Not started; next after 2a. The checks for a field's schema name, a whole document and a rounded number come from #31650 |
| 1c | `db migrate` can be run again after a migration that replaces several indexes stopped between them (TML-4578) | TML-4477 (#31646), which changes the same loop of the runner; 1b | The ticket. The fix has to work for a migration that is already on disk | Moved to the project of TML-4477, which records each finished operation of a migration and so also ends TML-4579 and TML-4580. It merges before 2b or with it |
| 2b | `@unique` on an optional field ignores documents without a value (TML-4460) | 1; 1b; 1c; 2a; 2a-2; ships with contract-fields group B | Section 2; criteria 4 to 9, 11 to 14 | Not started |
| 3 | A relation to one document needs a unique key on the other side (TML-4385, TML-4463) | 2b | Section 3; criteria 10, 11, 14 | Not started |

Validation in every slice: the test files it touches, `typecheck` and `lint` for each touched package, `lint:deps` when imports change. CI runs whole suites and `fixtures:check`.
