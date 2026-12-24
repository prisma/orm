import type {
  ContractSourceDiagnostic,
  ContractSourceDiagnostics,
} from '@internal/config/config-types';
import {
  type Contract,
  type ContractField,
  type ContractReferenceRelation,
  crossRef,
  type ExecutionMutationDefaultPhases,
  type ExecutionMutationDefaultValue,
  type ValueSetRef,
} from '@internal/contract/types';
import { type EnumTypeHandle, resolveToOneRelationNullable } from '@internal/contract-authoring';
import {
  type AuthoringEntityContext,
  type DataTypeSupport,
  type EnumBlockSite,
  instantiateAuthoringEntityType,
  isAuthoringEntityTypeDescriptor,
  type ParsedPslExtensionBlock,
  type WrittenValue,
} from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import type {
  GeneratorFunctionCall,
  GeneratorFunctionRegistry,
} from '@internal/framework-components/components';
import type { AssembledAuthoringContributions } from '@internal/framework-components/control';
import { CUID_VERSION } from '@internal/ids';
import {
  type MongoBackRelationCandidate,
  type MongoForeignKeyRelation,
  pairMongoBackRelations,
} from '@internal/mongo-contract-psl';
import {
  buildMongoContractFromDefinition,
  type FieldNode,
  type IndexNode,
  type ModelNode,
  type RelationNode,
  type ValueObjectNode,
} from '@internal/mongo-contract-ts/contract-builder';
import {
  type BlockSymbol,
  buildSymbolTable,
  type CompositeTypeSymbol,
  type FieldSymbol,
  keywordPslSpan,
  type ModelSymbol,
  mapPslDiagnostics,
  nodePslSpan,
  type PslSpan,
  type ResolvedAttribute,
  readResolvedAttribute,
} from '@internal/psl-parser';
import { fkRelationPairKey, type InvalidFkPairing } from '@internal/psl-parser/interpret';
import type {
  DocumentAst,
  ExpressionAst,
  KeyValuePairAst,
  MixinInclusionAst,
  PslSources,
  SourceFile,
} from '@internal/psl-parser/syntax';
import {
  dottedPathsIn,
  FunctionCallAst,
  IdentifierAst,
  NumberLiteralExprAst,
  printSyntax,
  StringLiteralExprAst,
} from '@internal/psl-parser/syntax';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import { basename } from 'pathe';
import { prisma6Diagnostic } from './diagnostics';
import {
  type IndexAttribute,
  type IndexDirection,
  listElements,
  parseFieldUnique,
  parseIndexAttribute,
  prisma6IndexName,
  prisma6IndexNameProblem,
} from './indexes';
import {
  fieldSiteKey,
  type IndexSite,
  type Prisma6Sites,
  refusalDiagnostic,
} from './refusal-diagnostics';
import type { Prisma6TargetBinding } from './target-binding';

export interface Prisma6Document {
  readonly document: DocumentAst;
  readonly sources: PslSources;
  readonly sourceFile: SourceFile;
  readonly sourceId: string;
}

export interface InterpretPrisma6DocumentsInput {
  readonly documents: readonly Prisma6Document[];
  readonly seedDiagnostics: readonly ContractSourceDiagnostic[];
  readonly binding: Prisma6TargetBinding;
  readonly generatorFunctions: GeneratorFunctionRegistry;
  readonly authoringContributions: AssembledAuthoringContributions;
  readonly codecLookup: CodecLookupWithDescriptors;
  readonly dataTypes: DataTypeSupport;
  readonly defaultNamespaceId: string;
}

const SUMMARY = 'Prisma 6 MongoDB schema interpretation failed';

interface Located<T> {
  readonly symbol: T;
  readonly sourceId: string;
  readonly sources: PslSources;
}

type Diagnostics = ContractSourceDiagnostic[];

interface ModelBuild {
  readonly located: Located<ModelSymbol>;
  readonly collection: string;
  /** Prisma 6 field name to stored name, for every field that is not a relation field. */
  readonly storedNames: Map<string, string>;
  readonly ignoredFields: Set<string>;
  readonly rejectedFields: Set<string>;
  readonly fields: Map<string, ContractField>;
  readonly relations: Map<string, ContractReferenceRelation>;
  /** The generators a `@default` that generates a value and `@updatedAt` resolve to, by field name. */
  readonly generatedValues: Map<string, ExecutionMutationDefaultPhases>;
  readonly uniqueFields: IndexAttribute[];
  readonly modelIndexes: IndexAttribute[];
  readonly relationFields: {
    readonly field: FieldSymbol;
    readonly relation: ResolvedAttribute | undefined;
  }[];
  /** The relation fields marked `@ignore`. The contract has none of them, but one may hold the key of a relation field on the other model. */
  readonly ignoredRelations: FieldSymbol[];
  hasId: boolean;
  /** The one field a model's `@@id` names, which Prisma 6 reads as `@id` on that field. */
  blockId: { readonly fieldName: string; readonly span: PslSpan } | undefined;
}

function stringArgument(attribute: ResolvedAttribute): string | undefined {
  const argument =
    attribute.args.find((arg) => arg.kind === 'positional') ??
    attribute.args.find((arg) => arg.name === 'name');
  const expression = argument?.expression;
  return expression === undefined
    ? undefined
    : StringLiteralExprAst.cast(expression.syntax)?.value();
}

function requireString(
  attribute: ResolvedAttribute,
  owner: string,
  sourceId: string,
  diagnostics: Diagnostics,
): string | undefined {
  const value = stringArgument(attribute);
  if (value === undefined) {
    diagnostics.push({
      code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
      message: `${owner}: attribute "@${attribute.name}" expects one string argument.`,
      sourceId,
      span: attribute.span,
    });
  }
  return value;
}

function attributeText(attribute: ResolvedAttribute): string {
  const args = attribute.args.map((arg) =>
    arg.kind === 'named' ? `${arg.name}: ${arg.value}` : arg.value,
  );
  return args.length === 0 ? `@${attribute.name}` : `@${attribute.name}(${args.join(', ')})`;
}

function defaultExpression(attribute: ResolvedAttribute): ExpressionAst | undefined {
  return attribute.args.find((arg) => arg.kind === 'positional' || arg.name === 'value')
    ?.expression;
}

/** The function a `@default` calls, or `undefined` for a literal. */
function defaultFunction(attribute: ResolvedAttribute): string | undefined {
  const expression = defaultExpression(attribute);
  return expression === undefined
    ? undefined
    : FunctionCallAst.cast(expression.syntax)?.path().join('.');
}

/** Whether a `@default` is `auto()`, the ObjectId MongoDB generates. */
function isAutoDefault(attribute: ResolvedAttribute): boolean {
  const expression = defaultExpression(attribute);
  const call = expression === undefined ? undefined : FunctionCallAst.cast(expression.syntax);
  return call?.path().join('.') === 'auto' && [...call.args()].length === 0;
}

/** The functions the Prisma 6 client generates a value with on MongoDB, each with the name of the integer argument it may take. */
const PRISMA6_GENERATORS: ReadonlyMap<string, string | undefined> = new Map([
  ['now', undefined],
  ['uuid', 'version'],
  ['cuid', 'version'],
  ['ulid', undefined],
  ['nanoid', 'size'],
]);

/**
 * The generator function a `@default` calls, or `undefined` for another value or an argument of another form. Prisma 6 writes a version 1 CUID for `cuid()` and `cuid(1)`. Prisma 8 has only version 2, so both are read as `cuid(2)`, as the Prisma 7 reader reads `cuid()`.
 */
function generatorCallOf(attribute: ResolvedAttribute): GeneratorFunctionCall | undefined {
  const expression = defaultExpression(attribute);
  const call = expression === undefined ? undefined : FunctionCallAst.cast(expression.syntax);
  const name = call?.path().join('.');
  if (call === undefined || name === undefined || !PRISMA6_GENERATORS.has(name)) return undefined;
  const parameter = PRISMA6_GENERATORS.get(name);
  const [argument, ...others] = [...call.args()];
  if (argument === undefined) {
    return { name, args: name === 'cuid' ? { version: CUID_VERSION } : {} };
  }
  const value = argument.value();
  const written =
    value === undefined ? undefined : NumberLiteralExprAst.cast(value.syntax)?.value();
  if (
    parameter === undefined ||
    others.length > 0 ||
    argument.name() !== undefined ||
    written === undefined
  ) {
    return undefined;
  }
  return {
    name,
    args: { [parameter]: name === 'cuid' && written === 1 ? CUID_VERSION : written },
  };
}

function unknownAttribute(
  owner: string,
  attribute: ResolvedAttribute,
  prefix: '@' | '@@',
  sourceId: string,
): ContractSourceDiagnostic {
  return prisma6Diagnostic(
    'PSL.PRISMA6_MONGO_UNKNOWN_ATTRIBUTE',
    `${owner}: attribute "${prefix}${attribute.name}" is not supported here, and Prisma 6 refuses it here on MongoDB too. Remove it.`,
    sourceId,
    attribute.span,
  );
}

interface InclusionHolderAst {
  inclusions(): Iterable<MixinInclusionAst>;
}

