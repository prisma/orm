# What Prisma 6.19.0 `validate` says about a relation to fields that are not unique, on MongoDB

Run on 2026-12-24. The schema has `author User @relation(fields: [authorName], references: [name])`, or the pair `[name, org]`; the first column says what `User` has.

| `User` has | Prisma 6 |
| --- | --- |
| nothing on `name` | refused, P1012 |
| `@@index([name])` | refused, P1012 |
| `name String @unique` | valid |
| `name String? @unique`, and an optional `authorName` | valid |
| `@@unique([name, org])`, and the relation references only `name` | refused, P1012 |
| nothing on the pair, and the relation references the pair | refused, P1012 |
| `@@unique([name, org])`, and the relation references the pair | valid |
| `@@unique([org, name])`, and the relation references `[name, org]` | valid |

The message: "The argument `references` must refer to a unique criterion in the related model. Consider adding an `@unique` attribute to the field `name` in the model `User`."
