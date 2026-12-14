import type { ContractSourceContext } from '@internal/config/config-types';
import { collectScalarTypeConstructors } from '@internal/framework-components/authoring';
import { ifDefined } from '@internal/utils/defined';
import type { InterpretPslDocumentToSqlContractInput } from './interpreter';

export type SqlContextInput = Pick<
  InterpretPslDocumentToSqlContractInput,
  | 'authoringContributions'
  | 'scalarColumnDescriptors'
  | 'composedExtensions'
  | 'composedExtensionContracts'
  | 'controlMutationDefaults'
  | 'generatorFunctions'
  | 'requiredCapabilities'
  | 'codecLookup'
  | 'dataTypes'
  | 'reportWarning'
>;

/** The interpreter input a source builds from `context`, with the required capabilities the contract's author lists. */
export function sqlContextInput(
  context: ContractSourceContext,
  requiredCapabilities: SqlContextInput['requiredCapabilities'],
): SqlContextInput {
  return {
    authoringContributions: context.authoringContributions,
    scalarColumnDescriptors: collectScalarTypeConstructors(context.authoringContributions.type),
    ...(context.composedExtensions.length > 0
      ? { composedExtensions: [...context.composedExtensions] }
      : {}),
    composedExtensionContracts: context.composedExtensionContracts,
    controlMutationDefaults: context.controlMutationDefaults,
    generatorFunctions: context.generatorFunctions,
    requiredCapabilities,
    codecLookup: context.codecLookup,
    dataTypes: context.dataTypes,
    ...ifDefined('reportWarning', context.reportWarning),
  };
}