export function interpretPrisma6Documents(
  input: InterpretPrisma6DocumentsInput,
): Result<Contract, ContractSourceDiagnostics> {
  const { binding } = input;
  const diagnostics: Diagnostics = [...input.seedDiagnostics];
  const datasources: Located<BlockSymbol>[] = [];
  const enumBlocks: Located<BlockSymbol>[] = [];
  const compositeTypes: Located<CompositeTypeSymbol>[] = [];
  const models: Located<ModelSymbol>[] = [];
  const ignoredModels = new Set<string>();
  const declaredNames = new Map<string, string>();
  const claimName = (kind: string, name: string, sourceId: string, span: PslSpan): boolean => {
    const previous = declaredNames.get(name);
    if (previous === undefined) {
      declaredNames.set(name, sourceId);
      return true;
    }
    diagnostics.push({
      code: 'PSL_DUPLICATE_DECLARATION',
      message: `Duplicate declaration of ${kind} "${name}"; first declared in ${basename(previous)}.`,
      sourceId,
      span,
    });
    return false;
  };

  for (const { document, sources, sourceFile, sourceId } of input.documents) {
    const { symbolTable, diagnostics: tableDiagnostics } = buildSymbolTable({
      documents: [document],
      sources,
      defaultNamespaceId: input.defaultNamespaceId,
    });
    for (const diagnostic of tableDiagnostics) {
      diagnostics.push({
        code: diagnostic.code,
        message: diagnostic.message,
        sourceId,
        span: sourceFile.rangeToPslSpan(diagnostic.range),
      });
    }
    const unsupported = (keyword: string, span: PslSpan): void => {
      diagnostics.push({
        code: 'PSL_UNSUPPORTED_TOP_LEVEL_BLOCK',
        message: `Unsupported top-level block "${keyword}". Prisma 6 refuses it too. Remove it.`,
        sourceId,
        span,
      });
    };
    const unsupportedInclusions = (
      code: string,
      holders: Readonly<Record<string, { readonly node: InclusionHolderAst }>>,
    ): void => {
      for (const holder of Object.values(holders)) {
        for (const inclusion of holder.node.inclusions()) {
          diagnostics.push({
            code,
            message: `Unsupported mixin inclusion "${printSyntax(inclusion.syntax).trim()}"`,
            sourceId,
            span: nodePslSpan(inclusion.syntax, sources),
          });
        }
      }
    };
    for (const block of Object.values(symbolTable.defaultNamespace.blocks)) {
      switch (block.keyword) {
        case 'datasource':
          datasources.push({ symbol: block, sourceId, sources });
          reportDottedBlockValues(block, sourceId, sources, diagnostics);
          break;
        case 'generator':
          reportDottedBlockValues(block, sourceId, sources, diagnostics);
          break;
        case 'enum':
          if (claimName('enum', block.name, sourceId, block.span)) {
            enumBlocks.push({ symbol: block, sourceId, sources });
          }
          break;
        case 'view':
          diagnostics.push(
            prisma6Diagnostic(
              'PSL.PRISMA6_MONGO_VIEW_UNSUPPORTED',
              `View "${block.name}" is not supported; Prisma 8 has no views on MongoDB. Remove the view from the schema this contract source reads. The Prisma 6 client then loses the view's model too.`,
              sourceId,
              keywordPslSpan(block.node.syntax, block.keyword, sources),
            ),
          );
          break;
        default:
          unsupported(block.keyword, keywordPslSpan(block.node.syntax, block.keyword, sources));
      }
    }
    for (const namespace of Object.values(symbolTable.namespaces)) {
      for (const { span } of namespace.declarations) unsupported('namespace', span);
    }
    for (const namedType of Object.values(symbolTable.namedTypes)) {
      unsupported('types', namedType.span);
    }
    for (const mixin of Object.values(symbolTable.defaultNamespace.mixins)) {
      unsupported(`${mixin.keyword} mixin`, mixin.span);
    }
    if (symbolTable.capabilities !== undefined) {
      diagnostics.push({
        code: 'PSL_UNSUPPORTED_TOP_LEVEL_BLOCK',
        message:
          'A Prisma 6 schema has no capabilities block, and a MongoDB contract lists no capabilities. Remove the block.',
        sourceId,
        span: symbolTable.capabilities.span,
      });
    }
    unsupportedInclusions('PSL_INVALID_MODEL_MEMBER', symbolTable.defaultNamespace.models);
    unsupportedInclusions('PSL_INVALID_MODEL_MEMBER', symbolTable.defaultNamespace.compositeTypes);
    unsupportedInclusions(
      'PSL_INVALID_EXTENSION_BLOCK_MEMBER',
      symbolTable.defaultNamespace.blocks,
    );
    for (const symbol of Object.values(symbolTable.defaultNamespace.compositeTypes)) {
      if (claimName('type', symbol.name, sourceId, symbol.span)) {
        compositeTypes.push({ symbol, sourceId, sources });
      }
    }
    for (const symbol of Object.values(symbolTable.defaultNamespace.models)) {
      if (!claimName('model', symbol.name, sourceId, symbol.span)) continue;
      if (symbol.attributes.some((attribute) => attribute.name === 'ignore')) {
        ignoredModels.add(symbol.name);
      } else {
        models.push({ symbol, sourceId, sources });
      }
    }
  }

  const providerMismatch = checkDatasource(
    datasources,
    input.documents[0]?.sourceId ?? 'schema.prisma',
    binding,
  );
  if (providerMismatch !== undefined) {
    return notOk({
      summary: SUMMARY,
      diagnostics: inSourceOrder([...input.seedDiagnostics, providerMismatch], input.documents),
    });
  }

  const enums = new Map<string, EnumTypeHandle>();
  const enumSites = new Map<string, EnumBlockSite>();
  for (const located of enumBlocks) {
    const read = buildEnum(located, input, diagnostics);
    if (read === undefined) continue;
    enums.set(located.symbol.name, read.handle);
    enumSites.set(located.symbol.name, read.site);
  }

  const modelNames = new Set([...models.map((m) => m.symbol.name), ...ignoredModels]);
  const compositeTypeNames = new Set(compositeTypes.map((c) => c.symbol.name));
  const enumNames = new Set(enumBlocks.map((located) => located.symbol.name));
  const typeContext: TypeContext = {
    binding,
    generatorFunctions: input.generatorFunctions,
    enums,
    enumNames,
    compositeTypeNames,
    diagnostics,
    namespaceId: input.defaultNamespaceId,
  };

  const valueObjects: ValueObjectNode[] = compositeTypes.map((located) => ({
    name: located.symbol.name,
    fields: [...readCompositeFields(located, typeContext)].map(([fieldName, field]) =>
      fieldNodeOf(fieldName, field),
    ),
  }));

  const builds = new Map<string, ModelBuild>();
  for (const located of models) {
    builds.set(located.symbol.name, readModel(located, modelNames, ignoredModels, typeContext));
  }

  const foreignKeys: MongoForeignKeyRelation[] = [];
  const invalidFkPairings: InvalidFkPairing[] = [];
  const backRelations: MongoBackRelationCandidate[] = [];
  for (const build of builds.values()) {
    readRelationFields(
      build,
      builds,
      { foreignKeys, invalidFkPairings, backRelations },
      diagnostics,
      input.defaultNamespaceId,
    );
  }
  const paired = pairMongoBackRelations({
    foreignKeys,
    candidates: backRelations,
    invalidFkPairings,
    namespaceId: input.defaultNamespaceId,
  });
  diagnostics.push(...mapPslDiagnostics(paired.diagnostics, mergedSources(input.documents)));
  for (const { modelName, fieldName, relation } of paired.relations) {
    const build = builds.get(modelName);
    build?.relations.set(fieldName, relation);
  }

  const modelNodes: ModelNode[] = [];
  const sites: Prisma6Sites = { fields: new Map(), indexes: new Map(), enums: enumSites };
  for (const { symbol, sourceId } of compositeTypes) {
    for (const field of Object.values(symbol.fields)) {
      sites.fields.set(fieldSiteKey(symbol.name, field.name), {
        sourceId,
        span: field.span,
        storedName: field.name,
      });
    }
  }
  for (const [modelName, build] of builds) {
    const { sourceId } = build.located;
    const indexes = buildIndexes(build, diagnostics);
    sites.indexes.set(modelName, indexes);
    for (const fieldName of [...build.fields.keys(), ...build.relations.keys()]) {
      const symbol = build.located.symbol.fields[fieldName];
      if (symbol === undefined) continue;
      sites.fields.set(fieldSiteKey(modelName, fieldName), {
        sourceId,
        span: symbol.span,
        storedName: build.storedNames.get(fieldName) ?? fieldName,
      });
    }
    modelNodes.push({
      modelName,
      collection: build.collection,
      fields: [...build.fields].map(([fieldName, field]) => ({
        ...fieldNodeOf(fieldName, field),
        ...storedNameOf(fieldName, build.storedNames),
        ...ifDefined('generatedValues', build.generatedValues.get(fieldName)),
      })),
      relations: [...build.relations].map(([fieldName, relation]) =>
        relationNodeOf(fieldName, relation),
      ),
      indexes: indexes.map(({ index }) => index),
    });
    if (!build.hasId) {
      diagnostics.push({
        code: 'PSL_MISSING_ID_FIELD',
        message: `Model "${modelName}" has no field with @id attribute. Every model must have exactly one @id field, and Prisma 6 refuses this on MongoDB too. Mark the field stored as "_id" with @id.`,
        sourceId,
        span: build.located.symbol.span,
      });
    }
  }

  const built = buildMongoContractFromDefinition(
    {
      target: binding.target,
      models: modelNodes,
      valueObjects,
      enums: Object.fromEntries(enums),
      writesCollectionValidators: false,
      warnings: undefined,
    },
    input.codecLookup,
    input.dataTypes,
  );
  if (!built.ok) {
    const fallbackSourceId = input.documents[0]?.sourceId ?? 'schema.prisma';
    for (const refusal of built.failure.refusals) {
      diagnostics.push(refusalDiagnostic(refusal, sites, fallbackSourceId));
    }
  }
  if (!built.ok || diagnostics.length > 0) {
    return notOk({ summary: SUMMARY, diagnostics: inSourceOrder(diagnostics, input.documents) });
  }
  return ok(built.value.contract);
}

