# Shop benchmark

This benchmark compares Prisma 8 with Prisma 7 and with the raw `pg` driver, on ten requests of a small shop.

It measures queries as our documentation leads users to write them: plain ORM calls. It has no prepared statements, and no several counts combined into one hand-written query. A benchmark of queries nobody writes says nothing about what users get.

## Check our numbers

You need Linux, Node 24 or later, pnpm, PostgreSQL 16 or later, and [`oha`](https://github.com/hatoo/oha) 1.17 or later, which sends the requests. macOS should work too, but nobody has tried it: it has no `taskset` to give each process its own core, so results vary more.

```bash
cd benchmarks/shop
pnpm install
createdb shop
export SHOP_DATABASE_URL=postgresql://postgres@localhost:5432/shop
pnpm compare release
```

This compares `pg`, Prisma 7 and the last release of Prisma 8 in about five minutes. It doesn't need the repository's own install. `release` is the version in the root `package.json`, from the registry.

The database must be empty the first time. The benchmark fills it, and later changes and deletes rows in it. It refuses a database that has tables, unless it made the three that it uses. Only one run at a time can measure on a machine, because two would use the same cores. For the same reason, let builds and tests finish first.

The report gives, for every request:

- **Node CPU per request**, in the round where it was lowest;
- **requests per second**, in the round where they were highest. Each client has one core, and all run at once on one database, so this isn't what a server can reach;
- **Node CPU as a share of `pg`, of Prisma 7 and of the first build**: the ratio within each round, and then the median of the rounds. Compare clients with these, because a busy machine slows all of them in a round about equally, as long as nothing else fills some of the cores.

The first build always runs twice, as `release` and `release (copy)`. Whatever lies between the two is noise.

## Measure a change

Run `pnpm install` in the root of the repository. Then keep a build of the code before your change, and compare the working tree with it:

```bash
pnpm keep before             # builds the working tree and keeps it as "before"
# make the change
pnpm compare before tree
pnpm compare before tree --requests customer,signup --rounds 10
```

`tree` is your working tree, built and packed as we publish it. The last table gives its share of the mean of `before` and its copy, and in brackets the middle half of the rounds, such as `94% (91–99)`.

**One run can't show a difference of 5%.** On a shared machine with 16 cores, a build and its copy differed by up to 10% on one request in a run of 5 rounds, and by up to 6% in a run of 8. Use more rounds, and believe a small difference only when two runs show it and it is larger than the one between the copies. Every round's samples are kept as JSON in `.builds/results/`, so runs can be combined.

**Judge results against Prisma 7 only from runs with all ten requests.** A request measured alone gives another share: `customer` took 118% of Prisma 7's CPU time alone, and 124 to 127% in runs with all ten. `--requests` is for comparing builds of Prisma 8 with each other.

- The same apps run on every build, so they can only use API that the oldest one has.
- Other packages get the versions that the repository has when a build is made. The report lists those that differ between the builds.
- Kept builds are folders in `.builds/`. To keep a new build under the same name, delete the old folder first.

## Measure our own time per call

```bash
pnpm per-call                # takes the same builds and --rounds as compare
```

This needs no database and no `oha`. It calls the ORM in one process, on drivers that answer at once, so nearly all the time is ours. It covers the ten requests, and paths that the shop doesn't use: a list column, a client with the cache middleware installed, a SQL driver that has only `query()`, and MongoDB. It reports nothing when the builds return different data.

It stands in for a `pg` client, so it can't judge a driver that sends its own query object to `pg`. Use `compare` for that.

## How it works

- `apps/` has the ten requests for each client: `pg.ts`, `prisma7.ts` and `prisma8-requests.ts`. The first two and `prisma8.ts` are HTTP servers that answer `/<request>?n=<number>`. `in-process.ts` is what `per-call` runs.
- **Every client returns the same data, or there is no report.** `scripts/check.ts` sends each request to every client and compares the answers, and the rows each write stored, with those of `pg`. A date that a client leaves as a string counts as different. It does this before the first round, and again at the end of every round, because a client that starts to answer wrongly after many calls may look fast.
- `scripts/compare.ts` then starts all clients side by side, each on its own core, and sends them the same request at the same time over 10 connections. Every round has its own random order of clients, new processes, and the rows as they were at first. PostgreSQL may use any core. Where two threads share a physical core, two clients may slow each other down.
- `scripts/builds.ts` installs each build of Prisma 8 in its own folder and lets it emit its own contract.

The folder is a pnpm workspace of its own, for two reasons: it installs each build from packages, as users do, where a package of the repository's workspace would be linked to the source folders; and its dependencies stay out of the root's install, checks and lockfile. CI doesn't run it. After a change here, run `pnpm lint` and `pnpm test`, and then `pnpm typecheck`, which also checks the apps against every build in `.builds/`.

On a system for which Prisma 7 has no prebuilt engines, such as NixOS, set `PRISMA_SCHEMA_ENGINE_BINARY` to any existing program. Prisma 7 looks for that engine when it generates its client, but doesn't run it.
