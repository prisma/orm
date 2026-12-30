import type { CodecTypes } from '../types/codec-types';
import type { QueryOperationTypesForCodecs } from '../types/operation-types';
import { hstoreAuthoringTypes } from './authoring';
import { hstoreDataTypes } from './data-types';
import { moduleBase } from './module-base';
import { hstoreCodecRegistry } from './registry';

const hstorePackMetaBase = {
  kind: 'extension',
  id: 'hstore',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  authoring: {
    type: hstoreAuthoringTypes,
  },
  dataTypes: hstoreDataTypes,
  types: {
    codecTypes: {
      codecDescriptors: Array.from(hstoreCodecRegistry.values()),
      import: {
        package: `${moduleBase}/codec-types`,
        named: 'CodecTypes',
        alias: 'HstoreTypes',
      },
    },
    queryOperationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'QueryOperationTypes',
        alias: 'HstoreQueryOperationTypes',
      },
    },
  },
} as const;

export const hstorePackMeta: typeof hstorePackMetaBase & {
  readonly __codecTypes?: CodecTypes;
  readonly __queryOperationTypes?: QueryOperationTypesForCodecs;
} = hstorePackMetaBase;
