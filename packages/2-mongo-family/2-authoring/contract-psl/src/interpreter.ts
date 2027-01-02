import type {
  ContractSourceDiagnostic,
  ContractSourceDiagnostics,
} from '@internal/config/config-types';
import type {
  Contract,
  ContractField,
  ContractReferenceRelation,
  ExecutionMutationDefaultPhases,
  ExecutionMutationDefaultValue,
  ValueSetRef,
} from '@internal/contract/types';
import { type EnumTypeHandle, resolveToOneRelationNullable } from '@internal/contract-authoring';
import type {
  AuthoringContributions,
  AuthoringEntityContext,
  DataTypeSupport,
  ParsedPslExtensionBlock,
  WrittenValue,
} from '@internal/framework-components/authoring';
import {
  instantiateAuthoringEntityType,
  isAuthoringEntityTypeDescriptor,
} from '@internal/framework-components/authoring';
import type { CodecLookupWithDescriptors } from '@internal/framework-components/codec';
import type {
  ExtensionPackRef,
  GeneratorFunctionRegistry,
  TargetPackRef,
} from '@internal/framework-components/components';
import type { ControlMutationDefaultRegistry } from '@internal/framework-components/control';
import {
  DOCUMENT_ID,
  type MongoIndexKeyDirection,
  type MongoIndexOptionsInput,
} from '@internal/mongo-contract';
import {
  type BuildRefusal,
  buildMongoContractFromDefinition,
  type ContractDefinition,
  type FieldNode,
  type IndexNode,
  type ModelNode,
  mergeRedundantIndexes,
  nameIndexes,
  type RelationJoinProblem,
  type RelationNode,
  type RemovedIndex,
  type ValueObjectNode,
} from '@internal/mongo-contract-ts/contract-builder';
import type {
  AttributeSpecContext,
  Binder,
  BlockSymbol,
  CompositeTypeSymbol,
  FieldAttributeSpecContext,
  FieldSymbol,
  InferAttr,
  ModelSymbol,
  NamespaceSymbol,
  ParsedWrittenScalar,
  PslSpan,
  Resolution,
  ResolvedAttribute,
  SymbolTable,
} from '@internal/psl-parser';
import {
  contributedTypeOf,
  createPslDiagnosticCollector,
  type DiagnosticSource,
  diagnosticSource,
  interpretExtensionBlocks,
  isContributedTypeChoice,
  nodePslSpan,
  type PslDiagnosticCollector,
  refuseRepeatedTypeAliasAttributes,
  typeAttributeSpecContextOfField,
  typeReferenceNode,
} from '@internal/psl-parser';
import {
  claimedBlockKeywords,
  enumMemberAttributeDiagnostics,
  fkRelationPairKey,
  type InvalidFkPairing,
  isBareTypeConstructor,
  reportTypeConstructorNotCalled,
  unsupportedBlockDiagnostic,
} from '@internal/psl-parser/interpret';
import {
  ArrayLiteralAst,
  type DocumentAst,
  FunctionCallAst,
  IdentifierAst,
  type ModelAttributeAst,
  PathExprAst,
  type PslSources,
  StringLiteralExprAst,
  type SyntaxNode,
} from '@internal/psl-parser/syntax';
import { assertDefined, invariant } from '@internal/utils/assertions';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import { type DeprecatedTypeNameWarner, deprecatedTypeNameWarner } from './deprecated-type-names';
import {
  interpretFieldAttribute,
  interpretModelAttribute,
  mongoAttributeSpecs,
  type RelationFieldOutput,
} from './mongo-attribute-specs';
import {
  type MongoBackRelationCandidate,
  type MongoForeignKeyRelation,
  pairMongoBackRelations,
} from './pair-back-relations';
import { defaultCollectionName, getAttribute } from './psl-helpers';
import {
  type EnumSite,
  type FieldSite,
  fieldSiteKey,
  type IndexSite,
  type ModelSites,
  refusalDiagnostic,
  relationJoinWording,
  type SchemaSites,
  type Site,
} from './refusal-diagnostics';
import {
  lowerGeneratorAttribute,
  type ResolvedTypeAlias,
  type ResolvedTypeAliases,
  resolveMongoTypeAliases,
  scalarTypeOfChoice,
  scalarTypeOfConstructor,
} from './type-aliases';

export interface InterpretPslDocumentToMongoContractInput {
  readonly documents: readonly DocumentAst[];
  readonly symbolTable: SymbolTable;
  readonly sources: PslSources;
  readonly binder: Binder;
  /** The target and extension packs of the stack, which the contract records. */
  readonly target: TargetPackRef<'mongo', string>;
  readonly extensionPacks?: Readonly<Record<string, ExtensionPackRef<string, string>>>;
  readonly defaultFunctionRegistry: ControlMutationDefaultRegistry;
  /** The stack's generator functions, which `@onCreate(fn())` and `@onUpdate(fn())` resolve through. */
  readonly generatorFunctions: GeneratorFunctionRegistry;
  readonly dataTypes: DataTypeSupport;
  readonly codecLookup: CodecLookupWithDescriptors;
  readonly seedDiagnostics?: readonly ContractSourceDiagnostic[];
  readonly authoringContributions?: AuthoringContributions;
  /** The target's default codec ids for an `enum` block that omits `@@type`. */
  readonly enumInferenceCodecs?: { readonly text: string; readonly int: string };
  /** Receives a warning for each field, value object member or type alias typed with a deprecated scalar name. */
  readonly reportWarning?: (diagnostic: ContractSourceDiagnostic) => void;
}

interface ScalarNames {
  readonly warnDeprecated: DeprecatedTypeNameWarner;
}

/** What resolving a field's type reports to. */
interface FieldResolutionContext {
  readonly sources: PslSources;
  readonly diagnostics: PslDiagnosticCollector;
  readonly dataTypes: DataTypeSupport;
}

/**
 * Mongo's PSL surface binds the database from the connection string, so every
 * explicit namespace block is invalid, including `namespace unbound { … }`.
 */
function validateNamespaceBlocksForMongoTarget(input: {
  readonly namespaces: readonly NamespaceSymbol[];
  readonly sources: PslSources;
  readonly binder: Binder;
  readonly diagnostics: PslDiagnosticCollector;
}): void {
  for (const namespace of input.namespaces) {
    for (const { node, span } of namespace.declarations) {
      input.diagnostics.push({
        code: 'PSL_UNSUPPORTED_NAMESPACE_BLOCK',
        message: `Mongo does not support \`namespace ${node.name()?.name() ?? namespace.name} { … }\` blocks (the database is bound by the connection string; declare models at the document top level instead).`,
        ...diagnosticSource(input.sources, node.syntax).at(span),
      });
    }
  }
}

function resolvePhysicalNames(input: {
  readonly model: ModelSymbol;
  readonly physicalNames: Map<ModelSymbol | FieldSymbol, string>;
  readonly specContext: AttributeSpecContext;
  readonly sources: PslSources;
  readonly binder: Binder;
  readonly diagnostics: PslDiagnosticCollector;
}): void {
  const { model, physicalNames, specContext, sources, binder, diagnostics } = input;
  const modelMap = model.attributes.find((attr) => attr.name === 'map');
  const collectionName = modelMap
    ? interpretModelAttribute({
        symbols: specContext.symbols,
        node: modelMap.node,
        spec: mongoAttributeSpecs.model.map(specContext),
        model,
        sources,
        binder,
        diagnostics,
      })?.name
    : undefined;
  physicalNames.set(model, collectionName ?? defaultCollectionName(model.name));
  for (const field of Object.values(model.fields)) {
    const fieldMap = field.attributes.find((attr) => attr.name === 'map');
    const mapped = fieldMap
      ? interpretFieldAttribute({
          symbols: specContext.symbols,
          node: fieldMap.node,
          spec: mongoAttributeSpecs.field.map({
            ...specContext,
            field,
            typeResolution: fieldTypeResolution(field, binder),
            contributedType: contributedTypeOf(
              fieldTypeResolution(field, binder),
              binder,
              field.typeConstructor,
            ),
          }),
          model,
          field,
          sources,
          binder,
          diagnostics,
        })?.name
      : undefined;
    physicalNames.set(field, mapped ?? field.name);
  }
}

