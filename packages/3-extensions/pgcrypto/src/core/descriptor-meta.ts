import type { QueryOperationTypesForCodecs } from '../types/operation-types';
import { moduleBase } from './module-base';

const pgcryptoPackMetaBase = {
  kind: 'extension',
  id: 'pgcrypto',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  types: {
    queryOperationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'QueryOperationTypes',
        alias: 'PgcryptoQueryOperationTypes',
      },
    },
  },
} as const;

export const pgcryptoPackMeta: typeof pgcryptoPackMetaBase & {
  readonly __queryOperationTypes?: QueryOperationTypesForCodecs;
} = pgcryptoPackMetaBase;
