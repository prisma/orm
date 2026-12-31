---
changes:
  - id: mongo-server-older-than-7-refused
    summary: |
      Commands that sign, verify or change a MongoDB database refuse a server older than MongoDB 7.0, or one whose version they can't read. Check the server of every environment before you upgrade. An application on an older server keeps running.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,json}"
      matches:
        - '@prisma/orm-mongo\b'
---

## `mongo-server-older-than-7-refused`

Before the upgrade, ask the user to run this against the MongoDB server of each environment, production included, with the user that Prisma connects as:

```js
db.runCommand({ buildInfo: 1 }).version
```

- **7.0 or later:** nothing to do.
- **Older than 7.0:** upgrade the server first, or stay on the Prisma release you have. No setting turns the check off.
- **No version:** Prisma refuses this server too. Find out why it doesn't give its version before you upgrade.
- **An error:** Prisma stops with that error. Fix its cause before you upgrade.

On a server that is refused, `prisma db init`, `prisma db update` and `prisma db sign` fail, and so does `prisma db migrate` when it has something to write. `prisma db verify` fails when it reads the schema, which it doesn't with `--signature-only` or when the contract signature is missing or different. The dry runs don't check the version, so one that passes doesn't show that the server is supported. The application keeps running, because its client doesn't check either.
