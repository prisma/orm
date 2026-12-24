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

Do not wait for a deploy to find out. On an older server, `prisma db init`, `prisma db update` and `prisma db sign` are refused at once, but `prisma db migrate` succeeds as long as neither the application nor the collections Prisma keeps for itself have a migration pending. A release of Prisma can bring such a migration, so the first deploy after an upgrade can be refused even when the application has nothing pending. The application's client does not check, so its queries keep running.

A server upgraded from MongoDB 6.0 keeps the feature compatibility version 6.0. Prisma accepts it, but MongoDB then refuses a compound wildcard index, such as `@@index([tenantId, wildcard(metadata)])`. Raise it with `db.adminCommand({ setFeatureCompatibilityVersion: "7.0", confirm: true })` once you do not need to go back to 6.0.
