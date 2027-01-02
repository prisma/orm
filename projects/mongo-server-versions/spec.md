# MongoDB driver and server versions we can stand behind for all of Prisma 8

Tickets: TML-4265, TML-4102, TML-4180, TML-2320, TML-4018, TML-4452. Evidence and trials: [evidence.md](evidence.md). Order of work: [plan.md](plan.md).

## Problem

After the MongoDB packages become Generally Available, no 8.x release may break their users. Today three things would force that, or leave users stuck:

- **The driver.** We accept only version 7 of `mongodb`. Version 8 came out on 21 December 2026, and an application that has it cannot install Prisma. Under our record on drivers (ADR 219), it would have to wait for Prisma 9.
- **An old server.** We state MongoDB 8.0 as the oldest, but a 7.0 server is accepted without a word. Refusing it after GA would stop applications that work.
- **A new server.** Nothing tests 9.0, and Atlas moves free clusters to the newest version by itself. Our planner takes a value that 9.0 adds to a time-series collection for a change. No user meets that yet, because a time-series collection that Prisma manages can't be created at all today (TML-4131).

## Who it is for

- A team on Prisma 6 that wants to move to Prisma 8 without upgrading its database or replacing its driver first.
- An application that installs the newest driver, or shares one connection between Prisma and Mongoose, which uses driver 7.
- A user whose cluster Atlas moves to a new MongoDB version.

## What we decided, and why

Agreed on 2026-12-24. Each decision is open to evidence.

**We accept drivers `^7.6.0 || ^8.0.0`.** A later 8.x release may add a major. One we accept is dropped only in Prisma 9.

- ADR 219 allows one major at a time and ties each new one to "a breaking framework release". The compatibility policy allows no such release before Prisma 9, so for a database that is GA the two contradict each other, and the published policy wins.
- ADR 219 rejects two majors because their classes differ. They do, and each driver refuses the other's `ObjectId`. But an application that installs one driver has one set of classes, and one build of ours passed the tests on both.
- 7.6 is the first version MongoDB lists with full support for server 9.0.
- Only 8 would shut out applications that share a connection with Mongoose 9, and Node.js 22.18 to 22.23.

**The oldest server is 7.0.3 with the feature compatibility version 7.0**, until MongoDB stops supporting it on 31 August 2027. After that date an 8.x release may drop it, as the version support policy (ADR 222) allows. That policy lowers a minimum only for a concrete need, which here is the team on Prisma 6. MongoDB ended support for 6.0 in July 2025.

**Signing, verifying and migrating refuse an older server**, as on every SQL database (ADR 335), in the words the framework already has.

**The runtime and command-line entry points give the target its BSON classes.** Our target builds `ObjectId`, `Long` and other BSON values with its own copy of `bson`, which would clash with a driver of another major. It cannot import them from `mongodb` instead: 13 entry points would then load the driver, among them `./static` and `./contract-builder`, and ADR 274 keeps the static entry free of it. So the entry points that load the driver hand its classes to the target, the way `setFallbackTemporal` hands over a date library today. Reading a contract without a driver never uses them, so its result cannot depend on which module loaded first. Two of the functions it needs can be computed without `bson`. The other two would serve only an enum of the type `mongo/bson`, which is refused already. If a contract we want to accept turns out to need a BSON value without a driver, we come back to this decision, because the alternative reverses ADR 274.

**`prisma orm init` asks for the whole range,** so a new project gets the newest driver. Driver 8 states Node.js 22.24, and we support 22.18, so slice 3 installs it with each package manager on 22.18, and connects, writes and reads there. If one refuses or the driver fails, `init` asks for `^7.6.0` instead. The documentation says how to stay on 7.

## Requirements

