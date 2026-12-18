import postgresServerless from '@prisma/orm-postgres/serverless';
import { contractFromJson } from '@prisma/orm-postgres/static';
import { PostCollection, UserCollection } from '../orm-client/collections';
import type { Contract } from './contract.d';
import contractJson from './contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);

const collections = {
  User: UserCollection,
  Post: PostCollection,
};

/**
 * Serverless client, built once per isolate. It holds no database connection. Each request opens
 * its own connection with `postgres.connect({ url })`.
 */
export const postgres = postgresServerless({
  contract,
  collections,
});

/**
 * Serverless client with cursors on, used only by the `/cursor/large` route to stream a large
 * result. Reads through its connections hang behind Cloudflare Hyperdrive.
 */
export const streamingPostgres = postgresServerless({
  contract,
  collections,
  cursor: { batchSize: 100 },
});
