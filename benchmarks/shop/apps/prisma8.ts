import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import { requestsOf } from './prisma8-requests.ts';
import { databaseUrl, serve } from './server.ts';
import type { Contract } from './shop.d.ts';
import contractJson from './shop.json' with { type: 'json' };

const db = postgres({
  contract: contractFromJson<Contract>(contractJson),
  url: databaseUrl ?? '',
});

serve(requestsOf(db.orm.public));
