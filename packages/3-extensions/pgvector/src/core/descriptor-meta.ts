import type { CodecTypes, ParameterizedOutputTypesForTypeParams } from '../types/codec-types';
import type { QueryOperationTypesForCodecs } from '../types/operation-types';
import { pgvectorAggregateDescriptors } from './aggregates';
import { pgvectorAuthoringTypes } from './authoring';
import { pgvectorDataTypes } from './data-types';
import { pgvectorIndexTypes } from './index-types';
import { moduleBase } from './module-base';
import { pgvectorCodecRegistry } from './registry';

const pgvectorPackMetaBase = {
  kind: 'extension',
  id: 'pgvector',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  authoring: {
    type: pgvectorAuthoringTypes,
  },
  dataTypes: pgvectorDataTypes,
  indexTypes: pgvectorIndexTypes,
  types: {
    aggregateDescriptors: pgvectorAggregateDescriptors,
    codecTypes: {
      codecDescriptors: Array.from(pgvectorCodecRegistry.values()),
      import: {
        package: `${moduleBase}/codec-types`,
        named: 'CodecTypes',
        alias: 'PgVectorTypes',
      },
      parameterizedOutputTypes: {
        package: `${moduleBase}/codec-types`,
        named: 'ParameterizedOutputTypesForTypeParams',
        alias: 'PgVectorParameterizedOutputTypes',
      },
    },
    operationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'OperationTypes',
        alias: 'PgVectorOperationTypes',
      },
    },
    queryOperationTypes: {
      import: {
        package: `${moduleBase}/operation-types`,
        named: 'QueryOperationTypes',
        alias: 'PgVectorQueryOperationTypes',
      },
    },
  },
} as const;

export const pgvectorPackMeta: typeof pgvectorPackMetaBase & {
  readonly __codecTypes?: CodecTypes;
  readonly __queryOperationTypes?: QueryOperationTypesForCodecs;
  readonly __parameterizedOutputTypes?: ParameterizedOutputTypesForTypeParams;
} = pgvectorPackMetaBase;
