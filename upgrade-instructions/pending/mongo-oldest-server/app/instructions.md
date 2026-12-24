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

If it returns 7.0 or later, there is nothing to change. If it is older, upgrade the server first, or stay on the Prisma release you have. No setting turns the check off.

Do not wait for a deploy to find out. On an older server, `prisma db init`, `prisma db update` and `prisma db sign` are refused at once, but `prisma db migrate` only when it has anything to write. That can be a migration of the application, a changed policy, or a migration that a new Prisma release brings for the collections it keeps for itself. So the first deploy after an upgrade can be refused. The dry runs do not warn you: `prisma db init --dry-run`, `prisma db update --dry-run` and `prisma db migrate --dry-run` do not check the server. Once the new packages are installed, `prisma db verify --schema-only` reports an old server without changing anything, also with a migration pending. Run it against each environment before you deploy. Without `--schema-only`, `prisma db verify` stops at the contract signature when a migration is pending, and does not name the version. The application's client does not check, so its queries keep running.

A server upgraded from MongoDB 6.0 keeps the feature compatibility version 6.0. Prisma accepts it, but MongoDB then refuses a compound wildcard index, such as `@@index([tenantId, wildcard(metadata)])`, with the error `wildcard indexes do not allow compounding`. The index is allowed once you raise the version. Do that with `db.adminCommand({ setFeatureCompatibilityVersion: "7.0", confirm: true })` once you do not need to go back to 6.0.
