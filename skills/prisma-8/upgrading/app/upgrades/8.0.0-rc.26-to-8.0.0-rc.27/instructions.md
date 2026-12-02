---
from: "8.0.0-rc.26"
to: "8.0.0-rc.27"
changes:
  - id: app-snapshot-gets-emitted-profile
    summary: |
      `prisma contract emit` now gives the snapshot of the emitted contract (`migrations/snapshots/<hash>/`, under the emitted storage hash) the emitted contract's required capabilities and profile hash when it holds others, and reports the snapshot it rewrote. In 8.0.0-rc.26 that snapshot kept the capabilities it was planned with, so a database that `prisma db migrate --to <ref>` created from it, as every Composer deploy does, failed `prisma db verify` with `CONTRACT.SIGNATURE_MISMATCH` ("signed for other capabilities"). Run `prisma contract emit` once and commit the snapshot it rewrites; sign each database created since the upgrade to 8.0.0-rc.26 with `prisma db sign --no-advance-ref`.
---

# The snapshot of the emitted contract gets its capabilities

## `app-snapshot-gets-emitted-profile`

`db migrate --to <ref>` signs the database with the profile hash of the ref's contract snapshot, in `migrations/snapshots/<hash>/`. The profile hash covers the capabilities the contract requires. 8.0.0-rc.26 added `conn.interactiveTransactions` to the capabilities a PostgreSQL contract requires, which changed the emitted profile hash but not the storage hash, so the snapshot of the current contract kept the old list and the old profile hash. A database that `db migrate --to <ref>` created from that snapshot was signed with the old profile hash, and `db verify` failed with `CONTRACT.SIGNATURE_MISMATCH`: "The database is signed for other capabilities". `db migrate` without `--to`, or with `--to @contract`, was not affected.

`contract emit` now updates the `requiredCapabilities` and `profileHash` in that snapshot's `contract.json` when they differ from the emitted contract's, changes nothing else in it, and writes the snapshot's `contract.d.ts` again from it. Its output names the snapshot, and its `--json` output has it under `rewrittenSnapshot`. The Vite plugin's emit does not update the snapshot, because it writes nothing outside its output folder; run `prisma contract emit`.

1. Run `prisma contract emit` in each Prisma project folder. If the output reports an updated snapshot, commit the files under `migrations/snapshots/` that it changed. If it reports none, the snapshot already had the emitted capabilities, and there is nothing to commit.
2. This step is only for an application that was on 8.0.0-rc.26 and created databases on it. List each database that `prisma db migrate --to <ref>` or a Composer deploy created after the upgrade to 8.0.0-rc.26: new environments, preview and pull request databases, and demo databases. Run `prisma db verify --db <url>` against each. A database that fails with `CONTRACT.SIGNATURE_MISMATCH` and "The database is signed for other capabilities" was signed with the old profile hash. Sign it again with the emitted contract:

   ```bash
   prisma db sign --db <url> --no-advance-ref
   ```

   `db sign` checks the database's schema against the emitted contract before it signs, so run it only once the database is at the contract you emitted. If it refuses because the database's change policy allows only migrations, add `--force`; the schema is still checked and the policies are kept.