function physicalName(
  physicalNames: ReadonlyMap<ModelSymbol | FieldSymbol, string>,
  symbol: ModelSymbol | FieldSymbol | undefined,
): string {
  assertDefined(symbol, 'Physical names require a bound declaration');
  const name = physicalNames.get(symbol);
  assertDefined(name, 'Physical names must be populated before lowering');
  return name;
}

/**
 * The `@@discriminator` and `@@base` attributes already reported: one that failed to parse, by its model, and the base a `@@base` that failed to parse names, as written. No orphan diagnostic is added for them.
 */
interface ReportedPolymorphism {
  readonly discriminators: Set<string>;
  readonly baseTargets: Set<string>;
}

interface PolymorphismDeclarations {
  readonly discriminators: ReadonlyMap<ModelSymbol, Site & { readonly fieldName: string }>;
  readonly bases: ReadonlyMap<
    ModelSymbol,
    Site & {
      readonly base: ModelSymbol;
      readonly written: WrittenValue;
      readonly valueSpan: PslSpan;
    }
  >;
  readonly reported: ReportedPolymorphism;
}

/** A `@@base` value as it is written; the grammar reads only a quoted string there. */
function writtenBaseValue(written: ParsedWrittenScalar): WrittenValue {
  if (written.written === undefined) {
    throw new InvariantError('A @@base value is a quoted string, never a tagged literal.');
  }
  return written.written;
}

function collectPolymorphismDeclarations(input: {
  readonly models: readonly ModelSymbol[];
  readonly specContextFor: (model: ModelSymbol) => AttributeSpecContext;
  readonly sources: PslSources;
  readonly binder: Binder;
  readonly diagnostics: PslDiagnosticCollector;
}): PolymorphismDeclarations {
  const { sources, binder, diagnostics } = input;
  const discriminators = new Map<ModelSymbol, Site & { readonly fieldName: string }>();
  const bases = new Map<
    ModelSymbol,
    Site & {
      readonly base: ModelSymbol;
      readonly written: WrittenValue;
      readonly valueSpan: PslSpan;
    }
  >();
  const reported: ReportedPolymorphism = { discriminators: new Set(), baseTargets: new Set() };

  for (const model of input.models) {
    const specContext = input.specContextFor(model);
    const discNode = model.attributes.find((attr) => attr.name === 'discriminator')?.node;
    if (discNode) {
      const parsed = interpretModelAttribute({
        symbols: specContext.symbols,
        node: discNode,
        spec: mongoAttributeSpecs.model.discriminator(specContext),
        model,
        sources,
        binder,
        diagnostics,
      });
      if (parsed) {
        discriminators.set(model, {
          fieldName: parsed.field,
          source: diagnosticSource(sources, discNode.syntax),
          span: nodePslSpan(discNode.syntax, sources),
        });
      } else {
        reported.discriminators.add(model.name);
      }
    }
    const baseAttribute = model.attributes.find((attr) => attr.name === 'base');
    const baseNode = baseAttribute?.node;
    if (baseNode) {
      const parsed = interpretModelAttribute({
        symbols: specContext.symbols,
        node: baseNode,
        spec: mongoAttributeSpecs.model.base(),
        model,
        sources,
        binder,
        diagnostics,
      });
      if (parsed) {
        bases.set(model, {
          base: parsed.base.declaration,
          written: writtenBaseValue(parsed.value),
          valueSpan: parsed.value.span,
          source: diagnosticSource(sources, baseNode.syntax),
          span: nodePslSpan(baseNode.syntax, sources),
        });
      } else {
        const target = baseAttribute?.args[0]?.value;
        if (target !== undefined) reported.baseTargets.add(target);
      }
    }
  }
  return { discriminators, bases, reported };
}

type ParsedIndexField =
  | {
      readonly kind: 'field';
      readonly name: string;
      readonly direction?: 1 | -1;
    }
  | {
      readonly kind: 'wildcard';
      readonly scope?: string;
    };

function normalizeIndexField(element: NormalIndexArgs['fields'][number]): ParsedIndexField {
  if (typeof element === 'string') {
    return { kind: 'field', name: element };
  }
  if (element.fn === 'wildcard') {
    const scope = element.args['scope'];
    return typeof scope === 'string' ? { kind: 'wildcard', scope } : { kind: 'wildcard' };
  }
  const field = element.args['field'];
  invariant(typeof field === 'string', 'The sort function spec requires a field reference');
  return {
    kind: 'field',
    name: field,
    direction: element.args['direction'] === 'Desc' ? -1 : 1,
  };
}

interface SpecCollationArgs {
  readonly collationLocale?: string;
  readonly collationStrength?: number;
  readonly collationCaseLevel?: boolean;
  readonly collationCaseFirst?: string;
  readonly collationNumericOrdering?: boolean;
  readonly collationAlternate?: string;
  readonly collationMaxVariable?: string;
  readonly collationBackwards?: boolean;
  readonly collationNormalization?: boolean;
}

/** The collation the index arguments name, or undefined when they name none. A collation without `collationLocale` is passed on for the builder to refuse. */
function buildCollationFromSpec(args: SpecCollationArgs): Record<string, unknown> | undefined {
  const collation: Record<string, unknown> = {
    ...ifDefined('locale', args.collationLocale),
    ...ifDefined('strength', args.collationStrength),
    ...ifDefined('caseLevel', args.collationCaseLevel),
    ...ifDefined('caseFirst', args.collationCaseFirst),
    ...ifDefined('numericOrdering', args.collationNumericOrdering),
    ...ifDefined('alternate', args.collationAlternate),
    ...ifDefined('maxVariable', args.collationMaxVariable),
    ...ifDefined('backwards', args.collationBackwards),
    ...ifDefined('normalization', args.collationNormalization),
  };
  return Object.keys(collation).length === 0 ? undefined : collation;
}

type NormalIndexArgs = InferAttr<ReturnType<typeof mongoAttributeSpecs.model.index>>;
type TextIndexArgs = InferAttr<ReturnType<typeof mongoAttributeSpecs.model.textIndex>>;

interface IndexBuildContext {
  readonly source: DiagnosticSource;
  readonly span: PslSpan;
  readonly diagnostics: PslDiagnosticCollector;
}

interface ResolvedIndexKeys {
  readonly fields: Record<string, MongoIndexKeyDirection>;
  readonly hasWildcard: boolean;
}