function fieldNodeOf(fieldName: string, field: ContractField): FieldNode {
  return {
    fieldName,
    type: field.type,
    nullable: field.nullable,
    many: field.many ?? false,
    ...ifDefined(
      'enumName',
      field.valueSet?.entityKind === 'enum' ? field.valueSet.entityName : undefined,
    ),
  };
}

function storedNameOf(
  fieldName: string,
  storedNames: ReadonlyMap<string, string>,
): { readonly storedName?: string } {
  const storedName = storedNames.get(fieldName);
  return storedName === undefined || storedName === fieldName ? {} : { storedName };
}

function relationNodeOf(fieldName: string, relation: ContractReferenceRelation): RelationNode {
  if (relation.cardinality === 'N:M') {
    throw new InvariantError(
      'A Prisma 6 MongoDB relation is one-to-one, one-to-many or many-to-one.',
    );
  }
  return {
    relationName: fieldName,
    toModel: relation.to.model,
    cardinality: relation.cardinality,
    on: relation.on,
    nullable: 'nullable' in relation ? relation.nullable : undefined,
  };
}

/**
 * Diagnostics by file, in the order the schema files were read, then by position; one with no position comes first in its file.
 */
function inSourceOrder(
  diagnostics: readonly ContractSourceDiagnostic[],
  documents: readonly Prisma6Document[],
): ContractSourceDiagnostic[] {
  const fileOrder = new Map(documents.map((document, index) => [document.sourceId, index]));
  const fileRank = (diagnostic: ContractSourceDiagnostic) =>
    fileOrder.get(diagnostic.sourceId) ?? documents.length;
  const offset = (diagnostic: ContractSourceDiagnostic) => diagnostic.span?.start.offset ?? -1;
  return [...diagnostics].sort((a, b) => fileRank(a) - fileRank(b) || offset(a) - offset(b));
}

/** Prisma 6 accepts no dotted path in a datasource or generator block, though the parser reads one as a value. */
function reportDottedBlockValues(
  block: BlockSymbol,
  sourceId: string,
  sources: PslSources,
  diagnostics: Diagnostics,
): void {
  for (const entry of block.entries) {
    const value = entry.value();
    if (value === undefined) continue;
    for (const path of dottedPathsIn(value)) {
      diagnostics.push({
        code: 'PSL_INVALID_EXTENSION_BLOCK_MEMBER',
        message: `${block.keyword} "${block.name}": the value of "${entry.key()?.name() ?? ''}" holds the dotted path ${path.path().join('.')}, which Prisma 6 does not accept in a ${block.keyword} block.`,
        sourceId,
        span: nodePslSpan(path.syntax, sources),
      });
    }
  }
}

/** The provider-mismatch diagnostic, or `undefined` when the schema names a provider the target reads. */
function checkDatasource(
  datasources: readonly Located<BlockSymbol>[],
  fallbackSourceId: string,
  binding: Prisma6TargetBinding,
): ContractSourceDiagnostic | undefined {
  const [datasource] = datasources;
  const [namedProvider] = binding.providers;
  if (datasource === undefined) {
    return prisma6Diagnostic(
      'PSL.PRISMA6_MONGO_PROVIDER_MISMATCH',
      `No datasource block found; add \`datasource db { provider = "${namedProvider}" }\`.`,
      fallbackSourceId,
      undefined,
    );
  }
  const block = datasource.symbol;
  let parameter: KeyValuePairAst | undefined;
  for (const entry of block.entries) {
    if (entry.key()?.name() === 'provider') {
      parameter = entry;
      break;
    }
  }
  const expression = parameter?.value();
  const provider = expression instanceof StringLiteralExprAst ? expression.value() : undefined;
  if (provider !== undefined && binding.providers.includes(provider)) return undefined;
  return prisma6Diagnostic(
    'PSL.PRISMA6_MONGO_PROVIDER_MISMATCH',
    provider === undefined
      ? `The datasource block declares no string \`provider\`; this contract source reads Prisma 6 schemas for provider "${namedProvider}".`
      : `The datasource provider is "${provider}"; this contract source reads Prisma 6 schemas for provider "${namedProvider}".`,
    datasource.sourceId,
    parameter === undefined ? block.span : nodePslSpan(parameter.syntax, datasource.sources),
  );
}

interface ReadEnum {
  readonly handle: EnumTypeHandle;
  /** Where the enum and its members are written, for a refusal of a member. */
  readonly site: EnumBlockSite;
}

function buildEnum(
  located: Located<BlockSymbol>,
  input: InterpretPrisma6DocumentsInput,
  diagnostics: Diagnostics,
): ReadEnum | undefined {
  const { symbol: block, sourceId, sources } = located;
  for (const attribute of block.attributes) {
    if (attribute.name === 'map') continue;
    if (attribute.name === 'schema') {
      diagnostics.push(schemaUnsupported(`Enum "${block.name}"`, attribute, sourceId));
      continue;
    }
    diagnostics.push(unknownAttribute(`Enum "${block.name}"`, attribute, '@@', sourceId));
  }
  const values: Record<string, string> = Object.create(null);
  const writtenValues: Record<string, WrittenValue> = Object.create(null);
  const parameterSpans: Record<string, PslSpan> = Object.create(null);
  for (const entry of block.entries) {
    const name = entry.key()?.name();
    if (name === undefined) continue;
    let value = name;
    for (const attributeNode of entry.attributes()) {
      const attribute = readResolvedAttribute(attributeNode, sources);
      if (attribute.name === 'map') {
        value =
          requireString(attribute, `Enum member "${block.name}.${name}"`, sourceId, diagnostics) ??
          value;
      } else {
        diagnostics.push(
          unknownAttribute(`Enum member "${block.name}.${name}"`, attribute, '@', sourceId),
        );
      }
    }
    values[name] = value;
    writtenValues[name] = { kind: 'string', text: value };
    parameterSpans[name] = nodePslSpan(entry.syntax, sources);
  }
  const descriptor = input.authoringContributions.entityTypes['enum'];
  if (descriptor === undefined || !isAuthoringEntityTypeDescriptor(descriptor)) {
    diagnostics.push({
      code: 'PSL_ENUM_MISSING_FACTORY',
      message: `enum "${block.name}" requires an "enum" entityType factory in the active authoring contributions`,
      sourceId,
      span: block.span,
    });
    return undefined;
  }
  const context: AuthoringEntityContext = {
    family: input.binding.target.familyId,
    target: input.binding.target.targetId,
    codecLookup: input.codecLookup,
    dataTypes: input.dataTypes,
    sourceId,
    enumInferenceCodecs: {
      text: input.binding.scalarCodecIds.String,
      int: input.binding.scalarCodecIds.Int,
    },
    diagnostics: {
      push: (diagnostic) => {
        diagnostics.push(
          blindCast<ContractSourceDiagnostic, 'entity factory diagnostics are span-compatible'>(
            diagnostic,
          ),
        );
      },
    },
  };
  const handle = instantiateAuthoringEntityType<EnumTypeHandle | undefined>(
    'enum',
    descriptor,
    [
      {
        kind: 'enum',
        keyword: 'enum',
        name: block.name,
        values,
        writtenValues,
        parameterSpans,
        attributes: {},
        span: block.span,
      } satisfies ParsedPslExtensionBlock<Record<string, string>>,
    ],
    context,
  );
  if (handle === undefined || handle === null) return undefined;
  return {
    handle,
    site: {
      enumName: block.name,
      codecId: handle.codecId,
      sourceId,
      span: block.span,
      memberSpans: parameterSpans,
    },
  };
}

function schemaUnsupported(
  owner: string,
  attribute: ResolvedAttribute,
  sourceId: string,
): ContractSourceDiagnostic {
  return prisma6Diagnostic(
    'PSL.PRISMA6_MONGO_SCHEMA_UNSUPPORTED',
    `${owner}: "@@schema" is not supported; a MongoDB contract has one database, bound by the connection string. Prisma 6 refuses it on MongoDB too. Remove @@schema.`,
    sourceId,
    attribute.span,
  );
}

interface TypeContext {
  readonly binding: Prisma6TargetBinding;
  readonly generatorFunctions: GeneratorFunctionRegistry;
  readonly enums: ReadonlyMap<string, EnumTypeHandle>;
  /** Every declared enum, including one that was refused and so is not in `enums`. */
  readonly enumNames: ReadonlySet<string>;
  readonly compositeTypeNames: ReadonlySet<string>;
  readonly diagnostics: Diagnostics;
  readonly namespaceId: string;
}

interface FieldOwner {
  readonly kind: 'model' | 'type';
  readonly name: string;
}

