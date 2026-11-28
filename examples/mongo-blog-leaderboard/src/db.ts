import mongo from '@prisma/orm-mongo/runtime';
import { contractFromJson } from '@prisma/orm-mongo/static';
import type { Contract } from './contract';
import contractJson from './contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);

export function createClient(options: { url: string; dbName?: string }) {
  return mongo({
    contract,
    url: options.url,
    ...(options.dbName === undefined ? {} : { dbName: options.dbName }),
  });
}

export type Db = ReturnType<typeof createClient>;
