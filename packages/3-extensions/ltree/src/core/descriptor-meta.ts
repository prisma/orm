import type { CodecTypes } from '../types/codec-types';
import type { QueryOperationTypesForCodecs } from '../types/operation-types';
import { ltreeAuthoringTypes } from './authoring';
import { ltreeDataTypes } from './data-types';
import { moduleBase } from './module-base';
import { ltreeCodecRegistry } from './registry';

const ltreePackMetaBase = {
  kind: 'extension',
  id: 'ltree',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  authoring: {
    type: ltreeAuthoringTypes,
  },
  dataTypes: ltreeDataTypes,
  types: {
    codecTypes: {
      codecDescriptors: Array.from(ltreeCodecRegistry.values()),
      import: {
        package: `${moduleBase}/codec-types`,
        named: 'CodecTypes',
        alias: 'LtreeTypes',
      },
    },
    queryOperationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'QueryOperationTypes',
        alias: 'LtreeQueryOperationTypes',
      },
    },
  },
} as const;

export const ltreePackMeta: typeof ltreePackMetaBase & {
  readonly __codecTypes?: CodecTypes;
  readonly __queryOperationTypes?: QueryOperationTypesForCodecs;
} = ltreePackMetaBase;
