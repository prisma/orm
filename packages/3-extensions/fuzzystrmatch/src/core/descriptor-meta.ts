import type { QueryOperationTypesForCodecs } from '../types/operation-types';
import { moduleBase } from './module-base';

const fuzzystrmatchPackMetaBase = {
  kind: 'extension',
  id: 'fuzzystrmatch',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  types: {
    queryOperationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'QueryOperationTypes',
        alias: 'FuzzystrmatchQueryOperationTypes',
      },
    },
  },
} as const;

export const fuzzystrmatchPackMeta: typeof fuzzystrmatchPackMetaBase & {
  readonly __queryOperationTypes?: QueryOperationTypesForCodecs;
} = fuzzystrmatchPackMetaBase;