/** The index keys by field name, as the builder takes them: a wildcard is `$**` or `<field>.$**`. */
function resolveIndexKeys(
  parsedFields: readonly ParsedIndexField[],
  defaultDirection: MongoIndexKeyDirection,
  ctx: IndexBuildContext,
): ResolvedIndexKeys | undefined {
  const wildcardCount = parsedFields.filter((field) => field.kind === 'wildcard').length;
  if (wildcardCount > 1) {
    ctx.diagnostics.push({
      code: 'PSL_INVALID_INDEX',
      message: 'An index can contain at most one wildcard() field',
      ...ctx.source.at(ctx.span),
    });
    return undefined;
  }
  const fields: Record<string, MongoIndexKeyDirection> = {};
  for (const field of parsedFields) {
    if (field.kind === 'wildcard') {
      fields[field.scope === undefined ? '$**' : `${field.scope}.$**`] = defaultDirection;
    } else {
      fields[field.name] = field.direction ?? defaultDirection;
    }
  }
  return { fields, hasWildcard: wildcardCount === 1 };
}

function buildProjection(
  include: readonly string[] | undefined,
  exclude: readonly string[] | undefined,
  hasWildcard: boolean,
  ctx: IndexBuildContext,
): Record<string, 0 | 1> | null | undefined {
  if (include !== undefined && exclude !== undefined) {
    ctx.diagnostics.push({
      code: 'PSL_INVALID_INDEX',
      message: 'Cannot specify both include and exclude on the same index',
      ...ctx.source.at(ctx.span),
    });
    return null;
  }
  const fields = include ?? exclude;
  if (fields === undefined || (fields.length === 0 && hasWildcard)) return undefined;
  if (fields.includes('__proto__')) {
    ctx.diagnostics.push({
      code: 'PSL_INVALID_INDEX',
      message:
        'A wildcard index cannot include or exclude the path "__proto__", which JavaScript reads as the prototype of an object rather than as a key',
      ...ctx.source.at(ctx.span),
    });
    return null;
  }
  const value = include === undefined ? 0 : 1;
  return Object.fromEntries(fields.map((field) => [field, value]));
}

/** Index options as the attribute specs read them, which are the values MongoDB takes. */
function indexOptions(options: Record<string, unknown>): MongoIndexOptionsInput {
  return blindCast<
    MongoIndexOptionsInput,
    'the index attribute specs read each option as the value MongoDB takes for it'
  >(options);
}

function buildNormalIndex(
  parsed: NormalIndexArgs,
  unique: boolean,
  ctx: IndexBuildContext,
): IndexNode | undefined {
  const parsedFields = parsed.fields.map(normalizeIndexField);
  if (parsedFields.length === 0) return undefined;
  const resolved = resolveIndexKeys(parsedFields, parsed.type ?? 1, ctx);
  if (!resolved) return undefined;
  const wildcardProjection = buildProjection(
    parsed.include,
    parsed.exclude,
    resolved.hasWildcard,
    ctx,
  );
  if (wildcardProjection === null) return undefined;
  const collation = buildCollationFromSpec(parsed);
  return {
    fields: resolved.fields,
    options: indexOptions({
      ...ifDefined('name', parsed.map),
      ...(unique && { unique: true }),
      ...ifDefined('sparse', parsed.sparse),
      ...ifDefined('expireAfterSeconds', parsed.expireAfterSeconds),
      ...ifDefined('partialFilterExpression', parsed.filter),
      ...ifDefined('wildcardProjection', wildcardProjection),
      ...ifDefined('collation', collation),
      ...ifDefined('default_language', parsed.default_language),
      ...ifDefined('language_override', parsed.languageOverride),
    }),
  };
}

function buildTextIndex(parsed: TextIndexArgs, ctx: IndexBuildContext): IndexNode | undefined {
  const parsedFields = parsed.fields.map(normalizeIndexField);
  if (parsedFields.length === 0) return undefined;
  const resolved = resolveIndexKeys(parsedFields, 'text', ctx);
  if (!resolved) return undefined;
  if (resolved.hasWildcard) {
    ctx.diagnostics.push({
      code: 'PSL_INVALID_INDEX',
      message: 'wildcard() fields cannot be combined with type: hashed/2dsphere/2d or @@textIndex',
      ...ctx.source.at(ctx.span),
    });
    return undefined;
  }
  const collation = buildCollationFromSpec(parsed);
  return {
    fields: resolved.fields,
    options: indexOptions({
      ...ifDefined('name', parsed.map),
      ...ifDefined('partialFilterExpression', parsed.filter),
      ...ifDefined('collation', collation),
      ...ifDefined('weights', parsed.weights),
      ...ifDefined('default_language', parsed.language),
      ...ifDefined('language_override', parsed.languageOverride),
    }),
  };
}

function nestedIndexPath(
  node: ModelAttributeAst,
): { readonly path: readonly string[]; readonly syntax: SyntaxNode } | undefined {
  for (const arg of node.argList()?.args() ?? []) {
    const name = arg.name()?.name();
    const list = arg.value();
    if ((name !== undefined && name !== 'fields') || !(list instanceof ArrayLiteralAst)) continue;
    for (const element of list.elements()) {
      const field =
        element instanceof FunctionCallAst && element.name()?.identifier()?.token()?.text === 'sort'
          ? [...element.args()][0]?.value()
          : element;
      const path = field instanceof PathExprAst ? field.path() : [];
      if (field instanceof PathExprAst && path.length > 1) return { path, syntax: field.syntax };
    }
  }
  return undefined;
}

function nestedIndexPathMessage(
  path: readonly string[],
  pslModel: ModelSymbol,
  binder: Binder,
): string {
  const [root = ''] = path;
  const label = `Index field "${path.join('.')}" on model "${pslModel.name}"`;
  const rootField = Object.hasOwn(pslModel.fields, root) ? pslModel.fields[root] : undefined;
  return rootField !== undefined && fieldTypeResolution(rootField, binder)?.kind === 'compositeType'
    ? `${label} is a path into a composite type; indexes on fields of a composite type are not supported yet. Index a top-level field of "${pslModel.name}" or remove the index.`
    : `${label} is a dotted path, but "${root}" is not a field of "${pslModel.name}" whose type is a composite type, so the path names no field. List fields of "${pslModel.name}" by name.`;
}

/**
 * A model's indexes as the schema writes them, with where each is written: a field's `@unique` first, then `@@index`, `@@unique` and `@@textIndex` in the order the model lists them.
 */
