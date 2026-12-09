// Besides the authoring API, this entry re-exports the types a contract's inferred type names, so an application's declaration output can name them through it: under pnpm the platform packages that declare them are not reachable from the application.
export type {
  CodecDescriptor,
  ColumnDefault,
  ComposedAuthoringHelpers,
  Contract,
  ContractDefinition,
  ContractExecutionSection,
  ContractInput,
  ContractModelBuilder,
  DataType,
  ExecutionMutationDefault,
  ExecutionMutationDefaultValue,
  FieldNode,
  ForeignKeyIndex,
  ForeignKeyNode,
  IndexNode,
  IndexTypeBuilder,
  IndexTypeRegistration,
  JsonValue,
  ModelLike,
  ModelNode,
  NamespaceId,
  NumericOperationEntry,
  PrimaryKeyNode,
  ReferentialAction,
  RelationNode,
  SameCodecIds,
  ScalarFieldBuilder,
  SqlExpression,
  StorageHashBase,
  Temporal,
  UniqueConstraintNode,
} from '@internal/mysql/contract-builder';
export {
  autoincrement,
  enumType,
  field,
  gen,
  member,
  model,
  now,
  rel,
  sql,
} from '@internal/mysql/contract-builder';
export type { RequiredCapabilities } from '@internal/sql-contract/capability-providers';
export type { BigDecimal } from '@internal/type-implementations/big-decimal';
export { mariadb10_11, mariadbDriver } from '../contract/contract-capabilities';
export { defineContract } from '../contract/define-contract';
