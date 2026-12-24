---
changes:
  - id: mongo-server-older-than-7-refused
    summary: |
      Commands that sign, verify or change a MongoDB database refuse a server older than MongoDB 7.0, or one that does not give its version. Check the server of every environment before you upgrade. An application on an older server keeps running.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,json}"
      matches:
        - '@prisma/orm-mongo\b'
---

## `mongo-server-older-than-7-refused`

Ask the user to run this against the MongoDB server of each environment, production included, before the upgrade:

```js
db.runCommand({ buildInfo: 1 }).version
```

- **7.0 or later:** the server passes the check. If it was upgraded from MongoDB 6.0, read the last paragraph too. A service that imitates MongoDB, such as Azure Cosmos DB or Amazon DocumentDB, is not supported, also when it passes.
- **Older than 7.0:** upgrade the server first, or stay on the Prisma release you have. No setting turns the check off.
- **Not authorized, an unknown command, or no version:** Prisma refuses this server too. Give the user in your connection string permission to run the command, or find out why the server gives no version, before you upgrade.
- **Any other error,** such as a failed connection, says nothing about the version. Fix it and ask again.

Do not wait for a deploy to find out. On a server that is refused:

- `prisma db init`, `prisma db update` and `prisma db sign` stop at once.
- `prisma db migrate` stops only when it has anything to write: a migration of the application, new policies, the rules your project sets for how this database may be changed, or a migration that a new Prisma release brings for the collections it keeps for itself. So the first deploy after an upgrade can be refused.
- The dry runs do not warn you: `prisma db init --dry-run`, `prisma db update --dry-run` and `prisma db migrate --dry-run` do not check the server.
- `prisma db verify --schema-only`, from the new packages, reports the server without changing anything, also with a migration pending. Run it against each environment before you deploy. Without `--schema-only`, it first compares the contract signature, the database's record of the contract it was last brought to. With a migration pending it stops there, and does not name the version. On a database last changed by a release candidate of Prisma 8, it can stop with `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` either way: use the `buildInfo` command above.
- The application keeps running, because its client does not check.

A server upgraded from MongoDB 6.0 keeps the feature compatibility version 6.0. Prisma accepts it, but MongoDB then refuses a compound wildcard index, such as `@@index([tenantId, wildcard(metadata)])`, with the error `wildcard indexes do not allow compounding`. The index is allowed once you raise the version. Do that with `db.adminCommand({ setFeatureCompatibilityVersion: "7.0", confirm: true })` once you do not need to go back to 6.0.