/** The native types Prisma 6 accepts on each MongoDB scalar, checked with Prisma 6.19. */
const PRISMA6_NATIVE_TYPES: Readonly<Record<string, readonly string[]>> = {
  String: ['db.String', 'db.ObjectId'],
  Boolean: ['db.Bool'],
  Int: ['db.Int', 'db.Long'],
  BigInt: ['db.Long'],
  Float: ['db.Double'],
  DateTime: ['db.Date', 'db.Timestamp'],
  Bytes: ['db.BinData', 'db.ObjectId'],
  Json: ['db.Json'],
};

/** The BSON type Prisma 6 stores for each native type. */
const PRISMA6_NATIVE_TYPE_BSON: Readonly<Record<string, string>> = {
  'db.String': 'string',
  'db.ObjectId': 'objectId',
  'db.Bool': 'bool',
  'db.Int': 'int',
  'db.Long': 'long',
  'db.Double': 'double',
  'db.Date': 'date',
  'db.Timestamp': 'timestamp',
  'db.BinData': 'binData',
  'db.Json': 'object',
};

/** The BSON type Prisma 6 stores for each MongoDB scalar that has no native type. `Int` is a long. */
const PRISMA6_SCALAR_BSON: Readonly<Record<string, string>> = {
  String: 'string',
  Boolean: 'bool',
  Int: 'long',
  BigInt: 'long',
  Float: 'double',
  DateTime: 'date',
  Bytes: 'binData',
  Json: 'object',
};

function withArticle(typeName: string): string {
  return `${/^[AEIOU]/.test(typeName) ? 'an' : 'a'} ${typeName}`;
}

function acceptedByPrisma6(nativeType: string, typeName: string): boolean {
  const accepted = Object.hasOwn(PRISMA6_NATIVE_TYPES, typeName)
    ? PRISMA6_NATIVE_TYPES[typeName]
    : undefined;
  return accepted?.includes(nativeType) === true;
}

/** Why the reader refuses a native type, and what removing it does to the Prisma 6 app. */
function nativeTypeRefusal(
  label: string,
  nativeType: string,
  typeName: string,
  isId: boolean,
): string {
  const refused = `${label}: native type "@${nativeType}" is not supported`;
  if (!acceptedByPrisma6(nativeType, typeName)) {
    return `${refused}, and Prisma 6 does not accept it on ${withArticle(typeName)} field either. Remove it.`;
  }
  const declared = PRISMA6_NATIVE_TYPE_BSON[nativeType];
  const plain = PRISMA6_SCALAR_BSON[typeName];
  const rewrite = isId
    ? `But without the attribute it no longer finds such a document by its id, a list relation from it is empty, and a required relation to it fails. So stop the app for this change. Replace each document, because MongoDB never changes an "_id": in one transaction, delete the document, insert a copy with the ${plain} as its "_id", and update every field that refers to it. Deploy the change to every instance before you start the app again.`
    : `Deploy this to every instance of the app, then rewrite the stored values as ${plain}s, and only then let Prisma 8 read them.`;
  return `${refused}: Prisma 6 stores it as a BSON ${declared}, and Prisma 8 has no type that reads a BSON ${declared} as a ${typeName}. Remove it; this also changes the Prisma 6 app: its client then stores new ${typeName} values as BSON ${plain} instead of ${declared}. Documents already stored keep their ${declared} values, which the Prisma 6 client still reads. ${rewrite}`;
}

function nativeTypeCodecId(
  binding: Prisma6TargetBinding,
  typeName: string,
  nativeType: string,
): string | undefined {
  const forType = Object.hasOwn(binding.nativeTypeCodecIds, typeName)
    ? binding.nativeTypeCodecIds[typeName]
    : undefined;
  return forType !== undefined && Object.hasOwn(forType, nativeType)
    ? forType[nativeType]
    : undefined;
}

/** The field's contract type, or `undefined` after reporting why it has none. */
function resolveFieldType(
  field: FieldSymbol,
  owner: FieldOwner,
  nativeType: ResolvedAttribute | undefined,
  isId: boolean,
  sourceId: string,
  ctx: TypeContext,
): ContractField | undefined {
  const { binding, diagnostics } = ctx;
  const label = `Field "${owner.name}.${field.name}"`;
  const nativeTypeUnsupported = (attribute: ResolvedAttribute): undefined => {
    diagnostics.push(
      prisma6Diagnostic(
        'PSL.PRISMA6_MONGO_NATIVE_TYPE_UNSUPPORTED',
        nativeTypeRefusal(label, attribute.name, field.typeName, isId),
        sourceId,
        attribute.span,
      ),
    );
    return undefined;
  };
  const many = { many: field.list ? { elementNullable: false } : (false as const) };
  if (field.typeConstructor !== undefined) {
    const typeName = field.typeConstructor.path.join('.');
    if (typeName !== 'Unsupported') {
      diagnostics.push(
        prisma6Diagnostic(
          'PSL.PRISMA6_MONGO_UNSUPPORTED_TYPE',
          `${label} has type "${typeName}(...)", which Prisma 6 does not have: the only type it writes with an argument is Unsupported("..."). Correct the type.`,
          sourceId,
          field.typeConstructor.span,
        ),
      );
      return undefined;
    }
    if (nativeType !== undefined) return nativeTypeUnsupported(nativeType);
    return {
      type: { kind: 'scalar', codecId: binding.unsupportedTypeCodecId },
      nullable: field.optional,
      ...many,
    };
  }
  if (ctx.compositeTypeNames.has(field.typeName)) {
    if (nativeType !== undefined) return nativeTypeUnsupported(nativeType);
    return {
      type: {
        kind: 'valueObject',
        plane: 'storage',
        namespaceId: ctx.namespaceId,
        entityKind: 'valueObject',
        entityName: field.typeName,
      },
      nullable: field.optional,
      ...many,
    };
  }
  const enumBuild = ctx.enums.get(field.typeName);
  if (enumBuild !== undefined) {
    if (nativeType !== undefined) return nativeTypeUnsupported(nativeType);
    const valueSet: ValueSetRef = {
      plane: 'domain',
      entityKind: 'enum',
      namespaceId: ctx.namespaceId,
      entityName: field.typeName,
    };
    return {
      type: { kind: 'scalar', codecId: enumBuild.codecId },
      nullable: field.optional,
      valueSet,
      ...many,
    };
  }
  if (ctx.enumNames.has(field.typeName)) {
    return nativeType === undefined ? undefined : nativeTypeUnsupported(nativeType);
  }
  const scalarCodecId = Object.hasOwn(binding.scalarCodecIds, field.typeName)
    ? binding.scalarCodecIds[field.typeName]
    : undefined;
  if (scalarCodecId === undefined) {
    diagnostics.push(
      prisma6Diagnostic(
        'PSL.PRISMA6_MONGO_UNSUPPORTED_TYPE',
        `${label} has unknown type "${field.typeName}": it is not a scalar type, an enum, a composite type, or a model. Correct the type name.`,
        sourceId,
        field.span,
      ),
    );
    return undefined;
  }
  let codecId = scalarCodecId;
  if (nativeType !== undefined) {
    const nativeCodecId = nativeTypeCodecId(binding, field.typeName, nativeType.name);
    if (nativeCodecId === undefined) return nativeTypeUnsupported(nativeType);
    codecId = nativeCodecId;
  }
  return { type: { kind: 'scalar', codecId }, nullable: field.optional, ...many };
}

function readCompositeFields(
  located: Located<CompositeTypeSymbol>,
  ctx: TypeContext,
): Map<string, ContractField> {
  const { symbol, sourceId } = located;
  for (const attribute of symbol.attributes) {
    ctx.diagnostics.push(unknownAttribute(`Type "${symbol.name}"`, attribute, '@@', sourceId));
  }
  const fields = new Map<string, ContractField>();
  for (const field of Object.values(symbol.fields)) {
    if (field.malformedType) continue;
    const label = `Field "${symbol.name}.${field.name}"`;
    let nativeType: ResolvedAttribute | undefined;
    let rejected = false;
    for (const attribute of field.attributes) {
      if (attribute.name.startsWith('db.')) {
        nativeType = attribute;
      } else if (attribute.name === 'map') {
        ctx.diagnostics.push(
          prisma6Diagnostic(
            'PSL.PRISMA6_MONGO_COMPOSITE_MAP_UNSUPPORTED',
            `${label}: @map on a field of a composite type is not supported: Prisma 8 stores each field of a value object under its own name. ${compositeMapEdit(field, stringArgument(attribute) ?? field.name)}`,
            sourceId,
            attribute.span,
          ),
        );
        rejected = true;
      } else if (attribute.name === 'default') {
        ctx.diagnostics.push(
          defaultUnsupported(
            label,
            attribute,
            { kind: 'type', name: symbol.name },
            field,
            false,
            sourceId,
            ctx,
          ),
        );
        rejected = true;
      } else {
        ctx.diagnostics.push(unknownAttribute(label, attribute, '@', sourceId));
        rejected = true;
      }
    }
    if (rejected) continue;
    const resolved = resolveFieldType(
      field,
      { kind: 'type', name: symbol.name },
      nativeType,
      false,
      sourceId,
      ctx,
    );
    if (resolved !== undefined) fields.set(field.name, resolved);
  }
  return fields;
}

/** The field names Prisma 6 and Prisma 8 both accept. Prisma 6 also accepts one that starts with a digit. */
const SHARED_FIELD_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;

