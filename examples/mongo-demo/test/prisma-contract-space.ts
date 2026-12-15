import { createMongoControlClient } from '@prisma/orm-mongo/control';

/**
 * Brings the collections Prisma keeps its own records in up to date, as `db migrate` does before it runs the migration runner. A test that runs the runner directly does this first.
 */
export async function bringPrismaContractSpaceUpToDate(url: string): Promise<void> {
  const client = createMongoControlClient({ connection: url });
  try {
    await client.bringPrismaContractSpaceUpToDate();
  } finally {
    await client.close();
  }
}
