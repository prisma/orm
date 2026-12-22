import type { QueryOperationTypesForCodecs } from '../types/operation-types';
import { moduleBase } from './module-base';

const unaccentPackMetaBase = {
  kind: 'extension',
  id: 'unaccent',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  types: {
    queryOperationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'QueryOperationTypes',
        alias: 'UnaccentQueryOperationTypes',
      },
    },
  },
} as const;

export const unaccentPackMeta: typeof unaccentPackMetaBase & {
  readonly __queryOperationTypes?: QueryOperationTypesForCodecs;
} = unaccentPackMetaBase;
