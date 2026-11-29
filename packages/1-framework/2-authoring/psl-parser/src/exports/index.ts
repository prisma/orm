export type {
  ParsedPslExtensionBlock,
  PslAttribute,
  PslAttributeArgument,
  PslAttributeNamedArgument,
  PslAttributePositionalArgument,
  PslAttributeTarget,
  PslCompositeType,
  PslDefaultFunctionValue,
  PslDefaultLiteralValue,
  PslDefaultValue,
  PslDiagnosticCode,
  PslDocumentAst,
  PslExtensionBlock,
  PslExtensionBlockAttribute,
  PslExtensionBlockAttributeArg,
  PslExtensionBlockParsedAttribute,
  PslExtensionBlockPrintEntry,
  PslField,
  PslFieldAttribute,
  PslModel,
  PslModelAttribute,
  PslNamedTypeDeclaration,
  PslNamespace,
  PslPosition,
  PslSpan,
  PslTypeConstructorCall,
  PslTypesBlock,
} from '@internal/framework-components/psl-ast';
export {
  flatPslModels,
  namespacePslExtensionBlocks,
} from '@internal/framework-components/psl-ast';
export { getPositionalArgument, parseQuotedStringLiteral } from '../attribute-helpers';
export type { AssembledAttributeSpecs } from '../attribute-spec/assemble';
export { assembleAttributeSpecs } from '../attribute-spec/assemble';
export { blockAttribute } from '../attribute-spec/block-attribute';
export { bool } from '../attribute-spec/combinators/bool';
export {
  type DataTypeValueOptions,
  dataTypeValue,
} from '../attribute-spec/combinators/data-type-value';
export { leafDiagnostic } from '../attribute-spec/combinators/diagnostic';
export { entityRef } from '../attribute-spec/combinators/entity-ref';
export { enumMemberValue } from '../attribute-spec/combinators/enum-member-value';
export { fieldRef, referencedFieldRef } from '../attribute-spec/combinators/field-ref';
export { funcCall } from '../attribute-spec/combinators/func-call';
export { identifier } from '../attribute-spec/combinators/identifier';
export { int } from '../attribute-spec/combinators/int';
export { json } from '../attribute-spec/combinators/json';
export { jsonValue } from '../attribute-spec/combinators/json-value';
export type { ListOptions } from '../attribute-spec/combinators/list';
export { list } from '../attribute-spec/combinators/list';
export { mapArg, refineArg } from '../attribute-spec/combinators/map-arg';
export { num } from '../attribute-spec/combinators/num';
export { numLiteral } from '../attribute-spec/combinators/num-literal';
export { oneOf } from '../attribute-spec/combinators/one-of';
export { record } from '../attribute-spec/combinators/record';
export { str } from '../attribute-spec/combinators/str';
export { taggedLiteral } from '../attribute-spec/combinators/tagged-literal';
export type {
  ParsedWrittenList,
  ParsedWrittenScalar,
} from '../attribute-spec/combinators/written-scalar';
export { writtenList, writtenScalar } from '../attribute-spec/combinators/written-scalar';
export { fieldAttribute, typeAttribute } from '../attribute-spec/field-attribute';
export {
  generatorAttributeSpec,
  generatorFunctionCall,
  nodeSourceText,
  typeGeneratorAttributeSpec,
} from '../attribute-spec/generator-attribute';
export type { ArgBindingSpec } from '../attribute-spec/interpret';
export { interpretArgs, interpretAttribute } from '../attribute-spec/interpret';
export { modelAttribute } from '../attribute-spec/model-attribute';
export { optional } from '../attribute-spec/optional';
export type {
  AttributeSpecContext,
  AttributeSpecNamespace,
  BlockAttributeSpecFactory,
  FieldAttributeSpecContext,
  FieldAttributeSpecFactory,
  ModelAttributeSpecFactory,
  TypeAttributeSpecContext,
  TypeAttributeSubject,
} from '../attribute-spec/spec-context';
export {
  EMPTY_DATA_TYPES,
  typeAttributeSpecContextOfField,
  typeAttributeSubjectLabel,
} from '../attribute-spec/spec-context';
export { groupedTypeLabel } from '../attribute-spec/type-label';
export type {
  ArgType,
  ArgTypeKind,
  AttributeCtx,
  AttributeLevel,
  AttributeOut,
  AttributeSpec,
  BlockAttributeCtx,
  DataTypeValueArgType,
  EntityRefArgType,
  FieldAttributeCtx,
  FixedIdentifierArgType,
  FixedNumArgType,
  FuncCallSig,
  IdentifierArgType,
  InferAttr,
  InspectableArgType,
  IntArgType,
  JsonValueArgType,
  ModelAttributeCtx,
  NamedOut,
  NullArgType,
  NumLiteral,
  OneOfArgType,
  OptionalArgType,
  OutOf,
  Param,
  ParsedTaggedLiteral,
  ParsedTypedValue,
  PositionalParam,
  PosOut,
  RejectingArgType,
  TaggedLiteralArgType,
  TypedFuncCall,
  UnrestrictedIdentifierArgType,
  UnrestrictedNumArgType,
} from '../attribute-spec/types';
export type {
  AttributeSymbol,
  Binder,
  BinderContext,
  BinderResult,
  BoundSpec,
  ConstantSymbol,
  CreateBinderInput,
  DescribeUnresolvedType,
  DescribeUnsupportedAttribute,
  FunctionSymbol,
  ParameterSymbol,
  PslSymbol,
  Resolution,
  UnresolvedTypeReference,
  UnsupportedAttribute,
} from '../binder';
export {
  contributedTypeOf,
  createBinder,
  PSL_UNRESOLVED_REFERENCE,
  typeReferenceNode,
} from '../binder';
export { mapBlock, structBlock } from '../block-spec/constructors';
export type { PslBlockSpecDescriptor } from '../block-spec/descriptor';
export { blockSpecFactoryOf } from '../block-spec/descriptor';
export type {
  InterpretExtensionBlockAttributesInput,
  InterpretExtensionBlockInput,
  InterpretExtensionBlocksResult,
} from '../block-spec/interpret';
export {
  interpretExtensionBlock,
  interpretExtensionBlockAttributes,
  interpretExtensionBlocks,
} from '../block-spec/interpret';
export { blockSpecContext } from '../block-spec/spec-context';
export type {
  BlockEntryValueSpec,
  BlockSpec,
  BlockSpecContext,
  BlockSpecFactory,
  InferBlock,
  MapBlockSpec,
  StructBlockSpec,
} from '../block-spec/types';
export { printTypeConstructorCall } from '../call-arguments';
export type {
  ContributedMember,
  ContributedNamespaceSymbol,
  ContributedTypeChoiceSymbol,
  ContributedTypeDescriptor,
  ContributedTypeNamespace,
  ContributedTypeScope,
  ContributedTypeSymbol,
  ContributedTypeUse,
} from '../contributed-type-scope';
export {
  chosenTypeConstructor,
  contributedTypeAt,
  contributedTypeCodecId,
  isContributedTypeChoice,
} from '../contributed-type-scope';
export type { DiagnosticSource, PslDiagnostic, PslDiagnosticCollector } from '../diagnostic';
export {
  createPslDiagnosticCollector,
  diagnosticFromSpan,
  diagnosticSource,
  mapPslDiagnostics,
} from '../diagnostic';
export type {
  DeclarationFor,
  EntityDeclaration,
  EntitySelector,
  ResolvedEntityReference,
} from '../entity-reference';
export { entityReference, matchesSelector } from '../entity-reference';
export { findBlockDescriptor } from '../extension-block';
export { NAME_THE_PSL_SOURCE_LOSES } from '../name-the-psl-source-loses';
export type { DataTypeValueRefusal } from '../read-expression-as';
export { readExpressionAs } from '../read-expression-as';
export {
  keywordPslSpan,
  nodePslSpan,
  readResolvedAttribute,
  readResolvedAttributes,
  readResolvedConstructorCall,
} from '../resolve';
export { isPrisma8Schema, renameLegacyDirective } from '../schema-directive';
export type { Scope, ScopeResolution } from '../scope';
export { isNamespaceLike, memberEntries } from '../scope';
export type {
  BlockSymbol,
  BuildSymbolTableOptions,
  CompositeTypeSymbol,
  FieldSymbol,
  MixinSymbol,
  ModelSymbol,
  NamedTypeSymbol,
  NamespaceSymbol,
  ResolvedAttribute,
  ResolvedAttributeArg,
  ResolvedNamedTypeBinding,
  ResolvedTypeConstructorCall,
  SymbolTable,
  SymbolTableResult,
} from '../symbol-table';
export { buildSymbolTable } from '../symbol-table';
export { isPslIdentifier } from '../tokenizer';
export type { ContributedTypeAlias, TypeAlias, TypeAliasBase } from '../type-aliases';
export {
  blockOfAliasBase,
  contributedTypeAliasOf,
  refuseRepeatedTypeAliasAttributes,
  resolveTypeAliases,
  TYPE_ALIAS_ATTRIBUTE_NAMES,
  typeAliasAttributeNames,
  typeAliasOfField,
  typeAliasSpecContext,
} from '../type-aliases';
export type { WrittenScalarResult } from '../written-scalar';
export { readWrittenScalar } from '../written-scalar';
