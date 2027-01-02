import { isDeepStrictEqual } from 'node:util';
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
import type { EnumTypeHandle } from '@internal/contract-authoring';
import {
  type AuthoringEntityContext,
  type DataTypeSupport,
  type EnumBlockSite,
  instantiateAuthoringEntityType,
  isAuthoringEntityTypeDescriptor,
  type ParsedPslExtensionBlock,
  type WrittenValue,
} from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors, TypeLookups } from '@internal/framework-components/codec';
import type { GeneratorFunctionRegistry } from '@internal/framework-components/components';
import type { AssembledAuthoringContributions } from '@internal/framework-components/control';
import { DOCUMENT_ID, joinTypeMismatchOf } from '@internal/mongo-contract';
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
  printSyntax,
  StringLiteralExprAst,
} from '@internal/psl-parser/syntax';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import { basename } from 'pathe';
import { identifierList, stringArgument } from './attribute-arguments';
import { blockNameClashes } from './block-names';
import { parserDiagnostic, prisma6Diagnostic } from './diagnostics';
import { type IdListRelation, idListsWarning, mappedIdListProblem } from './id-lists';
import {
  fieldNameOf,
  type IndexAttribute,
  type IndexDirection,
  parseFieldUnique,
  parseIndexAttribute,
  prisma6IndexName,
  prisma6IndexNameProblem,
} from './indexes';
import { type LeftOutRelation, relationTypesNeverEqualWarning } from './left-out-relations';
import {
  actionsInEffect,
  type Prisma6ReferentialAction,
  type RelationWithActions,
  referentialActionNamed,
  referentialActionsWarning,
} from './referential-actions';
import {
  fieldSiteKey,
  type IndexSite,
  isToldByAnother,
  type Prisma6Sites,
  type RefusalWords,
  refusalDiagnostic,
  refusalWordsKey,
  type Site,
} from './refusal-diagnostics';
import {
  holdsKey,
  idListMissingMessage,
  isIgnored,
  oppositeField,
  orphanedRelationMessage,
  RelationUniques,
  relationNameOf,
  UNNAMED_RELATION,
} from './relation-sides';
import type { Prisma6TargetBinding } from './target-binding';
import { SHARED_FIELD_NAME } from './unreadable-names';

export interface Prisma6Document {
  readonly document: DocumentAst;
  readonly sources: PslSources;
  readonly sourceFile: SourceFile;
  readonly sourceId: string;
}

export interface InterpretPrisma6DocumentsInput {
  readonly documents: readonly Prisma6Document[];
  readonly seedDiagnostics: readonly ContractSourceDiagnostic[];
  /** The names the parser does not read. A schema with one is refused for them alone, once its provider is known to be right. */
  readonly unreadableNames: readonly ContractSourceDiagnostic[];
  readonly binding: Prisma6TargetBinding;
  readonly generatorFunctions: GeneratorFunctionRegistry;
  readonly authoringContributions: AssembledAuthoringContributions;
  readonly codecLookup: CodecLookupWithDescriptors;
  readonly dataTypes: DataTypeSupport;
  readonly defaultNamespaceId: string;
  readonly reportWarning?: (warning: ContractSourceDiagnostic) => void;
}

export const INTERPRETATION_FAILED = 'Prisma 6 MongoDB schema interpretation failed';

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
  /** The generators `@default(now())` and `@updatedAt` resolve to, by field name. */
  readonly generatedValues: Map<string, ExecutionMutationDefaultPhases>;
  readonly uniqueFields: IndexAttribute[];
  readonly modelIndexes: IndexAttribute[];
  readonly relationFields: {
    readonly field: FieldSymbol;
    readonly relation: ResolvedAttribute | undefined;
  }[];
  hasId: boolean;
  /** The one field a model's `@@id` names, which Prisma 6 reads as `@id` on that field. */
  blockId: { readonly fieldName: string; readonly span: PslSpan } | undefined;
}