function collectIndexes(
  pslModel: ModelSymbol,
  specContext: AttributeSpecContext,
  sources: PslSources,
  binder: Binder,
  diagnostics: PslDiagnosticCollector,
): IndexSite[] {
  const indexes: IndexSite[] = [];
  for (const field of Object.values(pslModel.fields)) {
    if (fieldTypeResolution(field, binder)?.kind === 'model') continue;
    const uniqueAttribute = field.attributes.find((attr) => attr.name === 'unique');
    const uniqueNode = uniqueAttribute?.node;
    if (!uniqueAttribute || !uniqueNode) continue;
    const unique = interpretFieldAttribute({
      symbols: specContext.symbols,
      node: uniqueNode,
      spec: mongoAttributeSpecs.field.unique({
        ...specContext,
        field,
        typeResolution: fieldTypeResolution(field, binder),
        contributedType: contributedTypeOf(
          fieldTypeResolution(field, binder),
          binder,
          field.typeConstructor,
        ),
      }),
      model: pslModel,
      field,
      sources,
      binder,
      diagnostics,
    });
    if (unique === undefined) continue;
    const source = diagnosticSource(sources, uniqueNode.syntax);
    const span = nodePslSpan(uniqueNode.syntax, sources);
    if (unique.map === '') {
      reportEmptyIndexMap(diagnostics, source, span);
      continue;
    }
    indexes.push({
      index: {
        fields: { [field.name]: 1 },
        options: { unique: true, ...ifDefined('name', unique.map) },
      },
      source,
      span,
      label: `${attributeText('@', uniqueAttribute)} on field "${pslModel.name}.${field.name}"`,
    });
  }

  for (const attr of pslModel.attributes) {
    if (attr.name !== 'index' && attr.name !== 'unique' && attr.name !== 'textIndex') continue;
    const node = attr.node;
    const source = diagnosticSource(sources, node.syntax);
    const ctx: IndexBuildContext = { source, span: attr.span, diagnostics };

    const nested = nestedIndexPath(node);
    if (nested !== undefined) {
      diagnostics.push({
        code: 'PSL_INVALID_INDEX',
        message: nestedIndexPathMessage(nested.path, pslModel, binder),
        ...source.at(nodePslSpan(nested.syntax, sources)),
      });
      continue;
    }

    let index: IndexNode | undefined;
    if (attr.name === 'textIndex') {
      const parsed = interpretModelAttribute({
        symbols: specContext.symbols,
        node,
        spec: mongoAttributeSpecs.model.textIndex(specContext),
        model: pslModel,
        sources,
        binder,
        diagnostics,
      });
      if (!parsed || parsed.fields.length === 0) continue;
      index = buildTextIndex(parsed, ctx);
    } else {
      const unique = attr.name === 'unique';
      const parsed = interpretModelAttribute({
        symbols: specContext.symbols,
        node,
        spec: unique
          ? mongoAttributeSpecs.model.unique(specContext)
          : mongoAttributeSpecs.model.index(specContext),
        model: pslModel,
        sources,
        binder,
        diagnostics,
      });
      if (!parsed) continue;
      index = buildNormalIndex(parsed, unique, ctx);
    }
    if (index === undefined) continue;
    if (index.options?.name === '') {
      reportEmptyIndexMap(diagnostics, source, attr.span);
      continue;
    }
    indexes.push({
      index,
      source,
      span: attr.span,
      label: `${attributeText('@@', attr)} on model "${pslModel.name}"`,
    });
  }
  return indexes;
}

/** An attribute as the schema writes it, with its arguments as written. */
function attributeText(prefix: '@' | '@@', attribute: ResolvedAttribute): string {
  if (attribute.args.length === 0) return `${prefix}${attribute.name}`;
  const args = attribute.args.map((arg) =>
    arg.kind === 'named' ? `${arg.name}: ${arg.value}` : arg.value,
  );
  return `${prefix}${attribute.name}(${args.join(', ')})`;
}

function reportEmptyIndexMap(
  diagnostics: PslDiagnosticCollector,
  source: DiagnosticSource,
  span: PslSpan,
): void {
  diagnostics.push({
    code: 'PSL_INVALID_INDEX',
    message: 'The `map` argument of an index cannot be an empty string.',
    ...source.at(span),
  });
}

function fieldTypeResolution(field: FieldSymbol, binder: Binder): Resolution | undefined {
  const node = typeReferenceNode(field);
  return node === undefined ? undefined : binder.symbolForNode(node);
}

const GENERATOR_PHASES = ['onCreate', 'onUpdate'] as const;

interface LoweredGeneratorAttributes {
  /** The generators the attributes resolve to; undefined when the field has none or one is refused. */
  readonly values: ExecutionMutationDefaultPhases | undefined;
  readonly sites: FieldSite['generatorAttributes'];
}

/**
 * The generators a field's `@onCreate(fn())` and `@onUpdate(fn())` resolve to, and where each attribute is written. An attribute written twice, or one whose call is refused, is reported here.
 */
function lowerGeneratorAttributes(input: {
  readonly field: FieldSymbol;
  readonly modelName: string;
  readonly resolved: ResolvedNonRelationField;
  readonly specContext: FieldAttributeSpecContext;
  readonly generatorFunctions: GeneratorFunctionRegistry;
  readonly sources: PslSources;
  readonly binder: Binder;
  readonly diagnostics: PslDiagnosticCollector;
}): LoweredGeneratorAttributes {
  const { field, modelName, diagnostics } = input;
  const phases: {
    onCreate?: ExecutionMutationDefaultValue;
    onUpdate?: ExecutionMutationDefaultValue;
  } = {};
  const sites: Partial<Record<'onCreate' | 'onUpdate', { span: PslSpan; argument: string }>> = {};
  let refused = false;
  for (const phase of GENERATOR_PHASES) {
    const [attribute, duplicate] = field.attributes.filter(({ name }) => name === phase);
    if (attribute === undefined) continue;
    sites[phase] = {
      span: attribute.span,
      argument: attribute.args.find((arg) => arg.kind === 'positional')?.value.trim() ?? '',
    };
    if (duplicate !== undefined) {
      diagnostics.push({
        code: 'PSL_DUPLICATE_ATTRIBUTE',
        message: `\`@${phase}\` declared more than once on field "${modelName}.${field.name}".`,
        ...diagnosticSource(input.sources, field.node.syntax).at(duplicate.span),
      });
      refused = true;
      continue;
    }
    const generator = lowerGeneratorAttribute({
      phase,
      attribute,
      specContext: typeAttributeSpecContextOfField(input.specContext),
      type: input.resolved.field.type,
      symbols: input.specContext.symbols,
      binder: input.binder,
      sources: input.sources,
      generatorFunctions: input.generatorFunctions,
      diagnostics,
    });
    if (generator === undefined) {
      refused = true;
      continue;
    }
    phases[phase] = generator;
  }
  const none = phases.onCreate === undefined && phases.onUpdate === undefined;
  return { values: refused || none ? undefined : phases, sites };
}

interface ResolvedNonRelationField {
  readonly field: ContractField;
  /** The type alias the field is typed by. */
  readonly typeAlias?: ResolvedTypeAlias;
}

function fieldOfTypeAlias(
  field: FieldSymbol,
  typeAlias: ResolvedTypeAlias,
): ResolvedNonRelationField {
  return {
    field: {
      type: typeAlias.type,
      nullable: field.optional,
      many: field.list ? { elementNullable: field.elementOptional } : false,
      ...ifDefined('valueSet', typeAlias.valueSet),
    },
    typeAlias,
  };
}

/**
 * Whether a field may take what its type alias carries: it repeats none of the alias's attributes. Reports each refusal at the field.
 */
function acceptsTypeAlias(input: {
  readonly field: FieldSymbol;
  readonly modelName: string;
  readonly typeAlias: ResolvedTypeAlias;
  readonly sources: PslSources;
  readonly diagnostics: PslDiagnosticCollector;
}): boolean {
  return !refuseRepeatedTypeAliasAttributes({
    field: input.field,
    fieldPath: `${input.modelName}.${input.field.name}`,
    alias: input.typeAlias.alias,
    sources: input.sources,
    diagnostics: input.diagnostics,
  });
}

