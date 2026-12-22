import { int4Column, textColumn } from '@internal/adapter-postgres/column-types';
import postgresAdapter from '@internal/adapter-postgres/control';
import type { Contract } from '@internal/contract/types';
import postgresDriverDescriptor from '@internal/driver-postgres/control';
import sql from '@internal/family-sql/control';
import {
  APP_SPACE_ID,
  createControlStack,
  PRISMA_CONTRACT_SPACE_ID,
} from '@internal/framework-components/control';
import {
  defineContract,
  field,
  model,
  postgres18,
  postgresDriver,
} from '@internal/postgres/contract-builder';
import type { SqlStorage } from '@internal/sql-contract/types';
import { seedTestSignature } from '@internal/sql-runtime/test/utils';
import postgres from '@internal/target-postgres/control';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import type { DevDatabase } from '@repo/test-utils';
import { createDevDatabase, timeouts, withClient } from '@repo/test-utils';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bootstrapPostgresSignTables } from './postgres-bootstrap';

/**
 * Creates a test contract for testing.
 */
function createTestContract(): Contract<SqlStorage> {
  const contractObj = defineContract({
    requiredCapabilities: [...postgres18, ...postgresDriver],
    models: {
      User: model('User', {
        fields: {
          id: field.column(int4Column).id(),
          email: field.column(textColumn),
        },
      }).sql({ table: 'user' }),
    },
  });

  return {
    ...contractObj,
    extensions: {
      postgres: {
        version: '0.0.1',
      },
      pg: {},
    },
  };
}

