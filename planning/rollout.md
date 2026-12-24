---
type: Plan
title: "Rollout checklist"
description: "What has to happen for the release that makes MongoDB GA."
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-24T09:49:57Z" }
---

# Rollout of MongoDB GA: the checklist

Everything that has to happen to publish the MongoDB packages as GA. It is one list so that nothing scattered across the projects is missed.

**How to add an item.** A project that creates work which must happen at or before the release adds it here when it creates the work, with an owner and a check that shows it is done.

First version, 2026-12-24. The items come from the PostgreSQL checklist and [research/inventory/ga-bar.md](research/inventory/ga-bar.md), section 4. An owner that is a number is a project in [plan.md](plan.md).

## 1. Before the release

| # | Item | Owner | Check |
| --- | --- | --- | --- |
| 1 | Every change to a hash or a stored file is in a release before GA. 1.1 and 1.2 ship in the same one | The coordinator, with 1.1, 1.2, 1.4, 1.5, 1.6 and 1.9 | An application on `8.0.1-ea.0` upgrades to the last version before GA by following the upgrade instructions in order, on a real database |
| 2 | Save samples of every stored file and database record again, including a project read from a Prisma 6 schema and one with an extension. Today's samples have neither | 1.1, 1.2 | The samples are in the repository, written by the release commit's code, and CI runs their test |
| 3 | The test of published paths covers the MongoDB packages. `shells.test.ts` names its four packages by hand | 1.7 | A new export fails the test |
| 4 | Every closed set of values that may need to grow is open, such as pipeline stages and migration commands | 1.7 | Reviewed in `packages/9-public/value-sets.json` |
| 5 | Every name that was replaced on the way is removed | Each project | No deprecated name in the generated API lists |
| 6 | CI runs the oldest supported server and driver, and the newest | 1.8 | The jobs are required |
| 7 | The type-checking measurements include MongoDB | 5.1 | Cases in `test/type-perf` |
| 8 | One runtime benchmark against the plain driver | 5.1 | Published numbers |
| 9 | A real Prisma 6 application has been upgraded by the published guide, on the last version published before GA | 2.3 | No workaround needed |
| 10 | An agent builds a MongoDB application from the docs | 4.1 | The nightly eval passes |
| 9a | The finished Prisma 6 reader has run over the 180 public schemas of the scan, and each schema it still refuses has been looked at. The first point of the bar is met by any refusal, so this shows whether it means anything. 128 were refused on 2026-12-24 | 2.1 | The number and the reasons are in `decisions.md` |
| 11 | The supported databases page claims only what was tested. Today it says any `mongodb://` address works | 5.1, 4.1 | Page and trials agree |
| 11a | A Prisma schema can state a control policy for a MongoDB collection. Without it, a team whose collection another program writes to has no way out of the closed validator except a TypeScript contract | 2.2 | A `tolerated` collection in a Prisma schema gets no validator |

## 2. The release

| # | Item | Check |
| --- | --- | --- |
| 12 | Decide whether to publish as Release Candidate first. It means the same tests and only fixes go in, without the promise. PostgreSQL's soft launch played that part | Decided with Will |
| 13 | Raise the three packages in `packages/0-shared/publish-surface/src/levels.ts` together. A GA package may depend only on GA packages. It cannot be undone within Prisma 8 | The release plan accepts it |
| 14 | In the same pull request: the three READMEs, the table in `docs/oss/versioning.md`, the root README, `levels.test.ts`, the expected versions in `release-plan-packages.test.ts`, then `set-version.ts` and the lockfile. The procedure is "Changing a package's level" in `docs/oss/releasing.md` | CI passes |
| 15 | In prisma/web: the policy page and every page that names MongoDB's level | A search finds no "Early Access" beside MongoDB |

## 3. After the release

| # | Item | Check |
| --- | --- | --- |
| 16 | Tell Early Access users to change `~` to `^` for every Prisma line in `package.json`, by hand. pnpm wrote exact versions for these packages, which never move | In the upgrade notes |
| 17 | Announce it | Agreed with Will |
