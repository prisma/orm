import pgvector from '@prisma/orm-extension-pgvector/runtime';
import { createPostgresControlClient } from '@prisma/orm-postgres/control';
import postgres, { type PostgresOptions } from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './contract';
import contractJson from './contract.json' with { type: 'json' };
import audit from './extension/runtime';

export async function query(url: string, log: NonNullable<PostgresOptions<Contract>['log']>) {
  const db = postgres({
    contract: contractFromJson<Contract>(contractJson),
    url,
    extensions: [pgvector, audit],
    log,
  });
  try {
    return await db.orm.public.User.select('email', 'plan').all();
  } finally {
    await db.close();
  }
}

export async function readContract(url: string, storageHash: string) {
  const client = createPostgresControlClient({ connection: url });
  try {
    return await client.readContract(storageHash);
  } finally {
    await client.close();
  }
}