function resolveNonRelationField(
  field: FieldSymbol,
  owner: { readonly name: string; readonly kind: 'model' | 'compositeType' },
  resolution: Resolution | undefined,
  codecIdByEnumName: ReadonlyMap<string, string>,
  context: FieldResolutionContext,
  scalarNames: ScalarNames,
  typeAliases: ResolvedTypeAliases,
  codecLookup: CodecLookupWithDescriptors,
): ResolvedNonRelationField | undefined {
  const ownerName = owner.name;
  if (resolution?.kind === 'compositeType') {
    return {
      field: {
        type: {
          kind: 'valueObject',
          plane: 'storage',
          namespaceId: resolution.namespace.id,
          entityKind: 'valueObject',
          entityName: resolution.symbol.name,
        },
        nullable: field.optional,
        many: field.list ? { elementNullable: field.elementOptional } : false,
      },
    };
  }

  if (resolution?.kind === 'block' && resolution.symbol.keyword === 'enum') {
    const enumCodecId = codecIdByEnumName.get(resolution.symbol.name);
    if (enumCodecId === undefined) return undefined;
    const valueSet: ValueSetRef = {
      plane: 'domain',
      entityKind: 'enum',
      namespaceId: resolution.namespace.id,
      entityName: resolution.symbol.name,
    };
    return {
      field: {
        type: { kind: 'scalar', codecId: enumCodecId },
        nullable: field.optional,
        many: field.list ? { elementNullable: field.elementOptional } : false,
        valueSet,
      },
    };
  }

  if (resolution?.kind === 'namedType') {
    if (field.typeConstructor !== undefined) {
      context.diagnostics.push({
        code: 'PSL_UNSUPPORTED_FIELD_TYPE',
        message: `Field "${ownerName}.${field.name}" calls "${field.typeConstructor.path.join('.')}", which is a type alias, not a type constructor. Remove the arguments.`,
        ...diagnosticSource(context.sources, field.node.syntax).at(field.span),
      });
      return undefined;
    }
    const typeAlias = typeAliases.ofResolution(resolution);
    return typeAlias === undefined ? undefined : fieldOfTypeAlias(field, typeAlias);
  }

  if (
    resolution?.kind === 'model' ||
    resolution?.kind === 'block' ||
    resolution?.kind === 'crossSpace'
  ) {
    context.diagnostics.push({
      code: 'PSL_UNSUPPORTED_FIELD_TYPE',
      message: `Field "${ownerName}.${field.name}" type "${field.typeName}" is not supported in Mongo PSL interpreter`,
      ...diagnosticSource(context.sources, field.node.syntax).at(field.span),
    });
    return undefined;
  }
  if (resolution?.kind !== 'contributedType') {
    return undefined;
  }
  const call = field.typeConstructor;
  const entityLabel = `Field "${ownerName}.${field.name}"`;
  const source = diagnosticSource(context.sources, field.node.syntax);
  if (isContributedTypeChoice(resolution.symbol)) {
    const type = scalarTypeOfChoice({
      symbol: resolution.symbol,
      call,
      span: field.span,
      codecLookup,
      diagnostics: context.diagnostics,
      source,
      entityLabel,
      dataTypes: context.dataTypes,
    });
    return type === undefined
      ? undefined
      : {
          field: {
            type,
            nullable: field.optional,
            many: field.list ? { elementNullable: field.elementOptional } : false,
          },
        };
  }
  const { descriptor, path } = resolution.symbol;
  if (descriptor.kind === 'typeAlias') {
    if (call !== undefined) {
      context.diagnostics.push({
        code: 'PSL_INVALID_ATTRIBUTE_ARGUMENT',
        message: `${path.join('.')} is a type alias and takes no arguments.`,
        ...source.at(call.span),
      });
      return undefined;
    }
    const typeAlias = typeAliases.ofResolution(resolution);
    invariant(typeAlias !== undefined, 'A contributed type alias always resolves');
    return fieldOfTypeAlias(field, typeAlias);
  }
  scalarNames.warnDeprecated(field, path.join('.'), descriptor);
  if (call === undefined && !isBareTypeConstructor(descriptor)) {
    reportTypeConstructorNotCalled({
      entityLabel,
      path: path.join('.'),
      descriptor,
      source,
      span: field.span,
      diagnostics: context.diagnostics,
    });
    return undefined;
  }

  const type = scalarTypeOfConstructor({
    descriptor,
    call,
    codecLookup,
    diagnostics: context.diagnostics,
    source,
    entityLabel,
    dataTypes: context.dataTypes,
  });
  return type === undefined
    ? undefined
    : {
        field: {
          type,
          nullable: field.optional,
          many: field.list ? { elementNullable: field.elementOptional } : false,
        },
      };
}

function processEnumDeclarations(input: {
  readonly enumSymbols: readonly BlockSymbol[];
  readonly parsedBlocks: ReadonlyMap<BlockSymbol, ParsedPslExtensionBlock>;
  readonly sources: PslSources;
  readonly authoringContributions: AuthoringContributions | undefined;
  readonly entityContext: AuthoringEntityContext;
  readonly diagnostics: PslDiagnosticCollector;
  /** Filled with where each enum is declared, for diagnostics about it. */
  readonly sites: Map<string, EnumSite>;
}): Record<string, EnumTypeHandle> {
  const handles = new Map<string, EnumTypeHandle>();

  if (input.enumSymbols.length === 0) return {};

  const enumDescriptor =
    input.authoringContributions?.entityTypes?.['enum'] !== undefined &&
    isAuthoringEntityTypeDescriptor(input.authoringContributions.entityTypes['enum'])
      ? input.authoringContributions.entityTypes['enum']
      : undefined;

  if (!enumDescriptor) {
    for (const enumSymbol of input.enumSymbols) {
      const source = diagnosticSource(input.sources, enumSymbol.node.syntax);
      input.diagnostics.push({
        code: 'PSL_ENUM_MISSING_FACTORY',
        message: `enum "${enumSymbol.name}" requires an "enum" entityType factory in the active authoring contributions`,
        ...source.at(enumSymbol.span),
      });
    }
    return {};
  }

  for (const enumSymbol of input.enumSymbols) {
    const sourceFile = input.sources.sourceFileFor(enumSymbol.node.syntax);
    const envelope = input.parsedBlocks.get(enumSymbol);
    input.diagnostics.push(...enumMemberAttributeDiagnostics(enumSymbol, input.sources));
    if (envelope === undefined) continue;
    const handle = instantiateAuthoringEntityType<EnumTypeHandle | undefined>(
      'enum',
      enumDescriptor,
      [envelope],
      { ...input.entityContext, sourceId: sourceFile.filename },
    );

    if (handle === undefined || handle === null) continue;
    handles.set(envelope.name, handle);
    const typeAttribute = envelope.attributes['type'];
    input.sites.set(envelope.name, {
      block: {
        enumName: envelope.name,
        codecId: handle.codecId,
        sourceId: sourceFile.filename,
        span: envelope.span,
        memberSpans: envelope.parameterSpans,
      },
      codecSpan: typeAttribute?.argSpans?.['codecId'] ?? typeAttribute?.span ?? envelope.span,
    });
  }

  return Object.fromEntries(handles);
}

function withoutMergedIndexSites(
  modelSites: ReadonlyMap<string, ModelSites>,
  removedIndexes: readonly RemovedIndex[],
): ReadonlyMap<string, ModelSites> {
  return new Map(
    [...modelSites].map(([modelName, sites]) => {
      const removed = new Set(
        removedIndexes.filter(({ model }) => model === modelName).map(({ position }) => position),
      );
      return [
        modelName,
        { ...sites, indexes: sites.indexes.filter((_, position) => !removed.has(position)) },
      ];
    }),
  );
}

/** The relation name as `@relation` writes it, for an attribute that could not be read. */
function writtenRelationName(relation: FieldSymbol): string | undefined {
  const args = relation.attributes.find(({ name }) => name === 'relation')?.args ?? [];
  const expression = args.find(
    ({ kind, name }) => kind === 'positional' || name === 'name',
  )?.expression;
  return expression === undefined
    ? undefined
    : StringLiteralExprAst.cast(expression.syntax)?.value();
}

