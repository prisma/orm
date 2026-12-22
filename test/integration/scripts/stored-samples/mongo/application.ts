import mongo, { type MongoOptions } from '@prisma/orm-mongo/runtime';
import { contractFromJson } from '@prisma/orm-mongo/static';
import type { Contract } from './contract';
import contractJson from './contract.json' with { type: 'json' };

export async function query(url: string, log: NonNullable<MongoOptions<Contract>['log']>) {
  const db = mongo({ contract: contractFromJson<Contract>(contractJson), url, log });
  try {
    return await db.orm.users.select('email', 'plan').all();
  } finally {
    await db.close();
  }
}
