export type { BuildFailure, BuiltContract } from '../build-contract';
export { buildMongoContractFromDefinition } from '../build-contract';
export type {
  BuildRefusal,
  BuildWarning,
  FieldKey,
  IndexPathObstacle,
  IndexShapeRule,
  RefusalKey,
  RestatedFieldDifference,
} from '../build-refusals';
export type {
  ContractAuthoringHelpers,
  ContractFactory,
  ContractInput,
  ContractScaffold,
  ExtractCodecTypesFromPack,
  MongoContractResult,
} from '../contract-builder';
export {
  buildBoundContract,
  createContractAuthoringHelpers,
  defineContract,
  field,
  index,
  model,
  rel,
  valueObject,
} from '../contract-builder';
export type {
  ContractDefinition,
  DiscriminatorNode,
  EmbedRelationNode,
  FieldNode,
  IndexNode,
  ModelNode,
  ReferenceRelationNode,
  RelationNode,
  ValueObjectNode,
  VariantBaseNode,
} from '../contract-definition';
export type {
  FieldBuilder,
  FieldReference,
  ModelBuilder,
  RelationBuilder,
  ValueObjectBuilder,
} from '../contract-dsl';
export type { MergedIndexes, RemovedIndex } from '../merge-redundant-indexes';
export { mergeRedundantIndexes } from '../merge-redundant-indexes';
export { nameIndexes } from '../name-indexes';
export type {
  OptionalUniquePathRefusal,
  ValuelessPart,
} from '../refuse-optional-unique-paths';
export { refuseOptionalUniquePaths } from '../refuse-optional-unique-paths';