function compositeMapEdit(field: FieldSymbol, storedName: string): string {
  const fieldName = field.name;
  const missingKey = field.optional
    ? 'reads null'
    : field.list
      ? 'reads an empty list'
      : 'fails to read the document';
  const refusedBy = /^[0-9]/.test(storedName) ? 'Prisma 8' : 'Prisma 6';
  return SHARED_FIELD_NAME.test(storedName)
    ? `Rename the field to "${storedName}", the name it is stored under, and remove @map. The Prisma 6 client then names the field "${storedName}" too, so change the Prisma 6 code that uses "${fieldName}". Stored documents stay as they are.`
    : `${refusedBy} accepts no field named "${storedName}", so remove @map and rename "${storedName}" to "${fieldName}" in every stored document. Neither step is safe alone: where a document and the running Prisma 6 client use different keys, the client ${missingKey}, and a value it writes back loses the old key. So stop the Prisma 6 app while you rename the keys and deploy the change.`;
}

/** What the Prisma 6 app loses when the Prisma 6 client stops filling a default. */
function defaultRemovalConsequence(owner: FieldOwner, field: FieldSymbol): string {
  if (field.optional || field.list) {
    return owner.kind === 'model'
      ? `a Prisma 6 create call that leaves "${field.name}" out no longer gets the default value`
      : `a value of type "${owner.name}" written without "${field.name}" no longer gets the default value`;
  }
  return owner.kind === 'model'
    ? `every Prisma 6 create call must then pass "${field.name}"`
    : `every "${owner.name}" value the Prisma 6 app writes must then include "${field.name}"`;
}

/** Whether Prisma 6 refuses a default on MongoDB for its function or `null`, checked with Prisma 6.19.3. */
function isDefaultRefusedByPrisma6(
  attribute: ResolvedAttribute,
  field: FieldSymbol,
  ctx: TypeContext,
): boolean {
  if (field.typeConstructor !== undefined || ctx.compositeTypeNames.has(field.typeName)) {
    return true;
  }
  const expression = defaultExpression(attribute);
  if (expression !== undefined && IdentifierAst.cast(expression.syntax)?.name() === 'null') {
    return true;
  }
  switch (defaultFunction(attribute)) {
    case undefined:
      return false;
    case 'now':
      return field.typeName !== 'DateTime' || !isGeneratorCallAccepted(attribute, ctx);
    case 'uuid':
    case 'cuid':
    case 'ulid':
    case 'nanoid':
      return field.typeName !== 'String' || !isGeneratorCallAccepted(attribute, ctx);
    default:
      return true;
  }
}

/** Whether a generator function takes the written arguments. Prisma 6 and Prisma 8 take the same ones, except `cuid(1)`, which is read as `cuid(2)`. */
function isGeneratorCallAccepted(attribute: ResolvedAttribute, ctx: TypeContext): boolean {
  const call = generatorCallOf(attribute);
  if (call === undefined) return false;
  const { DateTime, String: text } = ctx.binding.scalarCodecIds;
  return ctx.generatorFunctions.resolve(call, {
    codecId: call.name === 'now' ? DateTime : text,
    typeParams: undefined,
    length: undefined,
  }).ok;
}

/** The stored value of the enum member a `@default` names, when `@map` makes it differ from the member's name. */
function mappedEnumDefault(
  attribute: ResolvedAttribute,
  field: FieldSymbol,
  ctx: TypeContext,
): string | undefined {
  const expression = defaultExpression(attribute);
  const name = expression === undefined ? undefined : IdentifierAst.cast(expression.syntax)?.name();
  const member = ctx.enums
    .get(field.typeName)
    ?.enumMembers.find((candidate) => candidate.name === name);
  return member === undefined || member.value === member.name ? undefined : String(member.value);
}

function defaultProblem(
  attribute: ResolvedAttribute,
  owner: FieldOwner,
  field: FieldSymbol,
  isId: boolean,
  ctx: TypeContext,
): string {
  if (isDefaultRefusedByPrisma6(attribute, field, ctx)) {
    return ', and Prisma 6 refuses it on this field on MongoDB too. Remove it.';
  }
  const isGenerated = defaultFunction(attribute) !== undefined;
  if (isGenerated && owner.kind === 'model' && !field.list && isStoredAsObjectId(field)) {
    const edit = isId ? 'Write @default(auto()) instead' : 'Remove the default';
    return `. It generates no ObjectId, so every Prisma 6 create call that relies on it fails already. ${edit}.`;
  }
  const reason =
    owner.kind === 'type'
      ? 'Prisma 8 fills no value inside a composite type'
      : isGenerated && field.list
        ? 'Prisma 8 generates no value for a list'
        : 'MongoDB has no stored defaults, and Prisma 8 fills only a value a function generates, such as `now()` or `uuid()`';
  const consequence = defaultRemovalConsequence(owner, field);
  if (isGenerated || field.optional || field.list || isId) {
    return `. ${reason}. The Prisma 6 client fills this default today, so removing it also changes the Prisma 6 app: ${consequence}. Set the value in the application code that creates documents, then remove the default.`;
  }
  const holder = owner.kind === 'model' ? 'document' : `stored "${owner.name}" value`;
  const mapped = mappedEnumDefault(attribute, field, ctx);
  if (mapped !== undefined) {
    return `. ${reason}. The Prisma 6 client fills this default today on create, so without it ${consequence}. It fails to read a ${holder} that lacks "${field.name}", with the default or without it. First write the stored value of the member, "${mapped}", into every ${holder} that lacks it, which also repairs those reads. Then set the value in the application code that creates documents, and only then remove the default.`;
  }
  return `. ${reason}. The Prisma 6 client fills this default today, on create and also when it reads a ${holder} that lacks "${field.name}". Without the default, that read fails, and ${consequence}. So first write the value into every ${holder} that lacks it, then set it in the application code that creates documents, and only then remove the default.`;
}

function defaultUnsupported(
  label: string,
  attribute: ResolvedAttribute,
  owner: FieldOwner,
  field: FieldSymbol,
  isId: boolean,
  sourceId: string,
  ctx: TypeContext,
): ContractSourceDiagnostic {
  return prisma6Diagnostic(
    'PSL.PRISMA6_MONGO_DEFAULT_UNSUPPORTED',
    `${label}: ${attributeText(attribute)} is not supported${defaultProblem(attribute, owner, field, isId, ctx)}`,
    sourceId,
    attribute.span,
  );
}

function readModel(
  located: Located<ModelSymbol>,
  modelNames: ReadonlySet<string>,
  ignoredModels: ReadonlySet<string>,
  ctx: TypeContext,
): ModelBuild {
  const { symbol, sourceId, sources } = located;
  const { diagnostics } = ctx;
  const modelLabel = `Model "${symbol.name}"`;
  let collection = symbol.name;
  const build: ModelBuild = {
    located,
    collection: symbol.name,
    storedNames: new Map(),
    ignoredFields: new Set(),
    rejectedFields: new Set(),
    fields: new Map(),
    relations: new Map(),
    generatedValues: new Map(),
    uniqueFields: [],
    modelIndexes: [],
    relationFields: [],
    ignoredRelations: [],
    hasId: false,
    blockId: undefined,
  };
  const compositeFields = new Set(
    Object.values(symbol.fields)
      .filter((field) => ctx.compositeTypeNames.has(field.typeName))
      .map((field) => field.name),
  );
  const indexContext = {
    owner: modelLabel,
    prefix: '@@' as const,
    sourceId,
    sources,
    diagnostics,
    compositeFields,
  };
  for (const attribute of symbol.attributes) {
    switch (attribute.name) {
      case 'map':
        collection = requireString(attribute, modelLabel, sourceId, diagnostics) ?? collection;
        break;
      case 'index':
      case 'unique':
      case 'fulltext': {
        const parsed = parseIndexAttribute({ ...attribute, name: attribute.name }, indexContext);
        if (parsed !== undefined) build.modelIndexes.push(parsed);
        break;
      }
      case 'id':
        build.hasId = true;
        build.blockId = readBlockId(attribute, symbol, modelNames);
        if (build.blockId === undefined) {
          diagnostics.push(
            prisma6Diagnostic(
              'PSL.PRISMA6_MONGO_COMPOSITE_ID_UNSUPPORTED',
              `${modelLabel}: this @@id is not supported, and Prisma 6 refuses it on MongoDB too: a document is identified by its "_id" field alone. Mark the field stored as "_id" with @id, and remove @@id. If it lists several fields that are unique together, give them an @@unique.`,
              sourceId,
              attribute.span,
            ),
          );
        }
        break;
      case 'schema':
        diagnostics.push(schemaUnsupported(modelLabel, attribute, sourceId));
        break;
      case 'ignore':
        break;
      default:
        diagnostics.push(unknownAttribute(modelLabel, attribute, '@@', sourceId));
    }
  }

  for (const field of Object.values(symbol.fields)) {
    const reported = diagnostics.length;
    readModelField(field, build, modelNames, ignoredModels, ctx);
    if (diagnostics.length > reported) build.rejectedFields.add(field.name);
  }
  return { ...build, collection };
}

/** Prisma 6 accepts `@@id` on MongoDB for one field with no argument, where it means the same as `@id`. Any other `@@id` gives `undefined`. */
function readBlockId(
  attribute: ResolvedAttribute,
  model: ModelSymbol,
  modelNames: ReadonlySet<string>,
): ModelBuild['blockId'] {
  let names: readonly string[] | undefined;
  for (const arg of attribute.args) {
    const key = arg.kind === 'positional' ? 'fields' : arg.name;
    if (key === 'name') continue;
    if (key !== 'fields') return undefined;
    names = identifierList(arg);
  }
  const [fieldName, ...others] = names ?? [];
  if (fieldName === undefined || others.length > 0) return undefined;
  const field = Object.hasOwn(model.fields, fieldName) ? model.fields[fieldName] : undefined;
  if (field === undefined || modelNames.has(field.typeName)) return undefined;
  return { fieldName, span: attribute.span };
}