1. An application that lists `mongodb` itself, at 7 or at 8, installs, type-checks and runs. It ends up with one `mongodb` and one `bson`. This holds for npm, pnpm, Yarn with `node_modules` and with Plug'n'Play, and Bun, hoisted and isolated, as ADR 329 lists them. A script checks it from packed packages, so that it can be run again when a driver major is added.
2. An application can pass one driver connection to both Prisma and Mongoose 9, with the `mongodb` line our documentation gives. Mongoose fixes a narrow range (`~7.9` today), so our range alone does not give one copy.
3. A client from another driver major than the one our packages load is refused when it is given to us, before any query. The error has a code, names both versions, and says what to do, with the Mongoose case and the line to write. A client whose major cannot be read is let through. Two copies of the same major keep working. The existing error for a BSON value of another major also says what to do.
4. No published type of ours is built from a driver type, except where it takes or returns the driver's own `MongoClient`, `Db`, `Document` or a class from `@prisma/orm-mongo/bson`. Those are the installed driver's, and ADR 219 lists the places. A small application type-checks against the packed packages with `skipLibCheck: false` on both majors.
5. ADR 219 states the rule for every driver. A minor release may add a driver major when one unchanged build type-checks and passes its tests on every major we accept, and no published type is built from a driver type. When one build cannot, the new major waits for the next major of Prisma. An accepted major is dropped only there. The rule also fits a driver whose types come from a package of their own, as `pg` does. It also says when an application imports a type from the driver itself: for the driver's own options, which we no longer publish.
6. A server older than 7.0.3, and one whose version cannot be read, is refused wherever a SQL database is: by `db init` and `db update`, by `db sign`, by `db verify` when it reads the schema, and by `db migrate` when a migration is pending. Nothing is changed before the refusal, Prisma's own collections included. Commands that only read a schema, and dry runs, are not refused.
7. An audit says which features our documentation offers that 7.0 lacks, as ADR 248 did for PostgreSQL 15. It covers the MongoDB pages in `docs/reference` and on prisma.io, the package's README, the shipped skill, and every operator and option our types offer. Raw commands are out of scope. Where there is one, the documentation says which version it needs.
8. The MongoDB tests pass on 9.0. A time-series collection that has not changed plans nothing there, and no error message states what is untrue on 9.0.
9. Before every merge, CI runs the MongoDB tests on two pairs: server 7.0 with driver 7.6.0, and server 9.0 with driver 8. The tests that check index use with `explain` run on server 8.0 as well, because a server between the two ends can choose differently: a partial unique index serves an include on 7.0 and 9.0, and not on 8.0 and 8.3. Each job prints the driver our packages resolve and fails if it is another one. The other two pairs are run once by hand. The later of slices 3 and 4 completes the pairs. The lockfile holds one driver version, so slice 3 settles how the job installs 7.6.0.
10. The supported versions page gives the driver range, the oldest server, and 31 August 2027 as the end of MongoDB's support for 7.0. The guide for moving from Prisma 6 opens with the oldest server and the check to run, and says that we don't claim Cosmos DB or DocumentDB. The Prisma 6 reader project writes that guide.
11. `./static` and `./contract-builder` load no driver.

## Before GA

Requirements 3, 4 and 6, and dropping drivers 7.0 to 7.5, break users if they come later. They land before the release that makes MongoDB GA.

## Not in this project

- **A check that the server is a replica set.** Nothing in a contract needs one today, and it would need a new kind of refusal in the framework. The transactions project raises it if it needs it.
- **A warning when an application connects to an old server (TML-2320).** ADR 335 rejected reading the database at connect time, because it costs a query at every start. The ticket gets that answer.
- **Atlas, sharded clusters, and services that imitate MongoDB.** The proof project tries the deployments we claim. One that reports a version below 7.0.3 will be refused. Others, such as FerretDB 2, report 7.0.3 or later and pass, which is not support. Slice 4 lists both groups.
- **Bun's minimum version**, the other half of TML-4018. That half moves to its own ticket.
- **The `mariadb` driver**, an exact ordinary dependency whose type we publish. It departs from ADR 219 already and belongs to the work on MariaDB.
- Any change in `packages/1-framework` beyond the driver range that `prisma orm init` installs, which is an existing list, and the wording of the warning of `prisma orm init --probe-db`.

## Assumptions to test early

- The target can take its BSON classes from whoever loads the driver, also in a bundled application. Our packages declare no side effects, so a bundler may drop a module that is imported only to hand them over.
- A client tells its driver major through something public. The version inside a session's id does so on 7.5.0, 7.10.1 and 8.0.0 without connecting; whether reading it sends anything on a connected client is not known.
- Every feature we offer and that works on 8.0 works on 7.0.3 with the feature compatibility version 7.0. A use that 7.0 lacks goes. [The audit](audit-7.0.md) found them, and thought a note enough.
