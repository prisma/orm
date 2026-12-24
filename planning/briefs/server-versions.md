# MongoDB driver and server versions we can stand behind for all of Prisma 8

Linear project: https://linear.app/prisma-company/project/mongodb-ga-driver-and-server-versions-we-can-stand-behind-for-all-of-da9765fd0742 (read it first; it lists the tickets)

## The problem

`@prisma/orm-mongo` accepts only version 7 of the `mongodb` driver, and version 8 is already npm's `latest`. We state MongoDB 8.0 as the oldest supported server, but a 7.0 server is accepted without a word, and nothing tests 8.0.

Dropping a driver version, raising the oldest server or refusing a server later stops working applications, so the choice has to be made before GA. Evidence: `ga-bar.md`, sections 1.3, 2.4 and 5, and U12 in `contract-and-upgrade.md`.

## What Will knows

He agreed the MongoDB GA bar on 2026-12-24 and knows this project exists, with its one-line purpose. He then told me to get on with the work. He has not seen or agreed any design for it, and has not read this brief. The bar says we test on the oldest server version we support. Which versions we support is a product promise; bring him one recommendation with the evidence, including what Prisma 6 users run and MongoDB's own end-of-life dates.

## Where the design is written

`docs/Supported Versions.md`, `docs/Public API Compatibility.md`, the decision records on required capabilities (335) and maturity levels (330), "5. Adapters & Targets" in the subsystem docs, and how the PostgreSQL target checks a server's version when signing.