describe('family instance signSpaces', () => {
  let database: DevDatabase | undefined;
  let connectionString: string | undefined;

  beforeAll(async () => {
    database = await createDevDatabase();
    connectionString = database.connectionString;
  }, timeouts.spinUpPpgDev);

  afterAll(async () => {
    if (database) {
      await database.close();
    }
  }, timeouts.spinUpPpgDev);

  describe('new signature creation', () => {
    beforeEach(async () => {
      if (!connectionString) {
        throw new Error('Connection string not set');
      }

      await withClient(connectionString, async (client) => {
        // Clean up any existing signature
        await client.query('drop schema if exists prisma cascade');
        // Create schema and table
        await bootstrapPostgresSignTables(client);
        // Create table matching contract
        await client.query(`
          create table if not exists "user" (
            "id" int4 not null,
            "email" text not null,
            primary key ("id")
          )
        `);
      });
    }, timeouts.spinUpPpgDev);

    it(
      'creates new signature when none exists',
      async () => {
        if (!connectionString) {
          throw new Error('Connection string not set');
        }

        const contract = createTestContract();
        const serializer = new PostgresContractSerializer();
        const validatedContract = serializer.deserializeContract(
          serializer.serializeContract(contract),
        ) as Contract<SqlStorage>;

        const driver = await postgresDriverDescriptor.create(connectionString);
        try {
          const familyInstance = sql.create(
            createControlStack({
              family: sql,
              target: postgres,
              adapter: postgresAdapter,
              driver: postgresDriverDescriptor,
              extensions: [],
            }),
          );

          const { outcomes: signatures } = await familyInstance.signSpaces({
            driver,
            spaces: [{ space: APP_SPACE_ID, contract: validatedContract, expected: null }],
          });

          expect(signatures).toEqual([
            {
              status: 'created',
              space: APP_SPACE_ID,
              contract: {
                storageHash: validatedContract.storage.storageHash,
                profileHash: validatedContract.profileHash,
              },
            },
          ]);

          // Verify signature was written to database
          const signature = await familyInstance.readSignature({ driver, space: APP_SPACE_ID });
          expect(signature).not.toBeNull();
          expect(signature?.storageHash).toBe(validatedContract.storage.storageHash);
        } finally {
          await driver.close();
        }
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe("without Prisma's own tables", () => {
    beforeEach(async () => {
      if (!connectionString) {
        throw new Error('Connection string not set');
      }
      await withClient(connectionString, async (client) => {
        await client.query('drop schema if exists prisma cascade');
      });
    }, timeouts.spinUpPpgDev);

    it(
      'refuses to sign, saying the tables are missing, as the migration runner does',
      async () => {
        if (!connectionString) {
          throw new Error('Connection string not set');
        }
        const serializer = new PostgresContractSerializer();
        const validatedContract = serializer.deserializeContract(
          serializer.serializeContract(createTestContract()),
        ) as Contract<SqlStorage>;
        const driver = await postgresDriverDescriptor.create(connectionString);
        try {
          const familyInstance = sql.create(
            createControlStack({
              family: sql,
              target: postgres,
              adapter: postgresAdapter,
              driver: postgresDriverDescriptor,
              extensions: [],
            }),
          );

          await expect(
            familyInstance.signSpaces({
              driver,
              spaces: [{ space: APP_SPACE_ID, contract: validatedContract, expected: null }],
            }),
          ).rejects.toMatchObject({
            code: 'MIGRATION.PRISMA_TABLES_MISSING',
            message:
              "Prisma's own tables are missing from this database: prisma.signatures does not exist.",
          });
        } finally {
          await driver.close();
        }
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('signature update', () => {
    beforeEach(async () => {
      if (!connectionString) {
        throw new Error('Connection string not set');
      }

      await withClient(connectionString, async (client) => {
        // Clean up any existing signature
        await client.query('drop schema if exists prisma cascade');
        // Create schema and table
        await bootstrapPostgresSignTables(client);
        // Create table matching contract
        await client.query(`
          create table if not exists "user" (
            "id" int4 not null,
            "email" text not null,
            primary key ("id")
          )
        `);
        // Write initial signature with different hash
        await seedTestSignature(client, {
          storageHash: 'old-hash',
          profileHash: 'old-profile-hash',
        });
      });
    }, timeouts.spinUpPpgDev);

    it(
      'updates signature when hashes differ',
      async () => {
        if (!connectionString) {
          throw new Error('Connection string not set');
        }

        const contract = createTestContract();
        const serializer = new PostgresContractSerializer();
        const validatedContract = serializer.deserializeContract(
          serializer.serializeContract(contract),
        ) as Contract<SqlStorage>;

        const driver = await postgresDriverDescriptor.create(connectionString);
        try {
          const familyInstance = sql.create(
            createControlStack({
              family: sql,
              target: postgres,
              adapter: postgresAdapter,
              driver: postgresDriverDescriptor,
              extensions: [],
            }),
          );

          const { outcomes: signatures } = await familyInstance.signSpaces({
            driver,
            spaces: [
              {
                space: APP_SPACE_ID,
                contract: validatedContract,
                expected: { storageHash: 'old-hash', profileHash: 'old-profile-hash' },
              },
            ],
          });

          expect(signatures).toEqual([
            {
              status: 'updated',
              space: APP_SPACE_ID,
              contract: {
                storageHash: validatedContract.storage.storageHash,
                profileHash: validatedContract.profileHash,
              },
              previous: { storageHash: 'old-hash', profileHash: 'old-profile-hash' },
            },
          ]);

          // Verify signature was updated in database
          const signature = await familyInstance.readSignature({ driver, space: APP_SPACE_ID });
          expect(signature).not.toBeNull();
          expect(signature?.storageHash).toBe(validatedContract.storage.storageHash);
          expect(signature?.storageHash).not.toBe('old-hash');
        } finally {
          await driver.close();
        }
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'preserves existing invariants when re-signing',
      async () => {
        if (!connectionString) {
          throw new Error('Connection string not set');
        }

        await withClient(connectionString, async (client) => {
          await client.query(
            `update prisma.signatures set invariants = $1::text[] where space = 'app'`,
            [['email-verified', 'phone-backfill']],
          );
        });

        const contract = createTestContract();
        const serializer = new PostgresContractSerializer();
        const validatedContract = serializer.deserializeContract(
          serializer.serializeContract(contract),
        ) as Contract<SqlStorage>;

        const driver = await postgresDriverDescriptor.create(connectionString);
        try {
          const familyInstance = sql.create(
            createControlStack({
              family: sql,
              target: postgres,
              adapter: postgresAdapter,
              driver: postgresDriverDescriptor,
              extensions: [],
            }),
          );

          await familyInstance.signSpaces({
            driver,
            spaces: [
              {
                space: APP_SPACE_ID,
                contract: validatedContract,
                expected: { storageHash: 'old-hash', profileHash: 'old-profile-hash' },
              },
            ],
          });

          const signature = await familyInstance.readSignature({ driver, space: APP_SPACE_ID });
          expect(signature?.storageHash).toBe(validatedContract.storage.storageHash);
          expect(signature?.invariants).toEqual(['email-verified', 'phone-backfill']);
        } finally {
          await driver.close();
        }
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'leaves every signature as it was when a later signature write fails',
      async () => {
        if (!connectionString) {
          throw new Error('Connection string not set');
        }

        await withClient(connectionString, async (client) => {
          await client.query(`
            create or replace function refuse_extension_marker() returns trigger as $$
            begin
              if new.space = 'ext' then
                raise exception 'signature write refused';
              end if;
              return new;
            end
            $$ language plpgsql
          `);
          await client.query(`
            create trigger refuse_extension_marker
            before insert or update on prisma.signatures
            for each row execute function refuse_extension_marker()
          `);
        });

        const serializer = new PostgresContractSerializer();
        const validatedContract = serializer.deserializeContract(
          serializer.serializeContract(createTestContract()),
        ) as Contract<SqlStorage>;

        const driver = await postgresDriverDescriptor.create(connectionString);
        try {
          const familyInstance = sql.create(
            createControlStack({
              family: sql,
              target: postgres,
              adapter: postgresAdapter,
              driver: postgresDriverDescriptor,
              extensions: [],
            }),
          );

          await expect(
            familyInstance.signSpaces({
              driver,
              spaces: [
                {
                  space: APP_SPACE_ID,
                  contract: validatedContract,
                  expected: { storageHash: 'old-hash', profileHash: 'old-profile-hash' },
                },
                { space: 'ext', contract: validatedContract, expected: null },
              ],
            }),
          ).rejects.toThrow(/signature write refused/);

          const signatures = await familyInstance.readAllSignatures({ driver });
          expect(
            [...signatures]
              .filter(([space]) => space !== PRISMA_CONTRACT_SPACE_ID)
              .map(([space, signature]) => [space, signature.storageHash]),
          ).toEqual([[APP_SPACE_ID, 'old-hash']]);
        } finally {
          await driver.close();
        }
      },
      timeouts.spinUpPpgDev,
    );
  });

  describe('idempotent behavior', () => {
    beforeEach(async () => {
      if (!connectionString) {
        throw new Error('Connection string not set');
      }

      await withClient(connectionString, async (client) => {
        // Clean up any existing signature
        await client.query('drop schema if exists prisma cascade');
        // Create schema and table
        await bootstrapPostgresSignTables(client);
        // Create table matching contract
        await client.query(`
          create table if not exists "user" (
            "id" int4 not null,
            "email" text not null,
            primary key ("id")
          )
        `);
      });
    }, timeouts.spinUpPpgDev);

    it(
      'no-op when signature already matches',
      async () => {
        if (!connectionString) {
          throw new Error('Connection string not set');
        }

        const contract = createTestContract();
        const serializer = new PostgresContractSerializer();
        const validatedContract = serializer.deserializeContract(
          serializer.serializeContract(contract),
        ) as Contract<SqlStorage>;

        const driver = await postgresDriverDescriptor.create(connectionString);
        try {
          const familyInstance = sql.create(
            createControlStack({
              family: sql,
              target: postgres,
              adapter: postgresAdapter,
              driver: postgresDriverDescriptor,
              extensions: [],
            }),
          );

          const {
            outcomes: [first],
          } = await familyInstance.signSpaces({
            driver,
            spaces: [{ space: APP_SPACE_ID, contract: validatedContract, expected: null }],
          });
          expect(first).toMatchObject({ status: 'created' });

          // Get the signature's updated_at timestamp
          const signatureAfterFirst = await familyInstance.readSignature({
            driver,
            space: APP_SPACE_ID,
          });
          const firstUpdatedAt = signatureAfterFirst?.updatedAt;

          const {
            outcomes: [second],
          } = await familyInstance.signSpaces({
            driver,
            spaces: [
              {
                space: APP_SPACE_ID,
                contract: validatedContract,
                expected: {
                  storageHash: validatedContract.storage.storageHash,
                  profileHash: validatedContract.profileHash,
                },
              },
            ],
          });
          expect(second).toMatchObject({ status: 'unchanged' });

          // Verify signature was not updated (updated_at should be the same)
          const signatureAfterSecond = await familyInstance.readSignature({
            driver,
            space: APP_SPACE_ID,
          });
          expect(signatureAfterSecond?.updatedAt).toEqual(firstUpdatedAt);
        } finally {
          await driver.close();
        }
      },
      timeouts.spinUpPpgDev,
    );
  });
});
