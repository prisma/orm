import { timeouts } from '@repo/test-utils';
import { withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { describe, expect, it } from 'vitest';
import type { LiveServer } from '../live-server';
import { createReleaseCandidateTables, type Driver } from './prisma-tables-space-helpers';

/** A role granted `SELECT` on the application's table `app_items` and on the tables a test names, and the admin connection that set the database up. */
interface Role {
  readonly admin: Driver;
  readonly driver: Driver;
  grant(tables: readonly string[]): Promise<void>;
}

/**
 * The adapter's reads of the Prisma contract space's tables, on MySQL and MariaDB, by a role that holds grants on some of them only, as an application's runtime role does: each read fails closed rather than reading the defaults or an unsigned database.
 */
export function describePrismaTablesGrants(server: LiveServer): void {
  /** Runs `use` with a role granted `SELECT` on `app_items` and `granted`, in a database `prepare` set up. */
  async function withRoleGranted(
    granted: readonly string[],
    prepare: (admin: Driver) => Promise<void>,
    use: (role: Role) => Promise<void>,
  ): Promise<void> {
    await withMysqlDatabase(async ({ url, name }) => {
      const admin = await server.controlDriver.create(url);
      const user = `${name.slice(-12)}_g`;
      const grant = async (tables: readonly string[]) => {
        for (const table of tables) {
          await admin.query(`GRANT SELECT ON \`${name}\`.\`${table}\` TO '${user}'@'%'`);
        }
      };
      try {
        await prepare(admin);
        await admin.query('CREATE TABLE app_items (id int PRIMARY KEY)');
        await admin.query(`CREATE USER '${user}'@'%' IDENTIFIED BY 'pw-1'`);
        await grant(['app_items', ...granted]);
        const asUser = new URL(url);
        asUser.username = user;
        asUser.password = 'pw-1';
        const driver = await server.controlDriver.create(asUser.toString());
        try {
          await use({ admin, driver, grant });
        } finally {
          await driver.close();
        }
      } finally {
        await admin.query(`DROP USER IF EXISTS '${user}'@'%'`).catch(() => undefined);
        await admin.close();
      }
    }, server.urlVariable);
  }

  /** What each of the adapter's reads of the Prisma contract space's tables gives `driver`: `read`, or the code it fails with. */
  async function reads(driver: Driver) {
    const adapter = server.controlAdapter();
    const codeOf = (read: () => Promise<unknown>) =>
      read().then(
        () => 'read',
        (error: unknown) => Object(error).code,
      );
    return {
      config: await codeOf(() => adapter.readDatabaseConfig(driver)),
      signature: await codeOf(() => adapter.readSignature(driver, 'app')),
      signatures: await codeOf(() => adapter.readAllSignatures(driver)),
      ledger: await codeOf(() => adapter.readLedger(driver, 'app')),
    };
  }

  async function readsByRoleGranted(
    granted: readonly string[],
    prepare: (admin: Driver) => Promise<void>,
  ) {
    let result: Record<string, unknown> = {};
    await withRoleGranted(granted, prepare, async ({ driver }) => {
      result = await reads(driver);
    });
    return result;
  }

  async function applyPrismaContractSpace(admin: Driver): Promise<void> {
    expect((await server.applyPrismaContractSpace(admin)).ok).toBe(true);
  }

  describe(`the Prisma contract space's tables read under a role's grants on ${server.displayName}`, {
    timeout: timeouts.databaseOperation,
  }, () => {
    it("fails every read of the Prisma contract space's tables, rather than reading the defaults or an unsigned database, for a role granted only an application table", async () => {
      expect(await readsByRoleGranted([], applyPrismaContractSpace)).toEqual({
        config: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
        signature: 'CONTRACT.SIGNATURE_READ_FAILED',
        signatures: 'CONTRACT.SIGNATURE_READ_FAILED',
        ledger: 'CONTRACT.SIGNATURE_READ_FAILED',
      });
    });

    it('fails only the read of the policies for a role granted prisma_signatures and prisma_ledger but not prisma_config', async () => {
      expect(
        await readsByRoleGranted(['prisma_signatures', 'prisma_ledger'], applyPrismaContractSpace),
      ).toEqual({
        config: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
        signature: 'read',
        signatures: 'read',
        ledger: 'read',
      });
    });

    it("fails every read, as for any space whose signature the role may not read, for a role granted a release candidate's _prisma_marker alone, as an application's role is before its first upgrade", async () => {
      expect(
        await readsByRoleGranted(['_prisma_marker'], (admin) =>
          createReleaseCandidateTables(admin),
        ),
      ).toEqual({
        config: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
        signature: 'CONTRACT.SIGNATURE_READ_FAILED',
        signatures: 'CONTRACT.SIGNATURE_READ_FAILED',
        ledger: 'CONTRACT.SIGNATURE_READ_FAILED',
      });
    });

    it("tells a role granted the release candidates' _prisma_marker alone, before the upgrade, that it may not read prisma_signatures, and reads once the upgrade has run and the role is granted the tables of this release's contract", async () => {
      await withRoleGranted(
        ['_prisma_marker'],
        (admin) => createReleaseCandidateTables(admin),
        async ({ admin, driver, grant }) => {
          const before = await server
            .controlAdapter()
            .readSignature(driver, 'app')
            .catch((error: unknown) => error);
          (await server.applyPrismaContractSpace(admin)).assertOk();
          const afterUpgrade = await reads(driver);
          await grant(['prisma_signatures', 'prisma_config', 'prisma_ledger']);
          const afterGrant = await reads(driver);

          expect({ before, afterUpgrade, afterGrant }).toEqual({
            before: expect.objectContaining({
              code: 'CONTRACT.SIGNATURE_READ_FAILED',
              why: expect.stringContaining('prisma_signatures'),
            }),
            afterUpgrade: {
              config: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
              signature: 'CONTRACT.SIGNATURE_READ_FAILED',
              signatures: 'CONTRACT.SIGNATURE_READ_FAILED',
              ledger: 'CONTRACT.SIGNATURE_READ_FAILED',
            },
            afterGrant: { config: 'read', signature: 'read', signatures: 'read', ledger: 'read' },
          });
        },
      );
    });
  });
}