/** The problem with the first field named in `@relation` that its model does not declare but inherits from its base. Such a name does not resolve, so the attribute could not be read, and this looks at its syntax instead. */
function inheritedFieldProblem(
  model: ModelSymbol,
  target: ModelSymbol,
  relation: FieldSymbol,
  bases: PolymorphismDeclarations['bases'],
): RelationJoinProblem | undefined {
  const args = relation.attributes.find(({ name }) => name === 'relation')?.args ?? [];
  for (const [argument, owner, side] of [
    ['fields', model, 'local'],
    ['references', target, 'target'],
  ] as const) {
    const expression = args.find(({ name }) => name === argument)?.expression;
    const list = expression === undefined ? undefined : ArrayLiteralAst.cast(expression.syntax);
    const base = bases.get(owner)?.base;
    if (list === undefined || base === undefined) continue;
    for (const element of list.elements()) {
      const field = IdentifierAst.cast(element.syntax)?.name();
      if (field === undefined || Object.hasOwn(owner.fields, field)) continue;
      if (Object.hasOwn(base.fields, field)) {
        return {
          kind: 'inheritedField',
          field: { model: owner.name, field },
          side,
          baseModel: base.name,
        };
      }
    }
  }
  return undefined;
}

/** What is wrong with `fields` and `references` on a list relation field. Undefined when it has neither, or when `fields` names a list of ids. */
function listRelationProblem(
  model: ModelSymbol,
  target: ModelSymbol,
  fieldName: string,
  relation: RelationFieldOutput | undefined,
): string | undefined {
  const label = `List relation field "${model.name}.${fieldName}"`;
  const names = relation?.fields ?? [];
  if (relation?.fields === undefined && relation?.references === undefined) return undefined;
  if (relation.fields === undefined || relation.references === undefined) {
    return `${label} has only one of fields and references. Write both when "${model.name}" has a list of the related documents' ids, or neither when the other model has the key.`;
  }
  if (names.some((name) => model.fields[name]?.list)) return undefined;
  const isId = (field: FieldSymbol | undefined) =>
    field?.attributes.some(({ name }) => name === 'id') === true;
  const single = names.map((name) => model.fields[name]).find((field) => !isId(field));
  return single !== undefined && relation.references.some((name) => isId(target.fields[name]))
    ? `${label} needs a list of ids, but "${model.name}.${single.name}" holds one value. Write "${single.name} ${single.typeName}[]", or make "${fieldName}" a single field.`
    : `${label} has @relation(fields: [${names.join(', ')}], ...), but ${names.map((name) => `"${model.name}.${name}"`).join(' and ')} ${names.length === 1 ? 'is not a list' : 'are not lists'} of ids. If "${target.name}" stores the key, remove fields and references here, and write them on the relation field in "${target.name}". If "${model.name}" stores the ids, name that list in fields.`;
}

/** Whether PSL already reported the cause of a refusal, so the builder's refusal would repeat it. */
function alreadyReported(
  refusal: BuildRefusal,
  dropped: ReadonlySet<string>,
  reported: ReportedPolymorphism,
  pairedBackRelations: ReadonlySet<string>,
): boolean {
  switch (refusal.kind) {
    case 'relationJoin':
      return pairedBackRelations.has(fieldSiteKey(refusal.key.model, refusal.key.relation));
    case 'indexFieldUnknown':
      return dropped.has(fieldSiteKey(refusal.key.model, refusal.fieldName));
    case 'relationLocalFieldUnknown':
      return dropped.has(fieldSiteKey(refusal.key.model, refusal.fieldName));
    case 'discriminatorFieldUnknown':
      return dropped.has(fieldSiteKey(refusal.key.model, refusal.fieldName));
    case 'discriminatorWithoutVariants':
      return reported.baseTargets.has(refusal.key.model);
    case 'baseWithoutDiscriminator':
      return reported.discriminators.has(refusal.baseModel);
    default:
      return false;
  }
}

function enumNameOf(field: ContractField): string | undefined {
  return field.valueSet?.entityKind === 'enum' ? field.valueSet.entityName : undefined;
}

function fieldNodeOf(
  fieldName: string,
  storedName: string,
  resolved: ResolvedNonRelationField,
  generatedValues: ExecutionMutationDefaultPhases | undefined,
): FieldNode {
  const { field } = resolved;
  const executionDefaults = resolved.typeAlias?.executionDefaults;
  return {
    fieldName,
    ...(storedName === fieldName ? {} : { storedName }),
    type: field.type,
    nullable: field.nullable,
    many: field.many ?? false,
    ...ifDefined('enumName', enumNameOf(field)),
    ...ifDefined('executionDefaults', executionDefaults),
    ...ifDefined('generatedValues', generatedValues),
  };
}

function relationNodeOf(fieldName: string, relation: ContractReferenceRelation): RelationNode {
  if (relation.cardinality === 'N:M') {
    throw new InvariantError('A paired MongoDB back-relation is one-to-one or one-to-many.');
  }
  return {
    relationName: fieldName,
    toModel: relation.to.model,
    cardinality: relation.cardinality,
    on: relation.on,
    nullable: 'nullable' in relation ? relation.nullable : undefined,
  };
}

