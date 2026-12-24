import postgres from '@prisma/orm-postgres/runtime';
import { contractFromJson } from '@prisma/orm-postgres/static';
import type { Contract } from './prisma/contract';
import contractJson from './prisma/contract.json' with { type: 'json' };

export const contract = contractFromJson<Contract>(contractJson);

export type TelemetryDb = ReturnType<typeof postgres<Contract>>;

// Compute pauses the service about 5 seconds after its last request, and connections still open then die unnoticed.
const CLOSE_IDLE_CONNECTIONS_AFTER_MS = 1_000;

export function createTelemetryDb(url: string): TelemetryDb {
  return postgres({
    contract,
    url,
    poolOptions: { idleTimeoutMillis: CLOSE_IDLE_CONNECTIONS_AFTER_MS },
  });
}
