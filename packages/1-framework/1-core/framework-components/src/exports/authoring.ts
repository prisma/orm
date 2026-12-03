export type {
  AuthoringTypeChoiceArgument,
  AuthoringTypeChoiceDescriptor,
  AuthoringTypeChoiceOption,
  AuthoringTypeChoicePassedArgument,
  AuthoringTypeChoiceRow,
  ResolvedAuthoringTypeChoice,
} from '../shared/authoring-type-choice';
export {
  assertTypeChoicesValid,
  collectScalarTypeConstructors,
  getAuthoringTypeChoice,
  instantiateAuthoringTypeCall,
  isAuthoringTypeChoiceOption,
  resolveAuthoringTypeChoice,
  typeChoiceArgumentsFromObject,
  typeConstructorLookup,
  unknownTypeChoiceArgumentMessage,
} from '../shared/authoring-type-choice';
export type {
  AuthoringTypeChoiceCall,
  AuthoringTypeChoiceCallArgument,
} from '../shared/authoring-type-choice-call';
export { findAuthoringTypeChoiceCall } from '../shared/authoring-type-choice-call';
export type {
  AuthoringTypeConstructorCall,
  AuthoringTypeConstructorOutput,
} from '../shared/authoring-type-constructor-call';
export {
  authoringTypeConstructorArguments,
  authoringTypeConstructors,
  findAuthoringTypeConstructorCall,
} from '../shared/authoring-type-constructor-call';
export {
  type TypedLiteralOptions,
  writeDataTypeValue,
  writeTypedLiteral,
  writtenTypeArguments,
  writtenTypeConstructorCall,
} from '../shared/data-type-literal';
export type {
  AssembledDataTypeSupport,
  DataTypeComponent,
} from '../shared/data-type-support';
export {
  assembleAuthoringDataTypes,
  assembleDataTypeSupport,
} from '../shared/data-type-support';
export type {
  DiscriminatorDecision,
  DiscriminatorField,
  DiscriminatorFieldRefusal,
  DiscriminatorRefusal,
  DiscriminatorVariantRefusal,
} from '../shared/discriminator-rule';
export {
  applyDiscriminatorRule,
  describeDiscriminatorRefusal,
} from '../shared/discriminator-rule';
export {
  type EnumBlockDiagnostic,
  type EnumBlockMember,
  type EnumBlockSite,
  enumMemberProblemDiagnostic,
  readEnumBlockMembers,
} from '../shared/enum-block-members';
export {
  type DecodedEnum,
  type EncodedEnumMember,
  type EnumMemberProblem,
  encodeEnumMembers,
} from '../shared/enum-members';
export type { DuplicateStoredValue } from '../shared/enum-stored-members';
export type {
  AuthoringArgRef,
  AuthoringArgumentDescriptor,
  AuthoringAttributeSpecContributions,
  AuthoringContributions,
  AuthoringDiagnosticSink,
  AuthoringEntityContext,
  AuthoringEntityTypeDescriptor,
  AuthoringEntityTypeFactoryOutput,
  AuthoringEntityTypeNamespace,
  AuthoringEntityTypeTemplateOutput,
  AuthoringModelAttributeContext,
  AuthoringModelAttributeDescriptor,
  AuthoringModelAttributeDescriptorNamespace,
  AuthoringModelAttributeEntityOutput,
  AuthoringModelAttributeIndexOutput,
  AuthoringModelAttributeLoweringOutput,
  AuthoringPslBlockDescriptor,
  AuthoringPslBlockDescriptorNamespace,
  AuthoringStorageTypeTemplate,
  AuthoringTemplateValue,
  AuthoringTypeAliasDescriptor,
  AuthoringTypeAliasOutput,
  AuthoringTypeConstructorDescriptor,
  AuthoringTypeConstructorEntityRef,
  AuthoringTypeNamespace,
  AuthoringTypeNamespaceMember,
  AuthoringTypeParamsIssue,
  AuthoringWarning,
  AuthoringWarningSink,
  DataTypeAuthoringEntry,
  DataTypeWrittenForm,
  ScalarTypeConstructorOutput,
} from '../shared/framework-authoring';
export {
  assertNoCrossRegistryCollisions,
  assertTypeAliasesValid,
  flushAuthoringWarnings,
  getAuthoringTypeConstructor,
  instantiateAuthoringEntityType,
  instantiateAuthoringTypeAlias,
  instantiateAuthoringTypeConstructor,
  instantiateAuthoringTypeConstructorFromValues,
  isAuthoringEntityTypeDescriptor,
  isAuthoringModelAttributeDescriptor,
  isAuthoringPslBlockDescriptor,
  isAuthoringTypeAliasDescriptor,
  isAuthoringTypeChoiceDescriptor,
  isAuthoringTypeConstructorDescriptor,
  isAuthoringTypeDescriptor,
  resolveEnumCodecId,
  resolveTypeAliasGenerators,
  validateAuthoringHelperArguments,
  validateAuthoringTypeChoiceParams,
  validateAuthoringTypeParams,
} from '../shared/framework-authoring';
export type {
  ParsedPslExtensionBlock,
  PslExtensionBlockParsedAttribute,
} from '../shared/psl-extension-block';
export type { TaggedLiteralCanonicalization } from '../shared/tagged-literal';
export {
  canonicalizeTaggedLiteralBody,
  describeTaggedLiteralFailure,
  printedTaggedLiteralReadsBack,
  printTaggedLiteral,
  resolveTemplateTagEscapes,
  tsTaggedTemplateSource,
} from '../shared/tagged-literal';
export {
  TIMESTAMP_NOW_GENERATOR_ID,
  temporalTypeAliases,
} from '../shared/temporal-type-aliases';
export type {
  CastRefusal,
  DataTypeSupport,
  ReadRefusal,
  RefusalDescription,
  RefusalGuidance,
  WrittenForm,
  WrittenScalar,
  WrittenValue,
} from '../shared/written-value';
export {
  admittedForms,
  admittedTags,
  castTypedValue,
  describeAdmittedForms,
  describeExpected,
  describeRefusal,
  describeRefusedValueType,
  entryForPlain,
  entryForTag,
  exactRewrite,
  knownTags,
  readWrittenValue,
  readWrittenValueAs,
  readWrittenValueIntoCodec,
  tagForm,
} from '../shared/written-value';