function readModelField(
  field: FieldSymbol,
  build: ModelBuild,
  modelNames: ReadonlySet<string>,
  ignoredModels: ReadonlySet<string>,
  ctx: TypeContext,
): void {
  const { symbol, sourceId, sources } = build.located;
  const { diagnostics, binding } = ctx;
  const label = `Field "${symbol.name}.${field.name}"`;
  const isRelationField = modelNames.has(field.typeName) && field.typeConstructor === undefined;
  const idSpan =
    field.attributes.find((attribute) => attribute.name === 'id')?.span ??
    (build.blockId?.fieldName === field.name ? build.blockId.span : undefined);
  if (idSpan !== undefined) build.hasId = true;
  const isIgnored = field.attributes.some((attribute) => attribute.name === 'ignore');
  if (isIgnored) {
    build.ignoredFields.add(field.name);
    if (isRelationField) build.ignoredRelations.push(field);
    const unique = field.attributes.find((attribute) => attribute.name === 'unique');
    if (unique !== undefined) {
      diagnostics.push(
        ignoredFieldReferenced(
          symbol.name,
          [field.name],
          { kind: 'index', text: `@unique on field "${symbol.name}.${field.name}"` },
          sourceId,
          unique.span,
        ),
      );
    }
    if (idSpan === undefined || isStoredAsObjectId(field)) return;
    diagnostics.push(
      idInvalid(
        label,
        ignoredIdProblem(field, ctx.compositeTypeNames.has(field.typeName)),
        sourceId,
        idSpan,
      ),
    );
  }
  if (isRelationField) {
    if (ignoredModels.has(field.typeName)) return;
    let relation: ResolvedAttribute | undefined;
    for (const attribute of field.attributes) {
      if (attribute.name === 'relation') {
        relation = attribute;
      } else {
        diagnostics.push(unknownAttribute(label, attribute, '@', sourceId));
      }
    }
    build.relationFields.push({ field, relation });
    return;
  }

  let storedName = field.name;
  let nativeType: ResolvedAttribute | undefined;
  let defaultAttribute: ResolvedAttribute | undefined;
  let updatedAt: ResolvedAttribute | undefined;
  for (const attribute of field.attributes) {
    switch (attribute.name) {
      case 'map':
        storedName = requireString(attribute, label, sourceId, diagnostics) ?? storedName;
        break;
      case 'id':
      case 'ignore':
        break;
      case 'default':
        defaultAttribute = attribute;
        break;
      case 'updatedAt':
        updatedAt = attribute;
        break;
      case 'unique': {
        if (isIgnored) break;
        const parsed = parseFieldUnique(attribute, field.name, {
          owner: label,
          prefix: '@',
          sourceId,
          sources,
          diagnostics,
          compositeFields: new Set(),
        });
        if (parsed !== undefined) build.uniqueFields.push(parsed);
        break;
      }
      default:
        if (attribute.name.startsWith('db.')) {
          nativeType = attribute;
        } else {
          diagnostics.push(unknownAttribute(label, attribute, '@', sourceId));
        }
    }
  }
  build.storedNames.set(field.name, storedName);
  if (field.malformedType) return;

  const owner: FieldOwner = { kind: 'model', name: symbol.name };
  const resolved = resolveFieldType(field, owner, nativeType, idSpan !== undefined, sourceId, ctx);
  if (resolved === undefined) return;
  const codecId = resolved.type.kind === 'scalar' ? resolved.type.codecId : undefined;

  const isAutoId =
    idSpan !== undefined &&
    defaultAttribute !== undefined &&
    isAutoDefault(defaultAttribute);
  if (idSpan !== undefined) {
    const problem = prisma6IdProblem(field, storedName);
    if (problem !== undefined) {
      diagnostics.push(idInvalid(label, problem, sourceId, idSpan));
      return;
    }
  }
  build.fields.set(field.name, resolved);
  const generatedDefault = isAutoId ? undefined : defaultAttribute;

  const isDateTime = codecId === binding.scalarCodecIds.DateTime && !field.list;
  if (updatedAt !== undefined && !isDateTime) {
    diagnostics.push(
      prisma6Diagnostic(
        'PSL.PRISMA6_MONGO_UPDATED_AT_TYPE_UNSUPPORTED',
        `${label}: @updatedAt is only supported on a DateTime field that is not a list. Prisma 6 refuses this too. Remove @updatedAt or correct the type.`,
        sourceId,
        updatedAt.span,
      ),
    );
    return;
  }
  const onCreate =
    generatedDefault === undefined
      ? undefined
      : defaultGenerator(generatedDefault, field, codecId, ctx.generatorFunctions);
  if (generatedDefault !== undefined && onCreate === undefined) {
    diagnostics.push(
      defaultUnsupported(
        label,
        generatedDefault,
        owner,
        field,
        idSpan !== undefined,
        sourceId,
        ctx,
      ),
    );
    return;
  }
  if (updatedAt !== undefined) {
    const now = dateTimeNowGenerator(ctx.generatorFunctions, binding.scalarCodecIds.DateTime);
    build.generatedValues.set(field.name, { onCreate: now, onUpdate: now });
  } else if (onCreate !== undefined) {
    build.generatedValues.set(field.name, { onCreate });
  }
}

/** The generator a `@default` resolves to on its field, or `undefined` when Prisma 8 fills no such value. */
function defaultGenerator(
  attribute: ResolvedAttribute,
  field: FieldSymbol,
  codecId: string | undefined,
  generatorFunctions: GeneratorFunctionRegistry,
): ExecutionMutationDefaultValue | undefined {
  const call = generatorCallOf(attribute);
  if (call === undefined || codecId === undefined || field.list) return undefined;
  const resolution = generatorFunctions.resolve(call, {
    codecId,
    typeParams: undefined,
    length: undefined,
  });
  return resolution.ok ? resolution.generator : undefined;
}

/** Why Prisma 6 refuses a model's `@id`, and the edit it accepts, or `undefined` when it accepts the id. */
function prisma6IdProblem(field: FieldSymbol, storedName: string): string | undefined {
  if (storedName !== '_id') {
    return 'it is not stored as "_id", the field that identifies a MongoDB document. Prisma 6 refuses this too. Add @map("_id").';
  }
  if (field.typeConstructor !== undefined) {
    return 'its type is Unsupported("..."). Prisma 6 refuses this too. Declare the id with the type its stored values have.';
  }
  if (field.list) {
    return 'it is a list. Prisma 6 refuses this too, and MongoDB stores no array as "_id". Remove "[]".';
  }
  if (field.optional) {
    return 'it is optional. Prisma 6 refuses this too, because every document has an "_id". Remove "?".';
  }
  const isAuto = field.attributes.some(
    (attribute) => attribute.name === 'default' && isAutoDefault(attribute),
  );
  if (isAuto && !isStoredAsObjectId(field)) {
    const edit =
      field.typeName === 'String' || field.typeName === 'Bytes'
        ? 'Add @db.ObjectId'
        : 'Declare the id as String @db.ObjectId';
    return `it has @default(auto()) without @db.ObjectId. Prisma 6 refuses this too, because auto() stands for the ObjectId MongoDB generates. ${edit} if the stored ids are ObjectIds, or remove @default(auto()).`;
  }
  return undefined;
}

function isStoredAsObjectId(field: FieldSymbol): boolean {
  return field.attributes.some((attribute) => attribute.name === 'db.ObjectId');
}

/** Why an ignored id that is not an ObjectId is refused. An ignored ObjectId id is read: the contract's model has no id field, and MongoDB fills the `_id`. */
function ignoredIdProblem(field: FieldSymbol, isCompositeType: boolean): string {
  const reason =
    'it is marked @ignore and is not an ObjectId. The contract would not have it, so Prisma 8 would create documents with an ObjectId "_id".';
  return isCompositeType
    ? `${reason} Removing @ignore does not help: the Prisma 6 client fails on an id with a composite type. This model cannot use this contract source until the stored ids are rewritten with another type, along with every field that refers to them.`
    : `${reason} Remove @ignore, which adds the field to the Prisma 6 client: every Prisma 6 create call must then pass "${field.name}", unless it has a default. Any other problem of this id is reported beside this one, and must be fixed too.`;
}

function idInvalid(
  label: string,
  problem: string,
  sourceId: string,
  span: PslSpan,
): ContractSourceDiagnostic {
  return prisma6Diagnostic(
    'PSL.PRISMA6_MONGO_ID_INVALID',
    `${label} is the model's @id, but ${problem}`,
    sourceId,
    span,
  );
}

/** The generator `now()` resolves to on the DateTime codec, which `@updatedAt` writes. */
function dateTimeNowGenerator(
  generatorFunctions: GeneratorFunctionRegistry,
  codecId: string,
): ExecutionMutationDefaultValue {
  const now = generatorFunctions.resolve(
    { name: 'now', args: {} },
    { codecId, typeParams: undefined, length: undefined },
  );
  if (!now.ok) {
    throw new InvariantError(
      `The stack binds no "now" generator function to codec "${codecId}", which the DateTime scalar maps to.`,
    );
  }
  return now.generator;
}

