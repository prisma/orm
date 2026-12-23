import type { CodecTypes } from '../types/codec-types';
import type { QueryOperationTypesForCodecs } from '../types/operation-types';
import { cubeAuthoringTypes } from './authoring';
import { cubeDataTypes } from './data-types';
import { moduleBase } from './module-base';
import { cubeCodecRegistry } from './registry';

const cubePackMetaBase = {
  kind: 'extension',
  id: 'cube',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  authoring: {
    type: cubeAuthoringTypes,
  },
  dataTypes: cubeDataTypes,
  types: {
    codecTypes: {
      codecDescriptors: Array.from(cubeCodecRegistry.values()),
      import: {
        package: `${moduleBase}/codec-types`,
        named: 'CodecTypes',
        alias: 'CubeTypes',
      },
    },
    queryOperationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'QueryOperationTypes',
        alias: 'CubeQueryOperationTypes',
      },
    },
  },
} as const;

export const cubePackMeta: typeof cubePackMetaBase & {
  readonly __codecTypes?: CodecTypes;
  readonly __queryOperationTypes?: QueryOperationTypesForCodecs;
} = cubePackMetaBase;