function requireString(
  attribute: ResolvedAttribute,
  prefix: '@' | '@@',
  owner: string,
  sourceId: string,
  diagnostics: Diagnostics,
): string | undefined {
  const value = stringArgument(attribute);
  if (value === undefined) {
    diagnostics.push({
      code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
      message: `${owner}: attribute "${prefix}${attribute.name}" expects one string argument. Prisma 6 refuses this too. Write the name in quotes, as in ${prefix}${attribute.name}("name").`,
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

/** `auto()` and `now()` with no arguments; any other `@default` value is `other`. */
function defaultKind(attribute: ResolvedAttribute): 'auto' | 'now' | 'other' {
  const expression = defaultExpression(attribute);
  const call = expression === undefined ? undefined : FunctionCallAst.cast(expression.syntax);
  if (call === undefined || [...call.args()].length > 0) return 'other';
  const path = call.path().join('.');
  return path === 'auto' ? 'auto' : path === 'now' ? 'now' : 'other';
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
  const allModels: Located<ModelSymbol>[] = [];
  const declaredNames = new Map<string, string>();
  const views: Located<BlockSymbol>[] = [];
  /** Every declared model, one marked `@@ignore` included. */
  const modelSymbols = new Map<string, ModelSymbol>();
  /** Types whose own diagnostic explains why a field cannot use them. */
  const refusedTypeNames = new Set<string>();
  let isDatasourceDropped = false;
  const claimName = (kind: string, name: string, sourceId: string, span: PslSpan): boolean => {
    const previous = declaredNames.get(name);
    if (previous === undefined) {
      declaredNames.set(name, sourceId);
      return true;
    }
    diagnostics.push({
      code: 'PSL_DUPLICATE_DECLARATION',
      message: `Duplicate declaration of ${kind} "${name}"; first declared in ${basename(previous)}. Prisma 6 refuses this too. Rename or remove one of them.`,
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
    const clashes = blockNameClashes(document, sources, sourceId);
    for (const { dropped, diagnostic } of clashes) {
      diagnostics.push(diagnostic);
      if (dropped.keyword === 'datasource') isDatasourceDropped = true;
      else if (dropped.keyword !== 'generator') refusedTypeNames.add(dropped.name);
    }
    for (const diagnostic of tableDiagnostics) {
      const span = sourceFile.rangeToPslSpan(diagnostic.range);
      const isClash = clashes.some(
        ({ dropped }) => dropped.span.start.offset === span.start.offset,
      );
      if (isClash && diagnostic.code === 'PSL_DUPLICATE_DECLARATION') continue;
      diagnostics.push(parserDiagnostic(diagnostic, sourceId, span));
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
            message: `Unsupported mixin inclusion "${printSyntax(inclusion.syntax).trim()}". Prisma 6 has no mixins. Write its members here, and remove the inclusion.`,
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
          break;
        case 'enum':
          if (claimName('enum', block.name, sourceId, block.span)) {
            enumBlocks.push({ symbol: block, sourceId, sources });
          }
          break;
        case 'view':
          views.push({ symbol: block, sourceId, sources });
          refusedTypeNames.add(block.name);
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
      allModels.push({ symbol, sourceId, sources });
      modelSymbols.set(symbol.name, symbol);
      if (symbol.attributes.some((attribute) => attribute.name === 'ignore')) {
        ignoredModels.add(symbol.name);
      } else {
        models.push({ symbol, sourceId, sources });
      }
    }
  }

  for (const view of views) diagnostics.push(viewUnsupported(view, modelSymbols));

  const providerMismatch =
    isDatasourceDropped && datasources.length === 0
      ? undefined
      : checkDatasource(datasources, input.documents[0], binding);
  if (providerMismatch !== undefined) {
    return notOk({
      summary: INTERPRETATION_FAILED,
      diagnostics: inSourceOrder([...input.seedDiagnostics, providerMismatch], input.documents),
    });
  }

  if (input.unreadableNames.length > 0) {
    return notOk({ summary: INTERPRETATION_FAILED, diagnostics: input.unreadableNames });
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
  const words: RefusalWords = new Map();
  const typeContext: TypeContext = {
    binding,
    generatorFunctions: input.generatorFunctions,
    enums,
    enumNames,
    compositeTypeNames,
    refusedTypeNames,
    relationUniques: new RelationUniques(modelSymbols),
    words,
    diagnostics,
    namespaceId: input.defaultNamespaceId,
  };

  const valueObjects: ValueObjectNode[] = compositeTypes.map((located) => ({
    name: located.symbol.name,
    fields: readCompositeFields(located, typeContext),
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
      { foreignKeys, invalidFkPairings, backRelations, words },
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
  for (const diagnostic of mapPslDiagnostics(paired.diagnostics, mergedSources(input.documents))) {
    const orphan =
      diagnostic.code === 'PSL_ORPHANED_BACKRELATION'
        ? backRelations.find(
            ({ modelName, field }) =>
              builds.get(modelName)?.located.sourceId === diagnostic.sourceId &&
              field.span.start.offset === diagnostic.span?.start.offset,
          )
        : undefined;
    const other = orphan === undefined ? undefined : modelSymbols.get(orphan.targetModelName);
    diagnostics.push(
      orphan === undefined || other === undefined
        ? diagnostic
        : {
            ...diagnostic,
            message: orphanedRelationMessage(orphan.modelName, orphan.field, other),
          },
    );
  }
  for (const { modelName, fieldName, relation } of paired.relations) {
    const build = builds.get(modelName);
    build?.relations.set(fieldName, relation);
  }
  const idLists = readIdListRelations(builds.values());
  const leftOut = leaveOutRelationsThatNeverMatch(builds, {
    codecLookup: input.codecLookup,
    dataTypeLookup: input.dataTypes.lookup,
  });

  const modelNodes: ModelNode[] = [];
  const declarations = new Map<string, Site>(enumSites);
  const collections = new Map<string, Site>();
  const sites: Prisma6Sites = {
    fields: new Map(),
    indexes: new Map(),
    enums: enumSites,
    declarations,
    collections,
    words,
  };
  for (const { symbol, sourceId } of compositeTypes) {
    declarations.set(symbol.name, { sourceId, span: symbol.span });
    for (const field of Object.values(symbol.fields)) {
      sites.fields.set(fieldSiteKey(symbol.name, field.name), {
        sourceId,
        span: field.span,
        storedName: field.name,
      });
    }
  }
  for (const [modelName, build] of builds) {
    const { sourceId, symbol: model } = build.located;
    const map = model.attributes.find((attribute) => attribute.name === 'map');
    declarations.set(modelName, { sourceId, span: model.span });
    collections.set(modelName, { sourceId, span: map?.span ?? model.span });
    const indexes = buildIndexes(build, typeContext);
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
      if (isToldByAnother(refusal)) continue;
      diagnostics.push(refusalDiagnostic(refusal, sites, fallbackSourceId));
    }
  }
  if (!built.ok || diagnostics.length > 0) {
    return notOk({
      summary: INTERPRETATION_FAILED,
      diagnostics: inSourceOrder(diagnostics, input.documents),
    });
  }
  for (const warning of [
    relationTypesNeverEqualWarning(leftOut),
    referentialActionsWarning(relationsWithActions(allModels)),
    idListsWarning(idLists),
  ]) {
    if (warning !== undefined) input.reportWarning?.(warning);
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

function viewUnsupported(
  { symbol: view, sourceId, sources }: Located<BlockSymbol>,
  models: ReadonlyMap<string, ModelSymbol>,
): ContractSourceDiagnostic {
  const relationFields = [...models.values()].flatMap((model) =>
    Object.values(model.fields)
      .filter((field) => field.typeName === view.name && field.typeConstructor === undefined)
      .map((field) => `"${model.name}.${field.name}"`),
  );
  const [removal, loss] =
    relationFields.length === 0
      ? ['', "the view's model"]
      : [
          `, and with it ${relationFields.length === 1 ? 'the relation field' : 'the relation fields'} ${relationFields.join(', ')}`,
          "the view's model and the relation",
        ];
  return prisma6Diagnostic(
    'PSL.PRISMA6_MONGO_VIEW_UNSUPPORTED',
    `View "${view.name}" is not supported; Prisma 8 has no views on MongoDB. Remove the view from the schema this contract source reads${removal}. The Prisma 6 client then loses ${loss} too.`,
    sourceId,
    keywordPslSpan(view.node.syntax, view.keyword, sources),
  );
}

/** Prisma 6 accepts no dotted path in a datasource block, though the parser reads one as a value. */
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
        message: `${block.keyword} "${block.name}": the value of "${entry.key()?.name() ?? ''}" holds the dotted path ${path.path().join('.')}, which Prisma 6 does not accept in a ${block.keyword} block. Write a quoted string, or env("DATABASE_URL").`,
        sourceId,
        span: nodePslSpan(path.syntax, sources),
      });
    }
  }
}

/** The provider-mismatch diagnostic, or `undefined` when the schema names a provider the target reads. */
function checkDatasource(
  datasources: readonly Located<BlockSymbol>[],
  firstDocument: Prisma6Document | undefined,
  binding: Prisma6TargetBinding,
): ContractSourceDiagnostic | undefined {
  const [datasource] = datasources;
  const [namedProvider] = binding.providers;
  if (datasource === undefined) {
    const start = { line: 0, character: 0 };
    return prisma6Diagnostic(
      'PSL.PRISMA6_MONGO_PROVIDER_MISMATCH',
      `No datasource block found. If the schema is split over several files, pass the directory that holds them all. Otherwise add a block \`datasource db\` with the two settings \`provider = "${namedProvider}"\` and \`url = env("DATABASE_URL")\`.`,
      firstDocument?.sourceId ?? 'schema.prisma',
      firstDocument?.sourceFile.rangeToPslSpan({ start, end: start }),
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
      ? `The datasource block declares no string \`provider\`; this contract source reads Prisma 6 schemas for provider "${namedProvider}". Write \`provider = "${namedProvider}"\`.`
      : `The datasource provider is "${provider}"; this contract source reads Prisma 6 schemas for provider "${namedProvider}". Pass the schema of the database with that provider.`,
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
          requireString(
            attribute,
            '@',
            `Enum member "${block.name}.${name}"`,
            sourceId,
            diagnostics,
          ) ?? value;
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
  const names = Object.keys(values);
  if (names.length === 0) {
    const { start, end } = block.span;
    const hasUnreadMember = diagnostics.some(
      ({ sourceId: file, span }) =>
        file === sourceId &&
        span !== undefined &&
        span.start.offset > start.offset &&
        span.start.offset < end.offset,
    );
    if (hasUnreadMember) return undefined;
    diagnostics.push({
      code: 'PSL_ENUM_CANNOT_INFER_TYPE',
      message: `Enum "${block.name}" has no members. Prisma 6 refuses this too. Add a member, or remove the enum and the fields that use it.`,
      sourceId,
      span: block.span,
    });
    return undefined;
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
  /** The enum factory refuses two members with one value; its message has no edit. */
  const withEdit = (refused: ContractSourceDiagnostic): ContractSourceDiagnostic => {
    if (refused.code !== 'PSL_ENUM_DUPLICATE_MEMBER_VALUE') return refused;
    const offset = refused.span?.start.offset;
    const later = names.find((name) => parameterSpans[name]?.start.offset === offset);
    const stored = later === undefined ? undefined : values[later];
    const earlier = names.find((name) => values[name] === stored);
    return {
      ...refused,
      message: `Enum "${block.name}": members "${earlier}" and "${later}" are both stored as "${stored}", and Prisma 8 needs a different stored value for each member. Remove one of them, and use the other in the Prisma 6 code. Stored documents stay as they are.`,
    };
  };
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
          withEdit(
            blindCast<ContractSourceDiagnostic, 'entity factory diagnostics are span-compatible'>(
              diagnostic,
            ),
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
  readonly refusedTypeNames: ReadonlySet<string>;
  readonly relationUniques: RelationUniques;
  readonly words: RefusalWords;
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
  /** The parser has reported a field without a type. */
  if (ctx.refusedTypeNames.has(field.typeName) || field.typeName === '') return undefined;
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
        owner.kind === 'type'
          ? `${label} has type "${field.typeName}", which is not a scalar type, an enum or a composite type. Prisma 6 refuses it in a composite type too. Correct the type, or remove the field.`
          : `${label} has unknown type "${field.typeName}": it is not a scalar type, an enum, a composite type, or a model. Correct the type name.`,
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

function readCompositeFields(located: Located<CompositeTypeSymbol>, ctx: TypeContext): FieldNode[] {
  const { symbol, sourceId } = located;
  for (const attribute of symbol.attributes) {
    ctx.diagnostics.push(unknownAttribute(`Type "${symbol.name}"`, attribute, '@@', sourceId));
  }
  const owner: FieldOwner = { kind: 'type', name: symbol.name };
  const fields: FieldNode[] = [];
  for (const field of Object.values(symbol.fields)) {
    if (field.malformedType) continue;
    const label = `Field "${symbol.name}.${field.name}"`;
    let nativeType: ResolvedAttribute | undefined;
    let storedName: string | undefined;
    let generatedValues: ExecutionMutationDefaultPhases | undefined;
    for (const attribute of field.attributes) {
      if (attribute.name.startsWith('db.')) {
        nativeType = attribute;
      } else if (attribute.name === 'map') {
        const mappedName = stringArgument(attribute) ?? field.name;
        storedName = mappedName;
        ctx.words.set(refusalWordsKey('valueObjectFieldStoredName', symbol.name, field.name), () =>
          prisma6Diagnostic(
            'PSL.PRISMA6_MONGO_COMPOSITE_MAP_UNSUPPORTED',
            `${label}: @map on a field of a composite type is not supported: Prisma 8 stores each field of a value object under its own name. ${compositeMapEdit(field, mappedName)}`,
            sourceId,
            attribute.span,
          ),
        );
      } else if (attribute.name === 'default') {
        const unsupported = () =>
          defaultUnsupported(label, attribute, owner, field, false, sourceId, ctx);
        if (defaultKind(attribute) === 'now' && field.typeName === 'DateTime') {
          generatedValues = {
            onCreate: dateTimeNowGenerator(
              ctx.generatorFunctions,
              ctx.binding.scalarCodecIds.DateTime,
            ),
          };
          ctx.words.set(
            refusalWordsKey('generatedOnValueObject', symbol.name, field.name),
            unsupported,
          );
        } else {
          ctx.diagnostics.push(unsupported());
        }
      } else {
        ctx.diagnostics.push(unknownAttribute(label, attribute, '@', sourceId));
      }
    }
    const resolved = resolveFieldType(field, owner, nativeType, false, sourceId, ctx);
    if (resolved === undefined) continue;
    fields.push({
      ...fieldNodeOf(field.name, resolved),
      ...ifDefined('storedName', storedName),
      ...ifDefined('generatedValues', generatedValues),
    });
  }
  return fields;
}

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
      return field.typeName !== 'DateTime';
    case 'uuid':
    case 'cuid':
    case 'ulid':
    case 'nanoid':
      return field.typeName !== 'String';
    default:
      return true;
  }
}

/** The stored value of the enum member a `@default` names, when `@map` makes it differ from the member's name. */
function mappedEnumDefault(
  attribute: ResolvedAttribute,
  field: FieldSymbol,
  ctx: TypeContext,
): string | undefined {
  const expression = defaultExpression(attribute);
  const name = expression === undefined ? undefined : fieldNameOf(expression);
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
  const reason =
    owner.kind === 'type'
      ? 'Prisma 8 fills no value inside a composite type'
      : isGenerated && field.list
        ? 'Prisma 8 generates no value for a list'
        : 'MongoDB has no stored defaults, and Prisma 8 fills only `now()` on DateTime fields';
  const consequence = defaultRemovalConsequence(owner, field);
  if (isGenerated || field.optional || field.list || isId) {
    return `. ${reason}. The Prisma 6 client fills this default today, so removing it also changes the Prisma 6 app: ${consequence}. Set the value in the application code that creates documents, then remove the default.`;
  }
  const holder = owner.kind === 'model' ? 'document' : `stored "${owner.name}" value`;
  const map = field.attributes.find((candidate) => candidate.name === 'map');
  const storedName = (map === undefined ? undefined : stringArgument(map)) ?? field.name;
  const mapped = mappedEnumDefault(attribute, field, ctx);
  if (mapped !== undefined) {
    return `. ${reason}. The Prisma 6 client fills this default today on create, so without it ${consequence}. It fails to read a ${holder} that lacks "${storedName}", with the default or without it. First write the stored value of the member, "${mapped}", into every ${holder} that lacks it, which also repairs those reads. Then set the value in the application code that creates documents, and only then remove the default.`;
  }
  return `. ${reason}. The Prisma 6 client fills this default today, on create and also when it reads a ${holder} that lacks "${storedName}". Without the default, that read fails, and ${consequence}. So first write the value into every ${holder} that lacks it, then set it in the application code that creates documents, and only then remove the default.`;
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
        collection =
          requireString(attribute, '@@', modelLabel, sourceId, diagnostics) ?? collection;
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
  if (ctx.refusedTypeNames.has(field.typeName)) {
    build.rejectedFields.add(field.name);
    return;
  }
  if (isIgnored) {
    build.ignoredFields.add(field.name);
    const unique = field.attributes.find((attribute) => attribute.name === 'unique');
    if (unique !== undefined) {
      diagnostics.push(
        ignoredFieldReferenced(
          symbol.name,
          [field.name],
          {
            kind: 'index',
            text: `@unique on field "${symbol.name}.${field.name}"`,
            isNeededByRelation: ctx.relationUniques.isNeeded(symbol.name, [field.name]),
          },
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
        storedName = requireString(attribute, '@', label, sourceId, diagnostics) ?? storedName;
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
  if (field.malformedType) {
    build.rejectedFields.add(field.name);
    return;
  }

  const owner: FieldOwner = { kind: 'model', name: symbol.name };
  const resolved = resolveFieldType(field, owner, nativeType, idSpan !== undefined, sourceId, ctx);
  if (resolved === undefined) {
    build.rejectedFields.add(field.name);
    return;
  }
  const codecId = resolved.type.kind === 'scalar' ? resolved.type.codecId : undefined;

  const isAutoId =
    idSpan !== undefined &&
    defaultAttribute !== undefined &&
    defaultKind(defaultAttribute) === 'auto';
  if (idSpan !== undefined) {
    const problem = prisma6IdProblem(field, storedName);
    if (problem !== undefined) {
      diagnostics.push(idInvalid(label, problem, sourceId, idSpan));
      return;
    }
  }
  build.fields.set(field.name, resolved);
  const generatedDefault = isAutoId ? undefined : defaultAttribute;

  const isDateTime = codecId === binding.scalarCodecIds.DateTime;
  if (updatedAt !== undefined && (!isDateTime || field.list)) {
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
  const defaultIsNow = generatedDefault !== undefined && defaultKind(generatedDefault) === 'now';
  if (generatedDefault !== undefined) {
    const unsupported = () =>
      defaultUnsupported(
        label,
        generatedDefault,
        owner,
        field,
        idSpan !== undefined,
        sourceId,
        ctx,
      );
    if (!defaultIsNow || !isDateTime) {
      diagnostics.push(unsupported());
      return;
    }
    ctx.words.set(refusalWordsKey('generatedList', symbol.name, field.name), unsupported);
  }
  const generator =
    updatedAt !== undefined || defaultIsNow
      ? dateTimeNowGenerator(ctx.generatorFunctions, binding.scalarCodecIds.DateTime)
      : undefined;
  const phases: ExecutionMutationDefaultPhases | undefined =
    generator === undefined
      ? undefined
      : updatedAt !== undefined
        ? { onCreate: generator, onUpdate: generator }
        : defaultIsNow
          ? { onCreate: generator }
          : undefined;
  if (phases !== undefined) build.generatedValues.set(field.name, phases);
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
    (attribute) => attribute.name === 'default' && defaultKind(attribute) === 'auto',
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
    : `${reason} Remove @ignore, which adds the field to the Prisma 6 client: every Prisma 6 create call must then pass "${field.name}", unless it has a default. If the id has another problem, fix that too.`;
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

/** The generator `now()` resolves to on the DateTime codec, which `@default(now())` and `@updatedAt` write. */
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
  readonly onDelete: Prisma6ReferentialAction | undefined;
  readonly onUpdate: Prisma6ReferentialAction | undefined;
}

function readRelationArguments(
  attribute: ResolvedAttribute,
  label: string,
  sourceId: string,
  diagnostics: Diagnostics,
): RelationArguments | undefined {
  let name: string | undefined;
  let fields: readonly string[] | undefined;
  let references: readonly string[] | undefined;
  const actions: { onDelete?: Prisma6ReferentialAction; onUpdate?: Prisma6ReferentialAction } = {};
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
        if (name === undefined) invalid('name must be a string. Write it in quotes', arg.span);
        break;
      }
      case 'fields':
        fields = identifierList(arg);
        if (fields === undefined)
          invalid(
            'fields must be a list of field names. Write it in brackets, as in fields: [authorId]',
            arg.span,
          );
        break;
      case 'references':
        references = identifierList(arg);
        if (references === undefined)
          invalid(
            'references must be a list of field names. Write it in brackets, as in references: [id]',
            arg.span,
          );
        break;
      case 'onDelete':
      case 'onUpdate': {
        const written =
          arg.expression === undefined
            ? undefined
            : IdentifierAst.cast(arg.expression.syntax)?.name();
        const action = referentialActionNamed(written);
        if (action === undefined) {
          invalid(
            `${key} must be Cascade, Restrict, NoAction or SetNull, the actions Prisma 6 accepts on MongoDB`,
            arg.span,
          );
        } else {
          actions[key] = action;
        }
        break;
      }
      case 'map':
        rejected = true;
        diagnostics.push(
          prisma6Diagnostic(
            'PSL.PRISMA6_MONGO_RELATION_MAP_UNSUPPORTED',
            `${label}: @relation argument "map" is not supported: it names a foreign key constraint, and MongoDB has none. Prisma 6 refuses it on MongoDB too. Remove "map".`,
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
  return rejected
    ? undefined
    : {
        name,
        fields,
        references,
        onDelete: actions.onDelete,
        onUpdate: actions.onUpdate,
      };
}

/** What uses an ignored field: an index (or `@unique`) Prisma 6 `db push` maintains, or a relation field of the Prisma 6 client. */
type IgnoredFieldUse =
  | { readonly kind: 'index'; readonly text: string; readonly isNeededByRelation: boolean }
  | {
      readonly kind: 'relation';
      /** The relation field that holds the key, and the one on the other model, as `"Model.field"`. */
      readonly fields: readonly string[];
    };

function ignoredFieldReferenced(
  modelName: string,
  fieldNames: readonly string[],
  usedBy: IgnoredFieldUse,
  sourceId: string,
  span: PslSpan,
): ContractSourceDiagnostic {
  const one = fieldNames.length === 1;
  const fields = fieldNames.map((name) => `"${modelName}.${name}"`).join(', ');
  const them = one ? 'it' : 'them';
  const user = usedBy.kind === 'index' ? usedBy.text : `relation field ${usedBy.fields[0]}`;
  const unignore = `Remove @ignore from ${fields}, which adds ${them} to the Prisma 6 client`;
  let edit: string;
  if (usedBy.kind === 'relation') {
    const [verb, removed] =
      usedBy.fields.length === 1
        ? ['remove relation field', usedBy.fields.join('')]
        : ['remove both relation fields,', `${usedBy.fields.join(' and ')},`];
    edit = `${unignore}, or ${verb} ${removed} which removes that relation from the Prisma 6 client.`;
  } else if (usedBy.isNeededByRelation) {
    edit = `${unignore}. Do not remove ${usedBy.text} alone: a relation needs it, and Prisma 6 refuses the relation without it.`;
  } else {
    edit = `${unignore}, or remove ${usedBy.text}, which makes Prisma 6 \`db push\` drop the index.`;
  }
  return prisma6Diagnostic(
    'PSL.PRISMA6_MONGO_IGNORED_FIELD_REFERENCED',
    `${one ? 'Field' : 'Fields'} ${fields} ${one ? 'is' : 'are'} marked @ignore, but ${user} uses ${them}. ${edit}`,
    sourceId,
    span,
  );
}

function uniqueFieldSets(model: ModelSymbol): readonly (readonly string[])[] {
  const ofFields = Object.values(model.fields)
    .filter((field) => field.attributes.some((attribute) => attribute.name === 'unique'))
    .map((field) => [field.name]);
  const ofModel = model.attributes
    .filter((attribute) => attribute.name === 'unique')
    .flatMap((attribute) => {
      const list = attribute.args.find((arg) => arg.kind === 'positional' || arg.name === 'fields');
      const names = list === undefined ? undefined : identifierList(list);
      return names === undefined || names.length === 0 ? [] : [names];
    });
  return [...ofFields, ...ofModel];
}

/** Why an optional relation over a required key is refused, and what each edit does to the Prisma 6 app. */
function optionalOverRequiredKey(
  label: string,
  field: FieldSymbol,
  keyNames: readonly string[],
  model: ModelSymbol,
  blockIdField: string | undefined,
  onDelete: Prisma6ReferentialAction | undefined,
): string {
  const keys = keyNames.map((name) => `"${name}"`).join(', ');
  const required = keyNames.length === 1 ? `its key ${keys} is` : `its key fields ${keys} are`;
  /** MongoDB's unique index takes null for a value, so only one document could be without it. */
  const isKeyUnique = uniqueFieldSets(model).some((fields) =>
    fields.every((name) => keyNames.includes(name)),
  );
  const canBeOptional = keyNames.filter((name) => {
    const key = model.fields[name];
    const isId =
      name === blockIdField || key?.attributes.some((attribute) => attribute.name === 'id');
    return key !== undefined && !key.list && !isId && !isKeyUnique;
  });
  const [only, ...others] = canBeOptional;
  const optionalKey =
    only === undefined
      ? ''
      : keyNames.length === 1 && onDelete === undefined
        ? ` Or add "?" to "${only}": the Prisma 6 client then types it as possibly null, and deleting a ${field.typeName} sets it to null in the ${model.name} documents that refer to it, where the delete failed before.`
        : ` Or add "?" to ${others.length === 0 ? `"${only}"` : `one of ${canBeOptional.map((name) => `"${name}"`).join(', ')}`}: the Prisma 6 client then types it as possibly null.`;
  return `${label} is optional, but ${required} required. Prisma 6 accepts this, and Prisma 8 does not. Remove "?" from "${field.name}": the Prisma 6 client then types the relation as never null, and a read that includes it fails for a ${model.name} whose ${field.typeName} is missing.${optionalKey}`;
}

function readRelationFields(
  build: ModelBuild,
  builds: ReadonlyMap<string, ModelBuild>,
  out: {
    readonly foreignKeys: MongoForeignKeyRelation[];
    readonly invalidFkPairings: InvalidFkPairing[];
    readonly backRelations: MongoBackRelationCandidate[];
    readonly words: RefusalWords;
  },
  diagnostics: Diagnostics,
  namespaceId: string,
): void {
  const { symbol, sourceId, sources } = build.located;
  for (const { field, relation } of build.relationFields) {
    const label = `Relation field "${symbol.name}.${field.name}"`;
    const reject = (): void => {
      out.invalidFkPairings.push({
        pairKey: fkRelationPairKey(symbol.name, field.typeName),
        relationName: relationNameOf(field) ?? UNNAMED_RELATION,
      });
    };
    const args =
      relation === undefined
        ? undefined
        : readRelationArguments(relation, label, sourceId, diagnostics);
    if (relation !== undefined && args === undefined) {
      reject();
      continue;
    }
    const target = builds.get(field.typeName);
    if (target === undefined) continue;
    const relationName = args?.name ?? UNNAMED_RELATION;
    const isEmptyList = (names: readonly string[] | undefined) => (names ?? []).length === 0;
    const hasKeys = field.list
      ? !isEmptyList(args?.fields) || !isEmptyList(args?.references)
      : args?.fields !== undefined || args?.references !== undefined;
    if (!hasKeys) {
      if (relation !== undefined && (args?.onDelete ?? args?.onUpdate) !== undefined) {
        diagnostics.push({
          code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
          message: `${label}: @relation onDelete and onUpdate belong on the relation field that has "fields" and "references". Prisma 6 refuses them here too. Move them to that field of "${field.typeName}".`,
          sourceId,
          span: relation.span,
        });
        reject();
        continue;
      }
      const keySide = oppositeField(target.located.symbol, symbol.name, field);
      if (keySide !== undefined && holdsKey(keySide)) {
        if (isIgnored(keySide)) continue;
        if (keySide.list) {
          diagnostics.push({
            code: 'PSL_ORPHANED_BACKRELATION',
            message: idListMissingMessage(symbol.name, field, keySide),
            sourceId,
            span: field.span,
          });
          continue;
        }
      }
      out.backRelations.push({
        modelName: symbol.name,
        field,
        targetModelName: field.typeName,
        relationName,
        cardinality: field.list ? '1:N' : '1:1',
        sources,
      });
      continue;
    }
    const opposite = oppositeField(target.located.symbol, symbol.name, field);
    const relationUse: IgnoredFieldUse = {
      kind: 'relation',
      fields: [
        `"${symbol.name}.${field.name}"`,
        ...(opposite === undefined ? [] : [`"${field.typeName}.${opposite.name}"`]),
      ],
    };
    const localNames = args?.fields ?? [];
    const targetNames = args?.references ?? [];
    const ignoredLocal = localNames.filter((name) => build.ignoredFields.has(name));
    if (ignoredLocal.length > 0) {
      diagnostics.push(
        ignoredFieldReferenced(
          symbol.name,
          ignoredLocal,
          relationUse,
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
          relationUse,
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
        message: `${label}: @relation fields and references must name the same number of scalar fields of "${symbol.name}" and "${field.typeName}". Prisma 6 refuses this too. For each field in fields, name the field it refers to in references.`,
        sourceId,
        span: relation?.span ?? field.span,
      });
      reject();
      continue;
    }
    const on = { localFields: localNames, targetFields: targetNames };
    const invalidJoin = (problem: string): void => {
      diagnostics.push({
        code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
        message: `${label}: ${problem}`,
        sourceId,
        span: relation?.span ?? field.span,
      });
      reject();
    };
    if (!field.list && joinsOverList(build, target, on)) {
      out.words.set(refusalWordsKey('relationJoin', symbol.name, field.name), () => ({
        code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
        message: `${label}: it is a single relation field, but it uses a list. Prisma 6 accepts this in a schema, but its client can neither connect nor include through it. Remove the relation from both models and keep the list as a plain field, or make it a many-to-many relation, in which each model has a list of ids and a list relation field.`,
        sourceId,
        span: relation?.span ?? field.span,
      }));
      build.relations.set(field.name, {
        to: crossRef(field.typeName, namespaceId),
        cardinality: 'N:1',
        nullable: field.optional,
        on,
      });
      reject();
      continue;
    }
    if (field.list) {
      if (args?.onDelete !== undefined || args?.onUpdate !== undefined) {
        invalidJoin(
          'a many-to-many relation takes no onDelete or onUpdate, and Prisma 6 refuses them here too. Remove them.',
        );
        continue;
      }
      const problem = idListProblem(build, target, on);
      if (problem !== undefined) {
        invalidJoin(problem);
        continue;
      }
      const mapped = localNames.find(
        (name) => symbol.fields[name]?.list && build.storedNames.get(name) !== name,
      );
      if (mapped !== undefined && (opposite === undefined || !isIgnored(opposite))) {
        diagnostics.push(
          prisma6Diagnostic(
            'PSL.PRISMA6_MONGO_MAPPED_ID_LIST_UNSUPPORTED',
            mappedIdListProblem({
              model: symbol.name,
              relation: field.name,
              idList: mapped,
              storedName: build.storedNames.get(mapped) ?? mapped,
            }),
            sourceId,
            symbol.fields[mapped]?.span ?? field.span,
          ),
        );
        reject();
        continue;
      }
      build.relations.set(field.name, {
        to: crossRef(field.typeName, namespaceId),
        cardinality: '1:N',
        on,
      });
      continue;
    }
    const differing = localNames.findIndex(
      (name, position) =>
        symbol.fields[name]?.typeName !==
        target.located.symbol.fields[targetNames[position] ?? '']?.typeName,
    );
    if (differing >= 0) {
      const local = localNames[differing] ?? '';
      const referenced = targetNames[differing] ?? '';
      invalidJoin(
        `"${symbol.name}.${local}" is ${withArticle(symbol.fields[local]?.typeName ?? '')} and "${field.typeName}.${referenced}" is ${withArticle(target.located.symbol.fields[referenced]?.typeName ?? '')}. Prisma 6 refuses a relation between two types too. Give the key the type of the field it refers to.`,
      );
      continue;
    }
    out.words.set(refusalWordsKey('relationNullability', symbol.name, field.name), () => ({
      code: 'PSL_RELATION_NULLABILITY_MISMATCH',
      message: field.optional
        ? optionalOverRequiredKey(
            label,
            field,
            localNames,
            symbol,
            build.blockId?.fieldName,
            args?.onDelete,
          )
        : `${label} is required but a field in @relation(fields: [...]) is optional. Prisma 6 refuses this too. Add "?" to "${field.name}" or make those fields required.`,
      sourceId,
      span: field.span,
    }));
    build.relations.set(field.name, {
      to: crossRef(field.typeName, namespaceId),
      cardinality: 'N:1',
      nullable: field.optional,
      on,
    });
    out.foreignKeys.push({
      declaringModel: symbol.name,
      targetModel: field.typeName,
      relationName,
      ...on,
    });
  }
}

function joinsOverList(
  build: ModelBuild,
  target: ModelBuild,
  on: { readonly localFields: readonly string[]; readonly targetFields: readonly string[] },
): boolean {
  return (
    on.localFields.some((name) => build.located.symbol.fields[name]?.list) ||
    on.targetFields.some((name) => target.located.symbol.fields[name]?.list)
  );
}

function writtenType(field: FieldSymbol | undefined, isList = field?.list): string {
  const native = field?.attributes.find(({ name }) => name.startsWith('db.'));
  return `${field?.typeName}${isList ? '[]' : ''}${native === undefined ? '' : ` @${native.name}`}`;
}

/** What is wrong with a list relation's keys. Prisma 6 requires one list of ids in `fields`, with the type of the other model's id, and that id in `references`. */
function idListProblem(
  build: ModelBuild,
  target: ModelBuild,
  on: { readonly localFields: readonly string[]; readonly targetFields: readonly string[] },
): string | undefined {
  const { name: model, fields } = build.located.symbol;
  const { name: targetModel, fields: targetFields } = target.located.symbol;
  const [local = '', ...otherLocals] = on.localFields;
  const [referenced = ''] = on.targetFields;
  if (otherLocals.length > 0) {
    return `a many-to-many relation has one field in "fields", the list of ids, and one in "references", the @id of "${targetModel}". Prisma 6 refuses more too. Remove the others.`;
  }
  if (!fields[local]?.list) {
    return `"fields" names "${model}.${local}", which is not a list of ids. Prisma 6 refuses this too. If "${model}" stores the ids of its "${targetModel}" documents, name that list in "fields". If "${targetModel}" stores the key, remove "fields" and "references" here.`;
  }
  if (target.storedNames.get(referenced) !== DOCUMENT_ID) {
    const idName = [...target.storedNames].find(([, stored]) => stored === DOCUMENT_ID)?.[0];
    return `"references" names "${targetModel}.${referenced}", but a many-to-many relation must refer to the @id of "${targetModel}". Prisma 6 refuses this too. Write "references: [${idName ?? 'id'}]", and keep the ids of the "${targetModel}" documents in "${local}".`;
  }
  if (!isDeepStrictEqual(build.fields.get(local)?.type, target.fields.get(referenced)?.type)) {
    const id = targetFields[referenced];
    return `"${model}.${local}" is ${writtenType(fields[local])}, but "${targetModel}.${referenced}" is ${writtenType(id)}. Prisma 6 refuses this too. Give the list the type of the id: "${local} ${writtenType(id, true)}".`;
  }
  return undefined;
}

/**
 * Removes from `builds` each to-one relation whose fields MongoDB can never match, together with its opposite relation fields, and returns what it removed. These relations work in the Prisma 6 client, which converts the key to the type of the id.
 */
function leaveOutRelationsThatNeverMatch(
  builds: ReadonlyMap<string, ModelBuild>,
  lookups: TypeLookups,
): LeftOutRelation[] {
  const leftOut: LeftOutRelation[] = [];
  for (const [modelName, build] of builds) {
    for (const [fieldName, relation] of build.relations) {
      const target = builds.get(relation.to.model);
      const symbol = build.located.symbol.fields[fieldName];
      if (relation.cardinality !== 'N:1' || target === undefined || symbol === undefined) continue;
      if (joinsOverList(build, target, relation.on)) continue;
      const { localFields, targetFields } = relation.on;
      const fieldPairs = localFields.flatMap((local, position) => {
        const targetName = targetFields[position];
        const localField = build.fields.get(local);
        const targetField = targetName === undefined ? undefined : target.fields.get(targetName);
        return targetName === undefined || localField === undefined || targetField === undefined
          ? []
          : [
              {
                local,
                target: targetName,
                localOptional: localField.nullable,
                targetOptional: targetField.nullable,
                mismatch: joinTypeMismatchOf(localField, targetField, lookups),
              },
            ];
      });
      if (fieldPairs.every(({ mismatch }) => mismatch === undefined)) continue;
      const relationName = relationNameOf(symbol);
      const backRelations = [...target.relations].filter(([backField, candidate]) => {
        const back = target.located.symbol.fields[backField];
        return (
          candidate.cardinality !== 'N:1' &&
          candidate.to.model === modelName &&
          back !== undefined &&
          relationNameOf(back) === relationName &&
          isDeepStrictEqual(candidate.on, { localFields: targetFields, targetFields: localFields })
        );
      });
      const opposite = oppositeField(target.located.symbol, modelName, symbol);
      build.relations.delete(fieldName);
      for (const [backField] of backRelations) target.relations.delete(backField);
      leftOut.push({
        model: modelName,
        field: fieldName,
        collection: build.collection,
        targetModel: relation.to.model,
        targetCollection: target.collection,
        fieldPairs,
        backRelations: backRelations.map(([backField, { cardinality }]) => ({
          field: backField,
          list: cardinality === '1:N',
        })),
        ignoredInPrisma6:
          backRelations.length === 0 && opposite !== undefined && isIgnored(opposite),
        sourceId: build.located.sourceId,
        span: symbol.span,
      });
    }
  }
  return leftOut;
}

/** The relation fields over a list of ids. One marked `@ignore` is not among them: the Prisma 6 client then has neither side of the relation. */
function readIdListRelations(builds: Iterable<ModelBuild>): IdListRelation[] {
  return [...builds].flatMap((build) =>
    build.relationFields.flatMap(({ field, relation }): IdListRelation[] => {
      const { symbol, sourceId } = build.located;
      const idList = build.relations.get(field.name)?.on.localFields[0];
      if (relation === undefined || idList === undefined || !symbol.fields[idList]?.list) return [];
      return [
        {
          model: symbol.name,
          field: field.name,
          targetModel: field.typeName,
          relationName: stringArgument(relation),
          idList,
          sourceId,
          span: field.span,
        },
      ];
    }),
  );
}

/** The referential actions of every relation field that has `fields` and `references`. Pass all models, those marked `@@ignore` included: the contract leaves out ignored models and fields, but the Prisma 6 client still applies their actions, and a cascade can pass through an ignored model to others. */
function relationsWithActions(models: readonly Located<ModelSymbol>[]): RelationWithActions[] {
  const modelNamed = new Map(models.map(({ symbol }) => [symbol.name, symbol]));
  const relations: RelationWithActions[] = [];
  for (const { symbol, sourceId } of models) {
    for (const field of Object.values(symbol.fields)) {
      const target = modelNamed.get(field.typeName);
      const relation = field.attributes.find((attribute) => attribute.name === 'relation');
      if (target === undefined || relation === undefined || field.list) continue;
      const args = readRelationArguments(relation, `${symbol.name}.${field.name}`, sourceId, []);
      if (args?.fields === undefined || args.references === undefined) continue;
      const changeableReferences = args.references.filter((name) =>
        valueCanChange(target.fields[name]),
      );
      relations.push({
        declaringModel: symbol.name,
        fieldName: field.name,
        targetModel: target.name,
        changeableReferences,
        actions: actionsInEffect({
          onDelete: args.onDelete,
          onUpdate: args.onUpdate,
          isEveryKeyFieldOptional: args.fields.every(
            (name) => symbol.fields[name]?.optional === true,
          ),
          changeableReferences,
        }),
        sourceId,
        span: field.span,
      });
    }
  }
  return relations;
}

function valueCanChange(field: FieldSymbol | undefined): boolean {
  if (field === undefined) return false;
  const map = field.attributes.find((attribute) => attribute.name === 'map');
  return ((map === undefined ? undefined : stringArgument(map)) ?? field.name) !== '_id';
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
  { diagnostics, relationUniques }: TypeContext,
): (IndexSite & { readonly index: IndexNode })[] {
  const { symbol, sourceId } = build.located;
  const indexes: (IndexSite & { readonly index: IndexNode })[] = [];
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
      isNeededByRelation:
        attribute.kind === 'unique' && relationUniques.isNeeded(symbol.name, names),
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
        message: `Index on model "${symbol.name}" references unknown field "${unknown}". Prisma 6 refuses this too. Correct the name. For a relation field, list its key fields instead.`,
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

function mergedSources(documents: readonly Prisma6Document[]): PslSources {
  const [first, ...rest] = documents.map((document) => document.sources);
  if (first === undefined) throw new InvariantError('A Prisma 6 schema has at least one document');
  return first.merge(...rest);
}