interface RelationArguments {
  readonly name: string | undefined;
  readonly fields: readonly string[] | undefined;
  readonly references: readonly string[] | undefined;
}

function identifierList(
  attributeArg: ResolvedAttribute['args'][number],
): readonly string[] | undefined {
  const expression = attributeArg.expression;
  if (expression === undefined) return undefined;
  const names: string[] = [];
  for (const element of listElements(expression)) {
    const name = IdentifierAst.cast(element.syntax)?.name();
    if (name === undefined) return undefined;
    names.push(name);
  }
  return names;
}

/** The relation a `@relation` attribute sits on: the model that holds the key, the model it refers to, and whether the relation is optional. */
interface RelationSides {
  readonly model: string;
  readonly target: string;
  readonly optional: boolean;
}

/**
 * What removing `onDelete` or `onUpdate` does to the Prisma 6 app. The Prisma 6 client emulates referential actions on MongoDB with these defaults: `onDelete` is `Restrict` on a required relation (a delete fails with P2014) and `SetNull` on an optional one, and `onUpdate` is `Cascade`.
 */
function referentialActionRemoval(
  key: 'onDelete' | 'onUpdate',
  declared: string,
  sides: RelationSides,
): string {
  const fallback =
    key === 'onUpdate'
      ? {
          action: 'Cascade',
          when: 'its default',
          effect: `changing the field a ${sides.model} refers to in a ${sides.target} updates the key in its ${sides.model} documents`,
        }
      : sides.optional
        ? {
            action: 'SetNull',
            when: 'its default for an optional relation',
            effect: `deleting a ${sides.target} sets the key to null in its ${sides.model} documents`,
          }
        : {
            action: 'Restrict',
            when: 'its default for a required relation',
            effect: `deleting a ${sides.target} that still has ${sides.model} documents fails with P2014`,
          };
  if (declared === fallback.action) {
    return `Removing "${key}: ${declared}" leaves the Prisma 6 app as it is: ${declared} is already what the Prisma 6 client does for this relation.`;
  }
  return `The Prisma 6 client emulates referential actions, so removing "${key}: ${declared}" also changes the Prisma 6 app: its client then applies ${fallback.action}, ${fallback.when}, so ${fallback.effect}.`;
}

function readRelationArguments(
  attribute: ResolvedAttribute,
  label: string,
  sides: RelationSides,
  sourceId: string,
  diagnostics: Diagnostics,
): RelationArguments | undefined {
  let name: string | undefined;
  let fields: readonly string[] | undefined;
  let references: readonly string[] | undefined;
  let rejected = false;
  const invalid = (what: string, span: PslSpan): void => {
    rejected = true;
    diagnostics.push({
      code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
      message: `${label}: @relation ${what}.`,
      sourceId,
      span,
    });
  };
  for (const arg of attribute.args) {
    const key = arg.kind === 'positional' ? 'name' : arg.name;
    switch (key) {
      case 'name': {
        const expression = arg.expression;
        name =
          expression === undefined
            ? undefined
            : StringLiteralExprAst.cast(expression.syntax)?.value();
        if (name === undefined) invalid('name must be a string', arg.span);
        break;
      }
      case 'fields':
        fields = identifierList(arg);
        if (fields === undefined) invalid('fields must be a list of field names', arg.span);
        break;
      case 'references':
        references = identifierList(arg);
        if (references === undefined) invalid('references must be a list of field names', arg.span);
        break;
      case 'onDelete':
      case 'onUpdate':
      case 'map':
        rejected = true;
        diagnostics.push(
          prisma6Diagnostic(
            'PSL.PRISMA6_MONGO_REFERENTIAL_ACTION_UNSUPPORTED',
            key === 'map'
              ? `${label}: @relation argument "map" is not supported; it names a foreign key constraint, and MongoDB has none. Remove "map"; the Prisma 6 app has no foreign key on MongoDB either, so nothing changes there.`
              : `${label}: @relation argument "${key}" is not supported; Prisma 8 enforces no referential actions on MongoDB. ${referentialActionRemoval(key, arg.value, sides)} Handle related documents in application code, then remove "${key}".`,
            sourceId,
            arg.span,
          ),
        );
        break;
      default:
        invalid(
          `argument "${key ?? ''}" is not supported, and Prisma 6 refuses it too. Remove it`,
          arg.span,
        );
    }
  }
  return rejected ? undefined : { name, fields, references };
}

/** What uses an ignored field: an index (or `@unique`) Prisma 6 `db push` maintains, or a relation field of the Prisma 6 client. */
interface IgnoredFieldUse {
  readonly kind: 'index' | 'relation';
  readonly text: string;
}

function ignoredFieldReferenced(
  modelName: string,
  fieldNames: readonly string[],
  usedBy: IgnoredFieldUse,
  sourceId: string,
  span: PslSpan,
): ContractSourceDiagnostic {
  const one = fieldNames.length === 1;
  const fields = fieldNames.map((name) => `"${modelName}.${name}"`).join(', ');
  const removal =
    usedBy.kind === 'index'
      ? 'which makes Prisma 6 `db push` drop the index'
      : 'which removes that relation from the Prisma 6 client';
  return prisma6Diagnostic(
    'PSL.PRISMA6_MONGO_IGNORED_FIELD_REFERENCED',
    `${one ? 'Field' : 'Fields'} ${fields} ${one ? 'is' : 'are'} marked @ignore, but ${usedBy.text} uses ${one ? 'it' : 'them'}. Remove @ignore from ${fields}, which adds ${one ? 'it' : 'them'} to the Prisma 6 client, or remove ${usedBy.text}, ${removal}.`,
    sourceId,
    span,
  );
}

function readRelationFields(
  build: ModelBuild,
  builds: ReadonlyMap<string, ModelBuild>,
  out: {
    readonly foreignKeys: MongoForeignKeyRelation[];
    readonly invalidFkPairings: InvalidFkPairing[];
    readonly backRelations: MongoBackRelationCandidate[];
  },
  diagnostics: Diagnostics,
  namespaceId: string,
): void {
  const { symbol, sourceId, sources } = build.located;
  for (const field of build.ignoredRelations) {
    readIgnoredKey(field, build, builds.get(field.typeName), out);
  }
  for (const { field, relation } of build.relationFields) {
    const label = `Relation field "${symbol.name}.${field.name}"`;
    const reject = (): void => {
      out.invalidFkPairings.push({
        pairKey: fkRelationPairKey(symbol.name, field.typeName),
        ...ifDefined('relationName', relation === undefined ? undefined : stringArgument(relation)),
      });
    };
    const args =
      relation === undefined
        ? undefined
        : readRelationArguments(
            relation,
            label,
            { model: symbol.name, target: field.typeName, optional: field.optional },
            sourceId,
            diagnostics,
          );
    if (relation !== undefined && args === undefined) {
      reject();
      continue;
    }
    const target = builds.get(field.typeName);
    if (target === undefined) continue;
    const hasKeys = args?.fields !== undefined || args?.references !== undefined;
    if (!hasKeys) {
      out.backRelations.push({
        modelName: symbol.name,
        field,
        targetModelName: field.typeName,
        ...ifDefined('relationName', args?.name),
        cardinality: field.list ? '1:N' : '1:1',
        sources,
      });
      continue;
    }
    if (field.list) {
      diagnostics.push(
        prisma6Diagnostic(
          'PSL.PRISMA6_MONGO_LIST_RELATION_UNSUPPORTED',
          `${label} is a list relation that stores its keys in a list field (a many-to-many relation on MongoDB), which Prisma 8 does not support yet. Remove the relation fields from the schema this contract source reads and keep the key list as a plain field. The Prisma 6 client then loses the relation fields too, so Prisma 6 code that reads or writes the relation through them (\`include\`, \`connect\`) has to use the key list instead.`,
          sourceId,
          relation?.span ?? field.span,
        ),
      );
      reject();
      continue;
    }
    const localNames = args?.fields ?? [];
    const targetNames = args?.references ?? [];
    const ignoredLocal = localNames.filter((name) => build.ignoredFields.has(name));
    if (ignoredLocal.length > 0) {
      diagnostics.push(
        ignoredFieldReferenced(
          symbol.name,
          ignoredLocal,
          { kind: 'relation', text: `relation field "${symbol.name}.${field.name}"` },
          sourceId,
          relation?.span ?? field.span,
        ),
      );
      reject();
      continue;
    }
    const ignoredTarget = targetNames.filter((name) => target.ignoredFields.has(name));
    if (ignoredTarget.length > 0) {
      diagnostics.push(
        ignoredFieldReferenced(
          target.located.symbol.name,
          ignoredTarget,
          { kind: 'relation', text: `relation field "${symbol.name}.${field.name}"` },
          sourceId,
          relation?.span ?? field.span,
        ),
      );
      reject();
      continue;
    }
    if (
      localNames.some((name) => build.rejectedFields.has(name)) ||
      targetNames.some((name) => target.rejectedFields.has(name))
    ) {
      reject();
      continue;
    }
    const localFields = localNames.map((name) => build.storedNames.get(name));
    const targetFields = targetNames.map((name) => target.storedNames.get(name));
    if (
      localFields.some((name) => name === undefined) ||
      targetFields.some((name) => name === undefined) ||
      localNames.length !== targetNames.length ||
      localNames.length === 0
    ) {
      diagnostics.push({
        code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
        message: `${label}: @relation fields and references must name the same number of scalar fields of "${symbol.name}" and "${field.typeName}".`,
        sourceId,
        span: relation?.span ?? field.span,
      });
      reject();
      continue;
    }
    const nullability = resolveToOneRelationNullable({
      declaredNullable: field.optional,
      localFieldNullability: localNames.map((name) => symbol.fields[name]?.optional === true),
      ownsReference: true,
    });
    if (nullability.contradiction !== undefined) {
      diagnostics.push({
        code: 'PSL_RELATION_NULLABILITY_MISMATCH',
        message: field.optional
          ? `${label} is optional but every field in @relation(fields: [...]) is required. Make one of those fields optional with "?" or remove "?" from "${field.name}".`
          : `${label} is required but a field in @relation(fields: [...]) is optional. Add "?" to "${field.name}" or make those fields required.`,
        sourceId,
        span: field.span,
      });
      reject();
      continue;
    }
    build.relations.set(field.name, {
      to: crossRef(field.typeName, namespaceId),
      cardinality: 'N:1',
      nullable: field.optional,
      on: { localFields: localNames, targetFields: targetNames },
    });
    out.foreignKeys.push({
      declaringModel: symbol.name,
      targetModel: field.typeName,
      ...ifDefined('relationName', args?.name),
      localFields: localNames,
      targetFields: targetNames,
    });
  }
}