export function interpretPslDocumentToMongoContract(
  input: InterpretPslDocumentToMongoContractInput,
): Result<Contract, ContractSourceDiagnostics> {
  const { symbolTable, sources, codecLookup } = input;
  const diagnostics = createPslDiagnosticCollector(sources);
  const { capabilities } = symbolTable;
  if (capabilities !== undefined) {
    const sourceFile = sources.sourceFileFor(capabilities.node.syntax);
    diagnostics.push({
      code: 'PSL_UNSUPPORTED_TOP_LEVEL_BLOCK',
      message:
        'A MongoDB contract lists no capabilities, so a MongoDB schema has no capabilities block. Remove it.',
      filename: sourceFile.filename,
      range: sourceFile.pslSpanToRange(capabilities.span),
    });
  }
  const fieldResolution: FieldResolutionContext = {
    sources,
    diagnostics,
    dataTypes: input.dataTypes,
  };
  const warnDeprecated = deprecatedTypeNameWarner({ sources, reportWarning: input.reportWarning });
  const scalarNames: ScalarNames = { warnDeprecated };
  const { binder } = input;
  const { parsedBlocks, diagnostics: blockDiagnostics } = interpretExtensionBlocks({
    symbolTable,
    sources,
    pslBlockDescriptors: input.authoringContributions?.pslBlockDescriptors ?? {},
    binder,
    dataTypes: input.dataTypes,
  });
  diagnostics.push(...blockDiagnostics);
  const { defaultNamespace } = symbolTable;
  validateNamespaceBlocksForMongoTarget({
    namespaces: Object.values(symbolTable.namespaces),
    sources,
    binder,
    diagnostics,
  });
  const allModels: ModelSymbol[] = Object.values(defaultNamespace.models);
  const allCompositeTypes: CompositeTypeSymbol[] = Object.values(defaultNamespace.compositeTypes);
  const { generatorFunctions } = input;
  const specContextFor = (model: ModelSymbol): AttributeSpecContext => ({
    symbols: symbolTable,
    model,
    defaultFunctionRegistry: input.defaultFunctionRegistry,
    generatorFunctions,
    dataTypes: input.dataTypes,
  });
  const physicalNames = new Map<ModelSymbol | FieldSymbol, string>();
  for (const model of allModels) {
    resolvePhysicalNames({
      model,
      physicalNames,
      specContext: specContextFor(model),
      sources,
      binder,
      diagnostics,
    });
  }

  const blockKeywords = new Set([
    'enum',
    ...claimedBlockKeywords(input.authoringContributions?.pslBlockDescriptors),
  ]);
  for (const block of Object.values(defaultNamespace.blocks)) {
    if (!blockKeywords.has(block.keyword)) {
      diagnostics.push(unsupportedBlockDiagnostic(block, sources));
    }
  }
  const topLevelEnumSymbols = Object.values(defaultNamespace.blocks).filter(
    (b) => b.keyword === 'enum',
  );

  const enumSites = new Map<string, EnumSite>();
  const enumHandles = processEnumDeclarations({
    sites: enumSites,
    enumSymbols: topLevelEnumSymbols,
    parsedBlocks,
    sources,
    authoringContributions: input.authoringContributions,
    entityContext: {
      family: 'mongo',
      target: 'mongo',
      ...ifDefined('enumInferenceCodecs', input.enumInferenceCodecs),
      codecLookup,
      dataTypes: input.dataTypes,
      diagnostics: {
        push: (d) => {
          diagnostics.pushExternal(
            blindCast<ContractSourceDiagnostic, 'sink diagnostics are span-compatible'>(d),
          );
        },
      },
    },
    diagnostics,
  });

  const codecIdByEnumName: Map<string, string> = new Map(
    Object.entries(enumHandles).map(([name, handle]) => [name, handle.codecId]),
  );
  const typeAliases = resolveMongoTypeAliases({
    declarations: Object.values(symbolTable.namedTypes),
    symbols: symbolTable,
    binder,
    sources,
    diagnostics,
    codecIdByEnumName,
    defaultFunctionRegistry: input.defaultFunctionRegistry,
    generatorFunctions,
    dataTypes: input.dataTypes,
    codecLookup: input.codecLookup,
    authoringTypes: input.authoringContributions?.type,
    warnDeprecated,
  });

  const polymorphism = collectPolymorphismDeclarations({
    models: allModels,
    specContextFor,
    sources,
    binder,
    diagnostics,
  });

  const allFkRelations: MongoForeignKeyRelation[] = [];
  const backrelationCandidates: MongoBackRelationCandidate[] = [];
  const invalidFkPairings: InvalidFkPairing[] = [];
  const fieldSites = new Map<string, FieldSite>();
  const modelSites = new Map<string, ModelSites>();
  const droppedFields = new Set<string>();
  const relationsByModel = new Map<string, RelationNode[]>();
  const modelDrafts: {
    readonly symbol: ModelSymbol;
    readonly node: Omit<ModelNode, 'relations'>;
  }[] = [];

  for (const pslModel of allModels) {
    const specContext = specContextFor(pslModel);
    const fields: FieldNode[] = [];
    const relations: RelationNode[] = [];
    relationsByModel.set(pslModel.name, relations);

    for (const field of Object.values(pslModel.fields)) {
      const source = diagnosticSource(sources, field.node.syntax);
      const siteKey = fieldSiteKey(pslModel.name, field.name);
      const resolution = fieldTypeResolution(field, binder);
      if (resolution?.kind === 'model') {
        fieldSites.set(siteKey, {
          symbol: field,
          source,
          generatorAttributes: {},
          storedName: field.name,
        });
        const target = resolution.symbol;
        const relationNode = field.attributes.find((attr) => attr.name === 'relation')?.node;
        const relation = relationNode
          ? interpretFieldAttribute({
              symbols: specContext.symbols,
              node: relationNode,
              spec: mongoAttributeSpecs.field.relation({
                ...specContext,
                field,
                typeResolution: fieldTypeResolution(field, binder),
                contributedType: contributedTypeOf(
                  fieldTypeResolution(field, binder),
                  binder,
                  field.typeConstructor,
                ),
              }),
              model: pslModel,
              field,
              sources,
              binder,
              diagnostics,
            })
          : undefined;

        const inherited =
          relation === undefined
            ? inheritedFieldProblem(pslModel, target, field, polymorphism.bases)
            : undefined;
        if (inherited !== undefined) {
          diagnostics.push({
            code: 'PSL_INVALID_RELATION_ATTRIBUTE',
            message: `Relation field "${pslModel.name}.${field.name}" ${relationJoinWording(inherited, field)}`,
            ...source.at(field.span),
          });
          invalidFkPairings.push({
            pairKey: fkRelationPairKey(pslModel.name, target.name),
            ...ifDefined('relationName', writtenRelationName(field)),
          });
          continue;
        }

        if (field.list && relationNode !== undefined && relation === undefined) {
          invalidFkPairings.push({
            pairKey: fkRelationPairKey(pslModel.name, target.name),
            ...ifDefined('relationName', writtenRelationName(field)),
          });
          continue;
        }

        const listProblem = field.list
          ? listRelationProblem(pslModel, target, field.name, relation)
          : undefined;
        if (listProblem !== undefined) {
          diagnostics.push({
            code: 'PSL_INVALID_RELATION_ATTRIBUTE',
            message: listProblem,
            ...source.at(
              relationNode === undefined ? field.span : nodePslSpan(relationNode.syntax, sources),
            ),
          });
          invalidFkPairings.push({
            pairKey: fkRelationPairKey(pslModel.name, target.name),
            ...ifDefined('relationName', relation?.name),
          });
          continue;
        }

        if (!(relation?.fields && relation?.references)) {
          backrelationCandidates.push({
            modelName: pslModel.name,
            targetModelName: target.name,
            ...ifDefined('relationName', relation?.name),
            cardinality: field.list ? '1:N' : '1:1',
            field,
            sources,
          });
          continue;
        }

        if (!physicalNames.has(target)) continue;
        const on = { localFields: relation.fields, targetFields: relation.references };
        const foreignKey = {
          declaringModel: pslModel.name,
          targetModel: target.name,
          ...ifDefined('relationName', relation.name),
          ...on,
        };
        const related = { relationName: field.name, toModel: target.name, on };
        if (field.list) {
          relations.push({ ...related, cardinality: '1:N', nullable: undefined });
          allFkRelations.push({ ...foreignKey, holdsIdList: true });
          continue;
        }
        relations.push({ ...related, cardinality: 'N:1', nullable: field.optional });
        const nullability = resolveToOneRelationNullable({
          declaredNullable: field.optional,
          localFieldNullability: relation.fields.map(
            (localFieldName) => pslModel.fields[localFieldName]?.optional === true,
          ),
          ownsReference: true,
        });
        if (nullability.contradiction !== undefined) {
          invalidFkPairings.push({
            pairKey: fkRelationPairKey(pslModel.name, target.name),
            ...ifDefined('relationName', relation.name),
          });
          continue;
        }
        allFkRelations.push(foreignKey);
        continue;
      }

      const resolved = resolveNonRelationField(
        field,
        { name: pslModel.name, kind: 'model' },
        resolution,
        codecIdByEnumName,
        fieldResolution,
        scalarNames,
        typeAliases,
        codecLookup,
      );
      if (
        resolved === undefined ||
        (resolved.typeAlias !== undefined &&
          !acceptsTypeAlias({
            field,
            modelName: pslModel.name,
            typeAlias: resolved.typeAlias,
            sources,
            diagnostics,
          }))
      ) {
        droppedFields.add(siteKey);
        continue;
      }
      const storedName = physicalName(physicalNames, field);
      const generated = lowerGeneratorAttributes({
        field,
        modelName: pslModel.name,
        resolved,
        specContext: {
          ...specContext,
          field,
          typeResolution: resolution,
          contributedType: contributedTypeOf(resolution, binder, field.typeConstructor),
        },
        generatorFunctions,
        sources,
        binder,
        diagnostics,
      });
      fields.push(fieldNodeOf(field.name, storedName, resolved, generated.values));
      fieldSites.set(siteKey, {
        symbol: field,
        source,
        ...ifDefined('typeAlias', resolved.typeAlias),
        generatorAttributes: generated.sites,
        storedName,
      });
    }

    const idFields: FieldSymbol[] = [];
    for (const field of Object.values(pslModel.fields)) {
      const idNode = field.attributes.find((attr) => attr.name === 'id')?.node;
      if (!idNode) continue;
      const interpreted = interpretFieldAttribute({
        symbols: specContext.symbols,
        node: idNode,
        spec: mongoAttributeSpecs.field.id({
          ...specContext,
          field,
          typeResolution: fieldTypeResolution(field, binder),
          contributedType: contributedTypeOf(
            fieldTypeResolution(field, binder),
            binder,
            field.typeConstructor,
          ),
        }),
        model: pslModel,
        field,
        sources,
        binder,
        diagnostics,
      });
      if (interpreted === undefined) continue;
      idFields.push(field);
      const storedName = physicalName(physicalNames, field);
      if (storedName !== DOCUMENT_ID) {
        diagnostics.push({
          code: 'PSL_MONGO_ID_ATTRIBUTE_INVALID',
          message: `Field "${pslModel.name}.${field.name}" has @id but is stored as "${storedName}". In MongoDB, @id marks the field stored as _id, the document id: add @map("_id") to it, or remove @id.`,
          ...diagnosticSource(sources, field.node.syntax).at(field.span),
        });
      }
    }
    const [, secondIdField] = idFields;
    if (secondIdField !== undefined) {
      diagnostics.push({
        code: 'PSL_MONGO_ID_ATTRIBUTE_INVALID',
        message: `Model "${pslModel.name}" has @id on ${idFields.length} fields, ${idFields.map((field) => `"${field.name}"`).join(' and ')}. A document has one id: keep @id only on the field stored as _id.`,
        ...diagnosticSource(sources, secondIdField.node.syntax).at(secondIdField.span),
      });
    }

    const indexes = collectIndexes(pslModel, specContext, sources, binder, diagnostics);
    const discriminator = polymorphism.discriminators.get(pslModel);
    const base = polymorphism.bases.get(pslModel);
    modelSites.set(pslModel.name, {
      declaration: { source: diagnosticSource(sources, pslModel.node.syntax), span: pslModel.span },
      indexes,
      ...ifDefined('discriminator', discriminator),
      ...ifDefined('base', base),
    });
    const inheritsCollection =
      base !== undefined && getAttribute(pslModel.attributes, 'map') === undefined;
    modelDrafts.push({
      symbol: pslModel,
      node: {
        modelName: pslModel.name,
        ...(inheritsCollection ? {} : { collection: physicalName(physicalNames, pslModel) }),
        fields,
        indexes: indexes.map(({ index }) => index),
        ...(discriminator === undefined
          ? {}
          : { discriminator: { field: discriminator.fieldName } }),
        ...(base === undefined ? {} : { base: { model: base.base.name, value: base.written } }),
      },
    });
  }

  const valueObjects: ValueObjectNode[] = [];
  const valueObjectSites = new Map<string, Site>();
  for (const compositeType of allCompositeTypes) {
    valueObjectSites.set(compositeType.name, {
      source: diagnosticSource(sources, compositeType.node.syntax),
      span: compositeType.span,
    });
    const fields: FieldNode[] = [];
    for (const field of Object.values(compositeType.fields)) {
      const siteKey = fieldSiteKey(compositeType.name, field.name);
      const fieldMap = field.attributes.find((attr) => attr.name === 'map');
      const resolved = resolveNonRelationField(
        field,
        { name: compositeType.name, kind: 'compositeType' },
        fieldTypeResolution(field, binder),
        codecIdByEnumName,
        fieldResolution,
        scalarNames,
        typeAliases,
        codecLookup,
      );
      if (resolved === undefined) {
        droppedFields.add(siteKey);
        continue;
      }
      const storedName = fieldMap?.args[0]?.value.replace(/^"|"$/g, '') ?? field.name;
      fields.push({
        ...fieldNodeOf(field.name, field.name, resolved, undefined),
        ...(fieldMap === undefined ? {} : { storedName }),
      });
      fieldSites.set(siteKey, {
        symbol: field,
        source: diagnosticSource(sources, field.node.syntax),
        ...ifDefined('typeAlias', resolved.typeAlias),
        generatorAttributes: {},
        ...(fieldMap === undefined
          ? {}
          : {
              map: {
                source: diagnosticSource(sources, fieldMap.node.syntax),
                span: nodePslSpan(fieldMap.node.syntax, sources),
              },
            }),
        storedName,
      });
    }
    valueObjects.push({ name: compositeType.name, fields });
  }

  const paired = pairMongoBackRelations({
    foreignKeys: allFkRelations,
    candidates: backrelationCandidates,
    invalidFkPairings,
    namespaceId: defaultNamespace.id,
  });
  diagnostics.push(...paired.diagnostics);
  for (const { modelName, fieldName, relation } of paired.relations) {
    relationsByModel.get(modelName)?.push(relationNodeOf(fieldName, relation));
  }

  const pairedBackRelations = new Set(
    paired.relations.map(({ modelName, fieldName }) => fieldSiteKey(modelName, fieldName)),
  );

  const modelNodes = modelDrafts.map(({ node }) => ({
    ...node,
    relations: relationsByModel.get(node.modelName) ?? [],
  }));
  const written: ContractDefinition = {
    target: input.target,
    ...ifDefined('extensions', input.extensionPacks),
    // Variants come last, so each collection lists a variant's indexes after its base's, as earlier releases did.
    models: [
      ...modelNodes.filter((model) => model.base === undefined),
      ...modelNodes.filter((model) => model.base !== undefined),
    ],
    valueObjects,
    enums: enumHandles,
    writesCollectionValidators: true,
    warnings: undefined,
  };
  const { definition, removedIndexes } = mergeRedundantIndexes(
    nameIndexes(written),
    codecLookup,
    input.dataTypes,
  );
  const sites: SchemaSites = {
    models: withoutMergedIndexSites(modelSites, removedIndexes),
    fields: fieldSites,
    enums: enumSites,
    valueObjects: valueObjectSites,
  };
  const built = buildMongoContractFromDefinition(definition, codecLookup, input.dataTypes);
  for (const refusal of built.ok ? [] : built.failure.refusals) {
    if (alreadyReported(refusal, droppedFields, polymorphism.reported, pairedBackRelations)) {
      continue;
    }
    const diagnostic = refusalDiagnostic(refusal, sites);
    if ('range' in diagnostic) diagnostics.push(diagnostic);
    else diagnostics.pushExternal(diagnostic);
  }

  if (!built.ok || diagnostics.length > 0 || (input.seedDiagnostics?.length ?? 0) > 0) {
    return notOk({
      summary: 'PSL to Mongo contract interpretation failed',
      diagnostics: [...(input.seedDiagnostics ?? []), ...diagnostics.toExternal()],
    });
  }
  return ok(built.value.contract);
}
