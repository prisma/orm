import { TIMESTAMP_NOW_GENERATOR_ID } from '@internal/framework-components/authoring';
import type { TargetPackRef } from '@internal/framework-components/components';
import { builtinGeneratorIds } from '@internal/ids';
import type { CodecTypes, ParameterizedOutputTypesForTypeParams } from '../exports/codec-types';
import { mongoAuthoringTypes } from './authoring';
import { mongoDataTypeEntries } from './data-type-entries';
import { mongoTextDataTypes } from './data-types';
import { mongoNowGenerators } from './date-time-now-generators';
import { mongoTargetDescriptorMetaRuntime } from './descriptor-meta-runtime';
import { mongoGeneratorFunctions } from './generator-functions';

const mongoTargetDescriptorMetaBase = {
  ...mongoTargetDescriptorMetaRuntime,
  authoring: {
    type: mongoAuthoringTypes,
    dataTypes: mongoDataTypeEntries(),
    textDataTypes: mongoTextDataTypes,
  },
  controlMutationDefaults: {
    defaultFunctionRegistry: new Map(),
    generatorDescriptors: [
      { id: TIMESTAMP_NOW_GENERATOR_ID },
      ...mongoNowGenerators.map(({ id }) => ({ id })),
      ...builtinGeneratorIds.map((id) => ({ id })),
    ],
  },
  generatorFunctions: mongoGeneratorFunctions,
} as const satisfies TargetPackRef<'mongo', 'mongo'>;

export const mongoTargetDescriptorMeta: typeof mongoTargetDescriptorMetaBase & {
  readonly __codecTypes?: CodecTypes;
  readonly __parameterizedOutputTypes?: ParameterizedOutputTypesForTypeParams;
  readonly __dataTypeArguments?: {
    readonly 'mongo/int32': { readonly argument: number; readonly parameter: number };
  };
} = mongoTargetDescriptorMetaBase;