/**
 * Gives the other side of an ignored relation field its key, so that the contract has that side. When a field of the key is not in the contract either, the other side is left out too: the Prisma 6 client has neither side of a relation when one is marked `@ignore`.
 */
function readIgnoredKey(
  field: FieldSymbol,
  build: ModelBuild,
  target: ModelBuild | undefined,
  out: {
    readonly foreignKeys: MongoForeignKeyRelation[];
    readonly invalidFkPairings: InvalidFkPairing[];
  },
): void {
  const relation = field.attributes.find(({ name }) => name === 'relation');
  if (relation === undefined || target === undefined || field.list) return;
  const namesIn = (key: string) => {
    const argument = relation.args.find(({ name }) => name === key);
    return argument === undefined ? undefined : identifierList(argument);
  };
  const localFields = namesIn('fields');
  const targetFields = namesIn('references');
  if (localFields === undefined || targetFields === undefined) return;
  const declaringModel = build.located.symbol.name;
  const relationName = ifDefined('relationName', stringArgument(relation));
  if (
    localFields.every((name) => build.fields.has(name) && !build.rejectedFields.has(name)) &&
    targetFields.every((name) => target.fields.has(name) && !target.rejectedFields.has(name))
  ) {
    out.foreignKeys.push({
      declaringModel,
      targetModel: field.typeName,
      ...relationName,
      localFields,
      targetFields,
    });
    return;
  }
  out.invalidFkPairings.push({
    pairKey: fkRelationPairKey(declaringModel, field.typeName),
    ...relationName,
  });
}

/**
 * The indexes of one model that Prisma 6 refuses with "Index already exists in the model.": each index whose fields, in order, have the same names and the same written sort as another index of the model, whatever the kind of either index. An unwritten sort differs from `sort: Asc`.
 */
function clashingIndexes(
  attributes: readonly IndexAttribute[],
): ReadonlyMap<IndexAttribute, readonly IndexAttribute[]> {
  const writtenKey = (attribute: IndexAttribute) =>
    JSON.stringify(attribute.fields.map((field) => [field.name, field.direction ?? null]));
  const clashes = new Map<IndexAttribute, readonly IndexAttribute[]>();
  for (const attribute of attributes) {
    const others = attributes.filter(
      (other) => other !== attribute && writtenKey(other) === writtenKey(attribute),
    );
    if (others.length > 0) clashes.set(attribute, others);
  }
  return clashes;
}

/** A model's indexes as the builder takes them, with where each is written. */
function buildIndexes(
  build: ModelBuild,
  diagnostics: Diagnostics,
): (IndexSite & { readonly index: IndexNode })[] {
  const { symbol, sourceId } = build.located;
  const indexes: (IndexSite & { readonly index: IndexNode })[] = [];
  let textIndexes = 0;
  const attributes = [...build.uniqueFields, ...build.modelIndexes];
  const clashing = clashingIndexes(attributes);
  const nameOf = (attribute: IndexAttribute) =>
    attribute.map ??
    prisma6IndexName(
      build.collection,
      attribute.fields.map((field) => build.storedNames.get(field.name) ?? field.name),
      attribute.kind === 'unique',
    );
  for (const attribute of attributes) {
    const names = attribute.fields.map((field) => field.name);
    const usedBy: IgnoredFieldUse = {
      kind: 'index',
      text: build.uniqueFields.includes(attribute)
        ? `@unique on field "${symbol.name}.${attribute.fields[0]?.name ?? ''}"`
        : `@@${attribute.kind} on model "${symbol.name}"`,
    };
    const ignored = names.filter((name) => build.ignoredFields.has(name));
    if (ignored.length > 0) {
      diagnostics.push(
        ignoredFieldReferenced(symbol.name, ignored, usedBy, sourceId, attribute.span),
      );
      continue;
    }
    if (names.some((name) => build.rejectedFields.has(name))) continue;
    const unknown = names.find((name) => !build.storedNames.has(name));
    if (unknown !== undefined) {
      diagnostics.push({
        code: 'PSL_INDEX_FIELD_NOT_FOUND',
        message: `Index on model "${symbol.name}" references unknown field "${unknown}"`,
        sourceId,
        span: attribute.span,
      });
      continue;
    }
    const clashesWith = clashing.get(attribute);
    if (clashesWith !== undefined) {
      const others = clashesWith.map((other) => indexLabel(build, other)).join(' and ');
      diagnostics.push(
        prisma6Diagnostic(
          'PSL.PRISMA6_MONGO_INDEX_ALREADY_EXISTS',
          `${indexLabel(build, attribute)} has the same fields, with the same sort, as ${others}. Prisma 6 refuses this: "Index already exists in the model." Remove one of them.`,
          sourceId,
          attribute.span,
        ),
      );
      continue;
    }
    const name = nameOf(attribute);
    const nameProblem = attribute.map === undefined ? undefined : prisma6IndexNameProblem(name);
    if (nameProblem !== undefined) {
      diagnostics.push(
        prisma6Diagnostic(
          'PSL.PRISMA6_MONGO_INDEX_NAME_INVALID',
          `${indexLabel(build, attribute)}: Prisma 6 refuses this name: "${nameProblem}" Give the index another name with \`map\`.`,
          sourceId,
          attribute.span,
        ),
      );
      continue;
    }
    const sameName = attributes.filter((other) => other !== attribute && nameOf(other) === name);
    if (sameName.length > 0) {
      const others = sameName.map((other) => indexLabel(build, other)).join(' and ');
      diagnostics.push(
        prisma6Diagnostic(
          'PSL.PRISMA6_MONGO_INDEX_NAME_DUPLICATE',
          `${indexLabel(build, attribute)} is named "${name}", as is ${others}. Prisma 6 refuses this: "The given constraint name \`${name}\` has to be unique in the following namespace: on model \`${symbol.name}\` for indexes and unique constraints. Please provide a different name using the \`map\` argument."`,
          sourceId,
          attribute.span,
        ),
      );
      continue;
    }
    const text = attribute.kind === 'fulltext';
    if (text) {
      textIndexes++;
      if (textIndexes > 1) {
        diagnostics.push(textIndexLimitDiagnostic(symbol.name, sourceId, attribute.span));
        continue;
      }
    }
    const keys = attribute.fields.map((field) => [
      field.name,
      field.direction ?? (text ? 'text' : 1),
    ]);
    const index: IndexNode = {
      fields: Object.fromEntries(keys),
      options: { name, ...(attribute.kind === 'unique' ? { unique: true } : {}) },
    };
    indexes.push({ index, sourceId, span: attribute.span, label: indexLabel(build, attribute) });
  }
  return indexes;
}

function sortOf(direction: IndexDirection | undefined): string {
  if (direction === undefined) {
    return '';
  }
  return `(sort: ${direction === 1 ? 'Asc' : 'Desc'})`;
}

function indexLabel(build: ModelBuild, attribute: IndexAttribute): string {
  const model = build.located.symbol.name;
  if (build.uniqueFields.includes(attribute)) {
    const [field] = attribute.fields;
    return `@unique${sortOf(field?.direction)} on field "${model}.${field?.name ?? ''}"`;
  }
  const fields = attribute.fields.map(({ name, direction }) => `${name}${sortOf(direction)}`);
  return `@@${attribute.kind}([${fields.join(', ')}]) on model "${model}"`;
}

function textIndexLimitDiagnostic(
  modelName: string,
  sourceId: string,
  span: PslSpan,
): ContractSourceDiagnostic {
  return prisma6Diagnostic(
    'PSL.PRISMA6_MONGO_TEXT_INDEX_LIMIT',
    `Model "${modelName}" has more than one @@fulltext; MongoDB allows one text index per collection, and Prisma 6 refuses this too. Merge the fields into one @@fulltext.`,
    sourceId,
    span,
  );
}

function mergedSources(documents: readonly Prisma6Document[]): PslSources {
  const [first, ...rest] = documents.map((document) => document.sources);
  if (first === undefined) throw new InvariantError('A Prisma 6 schema has at least one document');
  return first.merge(...rest);
}
