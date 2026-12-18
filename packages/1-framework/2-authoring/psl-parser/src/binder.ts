import type { CapabilityMixin, ContractSourceContext } from '@internal/config/config-types';
import type {
  AuthoringPslBlockDescriptorNamespace,
  DataTypeSupport,
} from '@internal/framework-components/authoring';
import type { GeneratorFunctionRegistry } from '@internal/framework-components/components';
import type {
  ControlMutationDefaultRegistry,
  ControlMutationDefaults,
} from '@internal/framework-components/control';
import type { ContributedPslDiagnosticCode } from '@internal/framework-components/psl-ast';
import { blindCast } from '@internal/utils/casts';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase, NonExhaustive } from '@internal/utils/types';
import {
  assembleAttributeSpecs,
  resolveDescribeUnresolvedType,
  resolveDescribeUnsupportedAttribute,
} from './attribute-spec/assemble';
import type {
  AttributeSpecNamespace,
  BlockAttributeSpecFactory,
} from './attribute-spec/spec-context';
import type {
  AttributeSpec,
  BlockAttributeCtx,
  FieldAttributeCtx,
  FuncCallSig,
  InspectableArgType,
  ModelAttributeCtx,
  Param,
  PositionalParam,
} from './attribute-spec/types';
import { blockSpecFactoryOf } from './block-spec/descriptor';
import { blockSpecContext } from './block-spec/spec-context';
import {
  type ContributedTypeNamespace,
  type ContributedTypeUse,
  contributedTypeScope,
} from './contributed-type-scope';
import { diagnosticSource } from './diagnostic';
import {
  describeWrittenEntityReference,
  type WrittenEntityReference,
  writtenEntityReference,
} from './entity-reference';
import { findBlockDescriptor } from './extension-block';
import type { ParseDiagnostic } from './parse';
import type { ResolvedAttribute, ResolvedTypeConstructorCall } from './resolve';
import {
  contributedScope,
  documentScope,
  isNamespaceLike,
  type LookupPlace,
  lookupMember,
  memberEntries,
  namedTypeBaseScope,
  namespaceScope,
  type Scope,
  type ScopeResolution,
} from './scope';
import type { PslSources } from './source-file';
import type {
  BlockSymbol,
  CapabilitiesSymbol,
  CompositeTypeSymbol,
  FieldSymbol,
  IncludedMixin,
  MixinSymbol,
  ModelSymbol,
  NamedTypeSymbol,
  NamespaceSymbol,
  SymbolTable,
} from './symbol-table';
import { placeMixinMembers } from './symbol-table';
import type { MixinInclusionAst } from './syntax/ast/declarations';
import {
  ArrayLiteralAst,
  BooleanLiteralExprAst,
  type ExpressionAst,
  FunctionCallAst,
  NumberLiteralExprAst,
  ObjectLiteralExprAst,
  PathExprAst,
  StringLiteralExprAst,
  TaggedLiteralExprAst,
} from './syntax/ast/expressions';
import { IdentifierAst } from './syntax/ast/identifier';
import type { QualifiedNameAst } from './syntax/ast/qualified-name';
import { type AstNode, printSyntax } from './syntax/ast-helpers';
import type { SyntaxNode } from './syntax/red';
import { isWrittenLiteral, readWrittenScalar } from './written-scalar';

export const PSL_UNRESOLVED_REFERENCE =
  'PSL_UNRESOLVED_REFERENCE' satisfies ContributedPslDiagnosticCode;

export type BoundSpec =
  | AttributeSpec<never, ModelAttributeCtx>
  | AttributeSpec<never, FieldAttributeCtx>
  | AttributeSpec<never, BlockAttributeCtx>;

export interface AttributeSymbol {
  readonly kind: 'attribute';
  readonly name: string;
  readonly level: NonExhaustive<'model' | 'field' | 'block'>;
  readonly spec: BoundSpec;
}

export interface ParameterSymbol {
  readonly kind: 'parameter';
  readonly name: string;
  readonly param: Param<unknown, never>;
}

export interface FunctionSymbol {
  readonly kind: 'function';
  readonly name: string;
  readonly signature: FuncCallSig<never>;
}

export interface ConstantSymbol {
  readonly kind: 'constant';
  readonly name: string;
  readonly documentation: string;
}

export type PslSymbol = NonExhaustive<
  | ModelSymbol
  | CompositeTypeSymbol
  | NamedTypeSymbol
  | BlockSymbol
  | NamespaceSymbol
  | MixinSymbol
  | FieldSymbol,
  'kind'
>;

export type FieldOwner = NonExhaustive<
  ModelSymbol | CompositeTypeSymbol | MixinSymbol,
  'kind',
  'name' | 'span'
>;

type KnownFieldOwner = Exclude<FieldOwner, { readonly kind: FutureCase }>;

export type Resolution =
  | ScopeResolution
  | { readonly kind: 'field'; readonly symbol: FieldSymbol }
  | { readonly kind: 'attribute'; readonly symbol: AttributeSymbol }
  | { readonly kind: 'parameter'; readonly symbol: ParameterSymbol }
  | { readonly kind: 'function'; readonly symbol: FunctionSymbol }
  | { readonly kind: 'constant'; readonly symbol: ConstantSymbol }
  | { readonly kind: 'crossSpace' }
  | { readonly kind: 'unresolved'; readonly name: string };

export interface Binder {
  /** The capability mixins the binder was built with, which inclusions resolve to. */
  readonly capabilityMixins: readonly CapabilityMixin[];
  /** The supplied mixin the name of an inclusion, `node`, resolves to. `symbolForNode` has no resolution for such a name. */
  suppliedMixinOf(node: SyntaxNode): CapabilityMixin | undefined;
  declaredSymbol(node: SyntaxNode): PslSymbol | undefined;
  symbolForNode(node: SyntaxNode): Resolution | undefined;
  scopeAt(node: SyntaxNode): Scope;
}

/**
 * Throws when `binder` was built with mixins other than the ones a contract source supplies. A binder built without them reports each supplied inclusion as a mixin it cannot find, and an interpreter that read its keys would add misleading errors of its own, so an interpreter checks this first. The mixins are compared by name and keys, because loading the config copies the source's fields.
 */
export function assertBinderSuppliesCapabilityMixins(
  binder: Binder,
  capabilityMixins: readonly CapabilityMixin[] | undefined,
): void {
  if (sameCapabilityMixins(binder.capabilityMixins, capabilityMixins ?? [])) return;
  throw new InvariantError(
    "The binder was built without the capability mixins of the contract source it is interpreted for; pass the source's capabilityMixins to createBinder",
  );
}

function sameCapabilityMixins(
  given: readonly CapabilityMixin[],
  expected: readonly CapabilityMixin[],
): boolean {
  if (given === expected) return true;
  if (given.length !== expected.length) return false;
  return given.every((mixin, index) => {
    const other = expected[index];
    return (
      other !== undefined &&
      mixin.name === other.name &&
      mixin.keys.length === other.keys.length &&
      mixin.keys.every((key, at) => key === other.keys[at])
    );
  });
}

export interface UnsupportedAttribute {
  readonly attribute: ResolvedAttribute;
  readonly level: NonExhaustive<'model' | 'field'>;
  readonly owner: FieldOwner;
  readonly field: FieldSymbol | undefined;
}

export type DescribeUnsupportedAttribute = (
  unsupported: UnsupportedAttribute,
) => ParseDiagnostic | undefined;

export interface UnresolvedTypeReference {
  readonly field: FieldSymbol;
  readonly owner: FieldOwner;
  readonly written: string;
  /** Whether a declaration of the schema, rather than a contributed type, takes the name `name` where the field is written. */
  readonly isDeclared: (name: string) => boolean;
}

export type DescribeUnresolvedType = (unresolved: UnresolvedTypeReference) => string | undefined;

export interface BinderContext
  extends Pick<
    ContractSourceContext,
    'authoringContributions' | 'pslDiagnostics' | 'dataTypes' | 'generatorFunctions'
  > {
  readonly controlMutationDefaults: Pick<ControlMutationDefaults, 'defaultFunctionRegistry'>;
}

export interface CreateBinderInput {
  readonly sources: PslSources;
  readonly symbolTable: SymbolTable;
  readonly context: BinderContext;
  /** The capability mixins of the contract source whose files are bound; empty when it supplies none. */
  readonly capabilityMixins: readonly CapabilityMixin[];
}

interface BindingInputs {
  readonly sources: PslSources;
  readonly symbolTable: SymbolTable;
  readonly contributedTypes: ContributedTypeNamespace;
  readonly capabilityMixins: readonly CapabilityMixin[];
  readonly attributeSpecs: AttributeSpecNamespace;
  readonly defaultFunctionRegistry: ControlMutationDefaultRegistry;
  readonly generatorFunctions: GeneratorFunctionRegistry;
  readonly dataTypes: DataTypeSupport;
  readonly pslBlockDescriptors?: AuthoringPslBlockDescriptorNamespace | undefined;
  readonly describeUnsupportedAttribute?: DescribeUnsupportedAttribute | undefined;
  readonly describeUnresolvedType?: DescribeUnresolvedType | undefined;
}

export interface BinderResult {
  readonly binder: Binder;
  readonly diagnostics: readonly ParseDiagnostic[];
}

export function typeReferenceNode(symbol: FieldSymbol | NamedTypeSymbol): SyntaxNode | undefined {
  return symbol.node.typeAnnotation()?.name()?.syntax;
}

/**
 * The contributed type a field's or type alias's type resolves to, through a named type when it is declared with one, and the call it is written with there: `call`, the field's own, for a contributed type, or the named type's.
 */
export function contributedTypeOf(
  resolution: Resolution | undefined,
  binder: Binder,
  call: ResolvedTypeConstructorCall | undefined,
): ContributedTypeUse | undefined {
  return contributedTypeOfResolution(resolution, (base) => binder.symbolForNode(base), call);
}

function contributedTypeOfResolution(
  resolution: Resolution | undefined,
  resolve: (node: SyntaxNode) => Resolution | undefined,
  call: ResolvedTypeConstructorCall | undefined,
): ContributedTypeUse | undefined {
  const named = resolution?.kind === 'namedType' ? resolution.symbol : undefined;
  const base = named === undefined ? undefined : typeReferenceNode(named);
  const target = base === undefined ? resolution : resolve(base);
  if (target?.kind !== 'contributedType') return undefined;
  return { symbol: target.symbol, call: named === undefined ? call : named.typeConstructor };
}

class PslBinder implements Binder {
  readonly capabilityMixins: readonly CapabilityMixin[];
  readonly #suppliedMixins: WeakMap<SyntaxNode, CapabilityMixin>;
  readonly #declarations: WeakMap<SyntaxNode, PslSymbol>;
  readonly #references: WeakMap<SyntaxNode, Resolution>;
  readonly #documentScope: Scope;
  readonly #scopes: WeakMap<SyntaxNode, Scope>;

  constructor(
    capabilityMixins: readonly CapabilityMixin[],
    suppliedMixins: WeakMap<SyntaxNode, CapabilityMixin>,
    declarations: WeakMap<SyntaxNode, PslSymbol>,
    references: WeakMap<SyntaxNode, Resolution>,
    documentScope: Scope,
    scopes: WeakMap<SyntaxNode, Scope>,
  ) {
    this.capabilityMixins = capabilityMixins;
    this.#suppliedMixins = suppliedMixins;
    this.#declarations = declarations;
    this.#references = references;
    this.#documentScope = documentScope;
    this.#scopes = scopes;
  }

  suppliedMixinOf(node: SyntaxNode): CapabilityMixin | undefined {
    return this.#suppliedMixins.get(node);
  }

  declaredSymbol(node: SyntaxNode): PslSymbol | undefined {
    return this.#declarations.get(node);
  }

  symbolForNode(node: SyntaxNode): Resolution | undefined {
    return this.#references.get(node);
  }

  scopeAt(node: SyntaxNode): Scope {
    return node.findAncestor((ancestor) => this.#scopes.get(ancestor)) ?? this.#documentScope;
  }
}

class ScopeStack {
  readonly #base: Scope;
  readonly #scopes: Scope[];

  constructor(base: Scope) {
    this.#base = base;
    this.#scopes = [base];
  }

  current(): Scope {
    return this.#scopes[this.#scopes.length - 1] ?? this.#base;
  }

  push(scope: Scope): void {
    this.#scopes.push(scope);
  }

  pop(): void {
    this.#scopes.pop();
  }
}

const FIELD_MIXIN_KEYWORDS: ReadonlySet<string> = new Set(['model', 'type']);

function hasFields(mixin: MixinSymbol): boolean {
  return FIELD_MIXIN_KEYWORDS.has(mixin.keyword);
}

function walkFieldOwners(
  symbolTable: SymbolTable,
  stack: ScopeStack,
  binder: Binder,
  visit: (owner: KnownFieldOwner, namespace: NamespaceSymbol) => void,
): void {
  const visitAll = (records: NamespaceSymbol, namespace: NamespaceSymbol): void => {
    for (const entity of Object.values(records.models)) visit(entity, namespace);
    for (const entity of Object.values(records.compositeTypes)) visit(entity, namespace);
    for (const mixin of Object.values(records.mixins)) {
      if (hasFields(mixin)) visit(mixin, namespace);
    }
  };
  for (const namespace of Object.values(symbolTable.namespaces)) {
    const [declaration] = namespace.declarations;
    if (declaration !== undefined) stack.push(binder.scopeAt(declaration.node.syntax));
    visitAll(namespace, namespace);
    if (declaration !== undefined) stack.pop();
  }
}

function isWrittenIn(member: SyntaxNode, holder: { readonly node: AstNode }): boolean {
  return member.parent === holder.node.syntax;
}

function ownFields(owner: KnownFieldOwner): readonly FieldSymbol[] {
  return Object.values(owner.fields).filter((field) => isWrittenIn(field.node.syntax, owner));
}

function ownAttributes<TAttribute extends ResolvedAttribute>(holder: {
  readonly node: AstNode;
  readonly attributes: readonly TAttribute[];
}): readonly TAttribute[] {
  return holder.attributes.filter((attribute) => isWrittenIn(attribute.node.syntax, holder));
}

function declarationResolution(
  entity: ModelSymbol | CompositeTypeSymbol,
  namespace: NamespaceSymbol,
): Resolution {
  return entity.kind === 'model'
    ? { kind: 'model', symbol: entity, namespace }
    : { kind: 'compositeType', symbol: entity, namespace };
}

export function createBinder(input: CreateBinderInput): BinderResult {
  const { symbolTable, sources, context, capabilityMixins } = input;
  const contributions = context.authoringContributions;
  const describeUnsupportedAttributeFactory = resolveDescribeUnsupportedAttribute(
    context.pslDiagnostics,
  );
  const describeUnresolvedTypeFactory = resolveDescribeUnresolvedType(context.pslDiagnostics);

  return bind({
    sources,
    symbolTable,
    contributedTypes: contributions.type,
    capabilityMixins,
    attributeSpecs: assembleAttributeSpecs(contributions),
    pslBlockDescriptors: contributions.pslBlockDescriptors,
    defaultFunctionRegistry: context.controlMutationDefaults.defaultFunctionRegistry,
    generatorFunctions: context.generatorFunctions,
    dataTypes: context.dataTypes,
    ...(describeUnsupportedAttributeFactory !== undefined
      ? { describeUnsupportedAttribute: describeUnsupportedAttributeFactory(sources) }
      : {}),
    ...(describeUnresolvedTypeFactory !== undefined
      ? { describeUnresolvedType: describeUnresolvedTypeFactory(contributions) }
      : {}),
  });
}

function bind(options: BindingInputs): BinderResult {
  const {
    sources,
    symbolTable,
    contributedTypes,
    capabilityMixins,
    attributeSpecs,
    defaultFunctionRegistry,
    generatorFunctions,
    dataTypes,
    describeUnsupportedAttribute,
    describeUnresolvedType,
  } = options;
  const pslBlockDescriptors = options.pslBlockDescriptors ?? {};
  const contributed = contributedScope(contributedTypeScope(contributedTypes));
  const document = documentScope(symbolTable, contributed);
  const stack = new ScopeStack(document);
  const scopes = new WeakMap<SyntaxNode, Scope>();
  const declarations = new WeakMap<SyntaxNode, PslSymbol>();
  const references = new WeakMap<SyntaxNode, Resolution>();
  const diagnostics: ParseDiagnostic[] = [];
  const suppliedAt = new WeakMap<SyntaxNode, CapabilityMixin>();
  const binder = new PslBinder(
    capabilityMixins,
    suppliedAt,
    declarations,
    references,
    document,
    scopes,
  );

  const baseScope = namedTypeBaseScope(symbolTable, contributed);
  for (const symbol of Object.values(symbolTable.namedTypes)) {
    declarations.set(symbol.node.syntax, symbol);
    const declaredName = symbol.node.name()?.syntax;
    if (declaredName !== undefined) references.set(declaredName, { kind: 'namedType', symbol });
    const name = symbol.node.typeAnnotation()?.name();
    const outcome = resolveTypeReference(name, baseScope, references);
    if (name === undefined || outcome === undefined) continue;
    references.set(name.syntax, outcome.resolution);
    bindEntityConstructorArgument(symbol, outcome.resolution, {
      scope: baseScope,
      sources,
      references,
      diagnostics,
    });
  }
  for (const namespace of Object.values(symbolTable.namespaces)) {
    const scope =
      namespace === symbolTable.defaultNamespace ? document : namespaceScope(namespace, document);
    for (const declaration of namespace.declarations) {
      declarations.set(declaration.node.syntax, namespace);
      scopes.set(declaration.node.syntax, scope);
      const declaredName = declaration.node.name()?.syntax;
      if (declaredName !== undefined) {
        references.set(declaredName, { kind: 'namespace', symbol: namespace });
      }
    }
    for (const symbol of Object.values(namespace.blocks)) {
      declarations.set(symbol.node.syntax, symbol);
      const declaredName = symbol.node.name()?.syntax;
      if (declaredName !== undefined) {
        references.set(declaredName, { kind: 'block', symbol, namespace });
      }
    }
    for (const symbol of Object.values(namespace.mixins)) {
      declarations.set(symbol.node.syntax, symbol);
      const declaredName = symbol.node.name()?.syntax;
      if (declaredName !== undefined) {
        references.set(declaredName, { kind: 'mixin', symbol, namespace });
      }
    }
  }
  const included = new Map<SyntaxNode, IncludedMixin>();
  const suppliedMixins = new Map(capabilityMixins.map((mixin) => [mixin.name, mixin] as const));
  const inclusionContext = {
    sources,
    references,
    diagnostics,
    included,
    suppliedMixins,
    suppliedAt,
  };
  for (const namespace of Object.values(symbolTable.namespaces)) {
    const [declaration] = namespace.declarations;
    const scope = declaration === undefined ? document : binder.scopeAt(declaration.node.syntax);
    bindInclusions(namespace, scope, inclusionContext);
  }
  if (symbolTable.capabilities !== undefined) {
    bindHolderInclusions(symbolTable.capabilities, document, inclusionContext);
  }
  diagnostics.push(
    ...placeMixinMembers({
      symbolTable,
      sources,
      mixinOf: (inclusion) => included.get(inclusion.syntax),
      suppliedMixinNames: capabilityMixins.map(({ name }) => name),
    }),
  );

  // Attributes are parsed in a second walk once every field type is bound.
  // @relation(references: [x]) reads the referenced model's fields, and that
  // model may be declared further down the file.
  walkFieldOwners(symbolTable, stack, binder, (entity, namespace) => {
    if (entity.kind !== 'mixin') {
      declarations.set(entity.node.syntax, entity);
      const declaredName = entity.node.name()?.syntax;
      if (declaredName !== undefined) {
        references.set(declaredName, declarationResolution(entity, namespace));
      }
    }
    for (const field of ownFields(entity)) {
      declarations.set(field.node.syntax, field);
      const fieldName = field.node.name()?.syntax;
      if (fieldName !== undefined) references.set(fieldName, { kind: 'field', symbol: field });
      const node = typeReferenceNode(field);
      if (node === undefined) continue;
      const name = field.node.typeAnnotation()?.name();
      const scope = stack.current();
      const outcome = resolveTypeReference(name, scope, references, (written) =>
        describeUnresolvedType?.({
          field,
          owner: entity,
          written,
          isDeclared: (declaredName) => declaredInSchema(scope, declaredName),
        }),
      );
      if (outcome === undefined) continue;
      references.set(node, outcome.resolution);
      bindEntityConstructorArgument(field, outcome.resolution, {
        scope: stack.current(),
        sources,
        references,
        diagnostics,
      });
      if (outcome.message !== undefined) {
        diagnostics.push({
          code: PSL_UNRESOLVED_REFERENCE,
          message: outcome.message,
          data: {
            reference: 'type',
            name: outcome.name,
            constructorCall: field.typeConstructor !== undefined,
          },
          ...diagnosticSource(sources, node).at(),
        });
      }
    }
  });

  walkFieldOwners(symbolTable, stack, binder, (entity) => {
    const context = {
      owner: entity,
      scope: stack.current(),
      references,
      diagnostics,
      symbolTable,
      sources,
      describeUnsupportedAttribute,
    };
    const specContext =
      entity.kind === 'model' || (entity.kind === 'mixin' && entity.keyword === 'model')
        ? {
            symbols: symbolTable,
            model: entity,
            defaultFunctionRegistry,
            generatorFunctions,
            dataTypes,
          }
        : undefined;
    bindAttributes(
      entity,
      ownAttributes(entity),
      attributeSpecs.model,
      (factory) => (specContext === undefined ? undefined : factory(specContext)),
      { ...context, field: undefined },
    );
    for (const field of ownFields(entity)) {
      bindAttributes(
        field,
        field.attributes,
        attributeSpecs.field,
        (factory) => {
          if (specContext === undefined) return undefined;
          const node = typeReferenceNode(field);
          const typeResolution = node === undefined ? undefined : references.get(node);
          const contributedType = contributedTypeOfResolution(
            typeResolution,
            (base) => references.get(base),
            field.typeConstructor,
          );
          return factory({ ...specContext, field, typeResolution, contributedType });
        },
        { ...context, field },
      );
    }
  });

  const blockContext = {
    pslBlockDescriptors,
    symbolTable,
    dataTypes,
    sources,
    references,
    diagnostics,
  };
  const bindBlocks = (records: NamespaceSymbol) => {
    const context = { ...blockContext, scope: stack.current() };
    for (const block of Object.values(records.blocks)) {
      bindBlock(
        {
          keyword: block.keyword,
          entries: block.entries.filter((entry) => isWrittenIn(entry.syntax, block)),
          attributes: ownAttributes(block),
        },
        context,
      );
    }
    for (const mixin of Object.values(records.mixins)) {
      if (!hasFields(mixin)) bindBlock(mixin, context);
    }
  };
  for (const namespace of Object.values(symbolTable.namespaces)) {
    const [declaration] = namespace.declarations;
    if (declaration !== undefined) stack.push(binder.scopeAt(declaration.node.syntax));
    bindBlocks(namespace);
    if (declaration !== undefined) stack.pop();
  }

  return { binder, diagnostics };
}

interface InclusionContext {
  readonly sources: PslSources;
  readonly references: WeakMap<SyntaxNode, Resolution>;
  readonly diagnostics: ParseDiagnostic[];
  readonly included: Map<SyntaxNode, IncludedMixin>;
  readonly suppliedMixins: ReadonlyMap<string, CapabilityMixin>;
  readonly suppliedAt: WeakMap<SyntaxNode, CapabilityMixin>;
}

const CAPABILITIES_KEYWORD = 'capabilities';

type InclusionHolder = ModelSymbol | CompositeTypeSymbol | BlockSymbol | CapabilitiesSymbol;

function reportInclusion(
  ctx: InclusionContext,
  code: string,
  message: string,
  inclusion: MixinInclusionAst,
): void {
  ctx.diagnostics.push({
    code,
    message,
    ...diagnosticSource(ctx.sources, inclusion.syntax).at(),
  });
}

function bindInclusions(records: NamespaceSymbol, scope: Scope, ctx: InclusionContext): void {
  for (const mixin of Object.values(records.mixins)) {
    for (const inclusion of mixin.node.inclusions()) {
      if (inclusion.name() === undefined) continue;
      reportInclusion(
        ctx,
        hasFields(mixin)
          ? 'PSL_INVALID_MODEL_MEMBER'
          : mixin.keyword === CAPABILITIES_KEYWORD
            ? 'PSL_INVALID_CAPABILITIES_MEMBER'
            : 'PSL_INVALID_EXTENSION_BLOCK_MEMBER',
        'A mixin cannot include another mixin',
        inclusion,
      );
    }
  }
  const holders = [
    ...Object.values(records.models),
    ...Object.values(records.compositeTypes),
    ...Object.values(records.blocks),
  ];
  for (const holder of holders) bindHolderInclusions(holder, scope, ctx);
}

function holderKeyword(holder: InclusionHolder): string {
  switch (holder.kind) {
    case 'model':
      return 'model';
    case 'compositeType':
      return 'type';
    case 'capabilities':
      return CAPABILITIES_KEYWORD;
    default:
      return holder.keyword;
  }
}

function wrongKeywordCode(holder: InclusionHolder): string {
  switch (holder.kind) {
    case 'block':
      return 'PSL_INVALID_EXTENSION_BLOCK_MEMBER';
    case 'capabilities':
      return 'PSL_INVALID_CAPABILITIES_MEMBER';
    default:
      return 'PSL_INVALID_MODEL_MEMBER';
  }
}

function bindHolderInclusions(holder: InclusionHolder, scope: Scope, ctx: InclusionContext): void {
  const keyword = holderKeyword(holder);
  for (const inclusion of holder.node.inclusions()) {
    const reference = inclusion.name();
    const outcome = resolveTypeReference(reference, scope, ctx.references, undefined, 'inclusion');
    if (reference === undefined || outcome === undefined) continue;
    const { resolution } = outcome;
    const included = includedMixin(resolution) ?? suppliedMixinNamed(reference, resolution, ctx);
    if (included === undefined) {
      const name = printSyntax(reference.syntax);
      ctx.references.set(reference.syntax, { kind: 'unresolved', name });
      reportInclusion(
        ctx,
        PSL_UNRESOLVED_REFERENCE,
        hiddenSuppliedMixinMessage(reference, resolution, ctx) ??
          mixinNotFoundMessage(name, holder, ctx),
        inclusion,
      );
      continue;
    }
    if (included.kind === 'mixin') ctx.references.set(reference.syntax, resolution);
    else ctx.suppliedAt.set(reference.syntax, included.symbol);
    const mixinKeyword = included.kind === 'mixin' ? included.symbol.keyword : CAPABILITIES_KEYWORD;
    if (mixinKeyword === keyword) {
      ctx.included.set(inclusion.syntax, included);
      continue;
    }
    reportInclusion(
      ctx,
      wrongKeywordCode(holder),
      `Mixin "${included.symbol.name}" is for "${mixinKeyword}" blocks, not "${keyword}" blocks`,
      inclusion,
    );
  }
}

/** In a `capabilities` block, the message lists the mixins the contract source supplies, the names a typo most likely meant. */
function mixinNotFoundMessage(
  name: string,
  holder: InclusionHolder,
  ctx: InclusionContext,
): string {
  const notFound = `Cannot find mixin "${name}"`;
  if (holder.kind !== 'capabilities' || ctx.suppliedMixins.size === 0) return notFound;
  const names = Array.from(ctx.suppliedMixins.keys());
  const last = names.pop();
  const supplied = names.length === 0 ? last : `${names.join(', ')} and ${last}`;
  return `${notFound}; the mixins this schema's source supplies are ${supplied}`;
}

function includedMixin(resolution: Resolution): IncludedMixin | undefined {
  return resolution.kind === 'mixin' ? { kind: 'mixin', symbol: resolution.symbol } : undefined;
}

/** A supplied mixin answers an unqualified name that nothing in the schema declares. */
function suppliedMixinNamed(
  reference: QualifiedNameAst,
  resolution: Resolution,
  ctx: InclusionContext,
): IncludedMixin | undefined {
  if (resolution.kind !== 'unresolved' || reference.namespace() !== undefined) return undefined;
  const name = reference.identifier()?.name();
  const mixin = name === undefined ? undefined : ctx.suppliedMixins.get(name);
  return mixin === undefined ? undefined : { kind: 'suppliedMixin', symbol: mixin };
}

/**
 * Looks past a declaration that hides a supplied mixin, only to say so in the message: the inclusion still does not resolve to the supplied mixin.
 */
function hiddenSuppliedMixinMessage(
  reference: QualifiedNameAst,
  resolution: Resolution,
  ctx: InclusionContext,
): string | undefined {
  const name = reference.identifier()?.name();
  if (name === undefined || reference.namespace() !== undefined) return undefined;
  if (!ctx.suppliedMixins.has(name)) return undefined;
  const declared = hidingDeclaration(resolution);
  if (declared === undefined) return undefined;
  const file = ctx.sources.sourceFileFor(declared.node).filename;
  return `"${name}" here is ${declared.what} declared in ${file.slice(file.lastIndexOf('/') + 1)}, not a mixin. It hides the mixin Prisma supplies under that name.`;
}

function hidingDeclaration(
  resolution: Resolution,
): { readonly what: string; readonly node: SyntaxNode } | undefined {
  switch (resolution.kind) {
    case 'model':
      return { what: 'the model', node: resolution.symbol.node.syntax };
    case 'compositeType':
      return { what: 'the composite type', node: resolution.symbol.node.syntax };
    case 'namedType':
      return { what: 'the type alias', node: resolution.symbol.node.syntax };
    case 'block':
      return { what: `the ${resolution.symbol.keyword}`, node: resolution.symbol.node.syntax };
    case 'namespace': {
      const [declaration] = resolution.symbol.declarations;
      return declaration === undefined
        ? undefined
        : { what: 'the namespace', node: declaration.node.syntax };
    }
    default:
      return undefined;
  }
}

interface ReferenceContext {
  readonly scope: Scope;
  readonly sources: PslSources;
  readonly references: WeakMap<SyntaxNode, Resolution>;
  readonly diagnostics: ParseDiagnostic[];
}

interface BlockBindContext extends ReferenceContext {
  readonly pslBlockDescriptors: AuthoringPslBlockDescriptorNamespace;
  readonly symbolTable: SymbolTable;
  readonly dataTypes: DataTypeSupport;
}

type BlockMembers = Pick<BlockSymbol, 'keyword' | 'entries' | 'attributes'>;

function bindBlock(block: BlockMembers, ctx: BlockBindContext): void {
  const descriptor = findBlockDescriptor(ctx.pslBlockDescriptors, block.keyword);
  if (descriptor === undefined) return;
  const specContext = blockSpecContext({
    symbols: ctx.symbolTable,
    dataTypes: ctx.dataTypes,
  });
  const spec = blockSpecFactoryOf(descriptor)(specContext);

  for (const entry of block.entries) {
    const key = entry.key()?.name();
    if (key === undefined) continue;
    const parameter =
      spec.mode === 'struct' && Object.hasOwn(spec.parameters, key)
        ? spec.parameters[key]
        : undefined;
    const rule = spec.mode === 'struct' ? parameter?.type : spec.value.type;
    if (parameter !== undefined) {
      const keyNode = entry.key()?.syntax;
      if (keyNode !== undefined) {
        ctx.references.set(keyNode, {
          kind: 'parameter',
          symbol: { kind: 'parameter', name: key, param: parameter },
        });
      }
    }
    const value = entry.value();
    if (rule === undefined || value === undefined) continue;
    bindExpression(rule, value, ctx);
  }

  const attributeSpecs = descriptor.attributes ?? {};
  if (Object.keys(attributeSpecs).length === 0) return;
  for (const attribute of block.attributes) {
    const factory = attributeSpecs[attribute.name];
    if (factory === undefined) continue;
    const attributeSpec = blindCast<
      BlockAttributeSpecFactory,
      'framework core cannot name AttributeSpec, so block-attribute factories transit the descriptor erased as unknown; the binder restores the factory type the descriptor surface documents'
    >(factory)(specContext);
    const attributeSymbol: AttributeSymbol = {
      kind: 'attribute',
      name: attribute.name,
      level: 'block',
      spec: attributeSpec,
    };
    const nameNode = attribute.node.name()?.syntax;
    if (nameNode !== undefined) {
      ctx.references.set(nameNode, { kind: 'attribute', symbol: attributeSymbol });
    }
    bindArguments(attribute, attributeSpec, ctx);
  }
}

function bindExpression(
  rule: InspectableArgType<never>,
  expression: ExpressionAst,
  ctx: ReferenceContext,
  modelContext?: BindContext,
): void {
  const trial = tryBindExpression(rule, expression, ctx, modelContext);
  for (const [node, resolution] of trial.references) ctx.references.set(node, resolution);
  ctx.diagnostics.push(...trial.diagnostics.values());
}

interface BindingTrial {
  readonly matched: boolean;
  readonly references: Map<SyntaxNode, Resolution>;
  readonly diagnostics: Map<SyntaxNode, ParseDiagnostic>;
}

function tryBindExpression(
  rule: InspectableArgType<never>,
  expression: ExpressionAst,
  ctx: ReferenceContext,
  modelContext?: BindContext,
): BindingTrial {
  const references = new Map<SyntaxNode, Resolution>();
  const diagnostics = new Map<SyntaxNode, ParseDiagnostic>();
  switch (rule.kind) {
    case 'oneOf': {
      for (const alternative of rule.alternatives) {
        const trial = tryBindExpression(alternative, expression, ctx, modelContext);
        if (trial.matched) return trial;
        for (const [node, diagnostic] of trial.diagnostics) diagnostics.set(node, diagnostic);
        for (const [node, resolution] of trial.references) {
          if (resolution.kind === 'unresolved') {
            references.set(node, resolution);
          }
        }
      }
      return { matched: false, references, diagnostics };
    }
    case 'list':
    case 'record': {
      const children =
        rule.kind === 'list'
          ? ArrayLiteralAst.cast(expression.syntax)?.elements()
          : recordValues(expression);
      if (children === undefined) return { matched: false, references, diagnostics };
      let matched = true;
      for (const child of children) {
        const trial = tryBindExpression(rule.of, child, ctx, modelContext);
        matched = trial.matched && matched;
        for (const [node, resolution] of trial.references) references.set(node, resolution);
        for (const [node, diagnostic] of trial.diagnostics) diagnostics.set(node, diagnostic);
      }
      return { matched, references, diagnostics };
    }
    case 'funcCall': {
      const call = FunctionCallAst.cast(expression.syntax);
      const name = call?.name();
      if (
        call === undefined ||
        name === undefined ||
        name.dot() !== undefined ||
        name.colon() !== undefined ||
        name.identifier()?.name() !== rule.name
      )
        return { matched: false, references, diagnostics };
      const functionSymbol: FunctionSymbol = {
        kind: 'function',
        name: rule.name,
        signature: rule.signature,
      };
      references.set(name.syntax, { kind: 'function', symbol: functionSymbol });
      let matched = true;
      let positional = 0;
      for (const arg of call.args()) {
        const key = arg.name()?.name();
        const parameter = argumentParameter(
          rule.signature,
          key,
          key === undefined ? positional++ : positional,
        );
        if (parameter === undefined) {
          matched = false;
          continue;
        }
        if (key !== undefined) {
          const keyNode = arg.name()?.syntax;
          if (keyNode !== undefined) {
            references.set(keyNode, {
              kind: 'parameter',
              symbol: { kind: 'parameter', name: key, param: parameter },
            });
          }
        }
        const value = arg.value();
        if (value === undefined) {
          matched = false;
          continue;
        }
        const trial = tryBindExpression(parameter.type, value, ctx, modelContext);
        matched = trial.matched && matched;
        for (const [node, resolution] of trial.references) references.set(node, resolution);
        for (const [node, diagnostic] of trial.diagnostics) diagnostics.set(node, diagnostic);
      }
      return { matched, references, diagnostics };
    }
    case 'identifier': {
      if (rule.name === undefined) return { matched: true, references, diagnostics };
      const node = expression.syntax;
      const value = IdentifierAst.cast(node)?.name();
      if (value !== rule.name) return { matched: false, references, diagnostics };
      references.set(node, {
        kind: 'constant',
        symbol: { kind: 'constant', name: rule.name, documentation: rule.documentation },
      });
      return { matched: true, references, diagnostics };
    }
    case 'entityRef': {
      const node = expression.syntax;
      const written = writtenEntityReference(node);
      if (written === undefined) return { matched: false, references, diagnostics };
      const failures: ParseDiagnostic[] = [];
      const resolution = resolveEntity(written, node, { ...ctx, diagnostics: failures });
      references.set(node, resolution);
      for (const diagnostic of failures) diagnostics.set(node, diagnostic);
      return {
        matched: resolution.kind !== 'unresolved',
        references,
        diagnostics,
      };
    }
    case 'fieldRef': {
      const node = expression.syntax;
      const name = IdentifierAst.cast(node)?.name();
      if (name === undefined || modelContext === undefined)
        return { matched: false, references, diagnostics };
      const failures: ParseDiagnostic[] = [];
      const resolution = resolveOwnerField(name, node, { ...modelContext, diagnostics: failures });
      references.set(node, resolution);
      for (const diagnostic of failures) diagnostics.set(node, diagnostic);
      return {
        matched: resolution.kind !== 'unresolved',
        references,
        diagnostics,
      };
    }
    case 'referencedFieldRef': {
      const node = expression.syntax;
      const name = IdentifierAst.cast(node)?.name();
      if (name === undefined || modelContext === undefined)
        return { matched: false, references, diagnostics };
      const failures: ParseDiagnostic[] = [];
      const resolution = resolveReferencedField(name, node, {
        ...modelContext,
        diagnostics: failures,
      });
      references.set(node, resolution);
      for (const diagnostic of failures) diagnostics.set(node, diagnostic);
      return {
        matched: resolution.kind !== 'unresolved',
        references,
        diagnostics,
      };
    }
    case 'str':
    case 'json': {
      const matched = StringLiteralExprAst.cast(expression.syntax) !== undefined;
      return { matched, references, diagnostics };
    }
    case 'num':
    case 'int': {
      const matched = NumberLiteralExprAst.cast(expression.syntax) !== undefined;
      return { matched, references, diagnostics };
    }
    case 'bool': {
      const matched = BooleanLiteralExprAst.cast(expression.syntax) !== undefined;
      return { matched, references, diagnostics };
    }
    case 'null': {
      const matched = IdentifierAst.cast(expression.syntax)?.name() === 'null';
      return { matched, references, diagnostics };
    }
    case 'taggedLiteral': {
      const matched = TaggedLiteralExprAst.cast(expression.syntax) !== undefined;
      return { matched, references, diagnostics };
    }
    case 'dataTypeValue': {
      const matched = isWrittenLiteral(readWrittenScalar(expression));
      return { matched, references, diagnostics };
    }
    case 'rejecting':
      return { matched: false, references, diagnostics };
    default:
      rule.kind satisfies FutureCase;
      return { matched: false, references, diagnostics };
  }
}

function recordValues(expression: ExpressionAst): Iterable<ExpressionAst> | undefined {
  const record = ObjectLiteralExprAst.cast(expression.syntax);
  if (record === undefined) return undefined;
  return (function* () {
    for (const field of record.fields()) {
      const value = field.value();
      if (value !== undefined) yield value;
    }
  })();
}

interface BindContext extends ReferenceContext {
  readonly owner: KnownFieldOwner;
  readonly field: FieldSymbol | undefined;
  readonly describeUnsupportedAttribute: DescribeUnsupportedAttribute | undefined;
}

function bindAttributes<Factory>(
  holder: KnownFieldOwner | FieldSymbol,
  attributes: readonly ResolvedAttribute[],
  specs: Readonly<Record<string, Factory>>,
  instantiate: (factory: Factory) => BoundSpec | undefined,
  ctx: BindContext,
): void {
  const level = holder.kind === 'field' ? 'field' : 'model';
  attributes.forEach((attribute) => {
    const factory = own(specs, attribute.name);
    if (factory === undefined) {
      const diagnostic = ctx.describeUnsupportedAttribute?.({
        attribute,
        level,
        owner: ctx.owner,
        field: level === 'field' ? ctx.field : undefined,
      });
      if (diagnostic !== undefined) ctx.diagnostics.push(diagnostic);
      return;
    }
    const spec = instantiate(factory);
    if (spec === undefined) return;
    const attributeSymbol: AttributeSymbol = {
      kind: 'attribute',
      name: attribute.name,
      level,
      spec,
    };
    const nameNode = attribute.node.name()?.syntax;
    if (nameNode !== undefined) {
      ctx.references.set(nameNode, { kind: 'attribute', symbol: attributeSymbol });
    }
    bindArguments(attribute, spec, ctx, ctx);
  });
}

function bindArguments(
  attribute: ResolvedAttribute,
  spec: BindingArguments,
  ctx: ReferenceContext,
  modelContext?: BindContext,
): void {
  const rawArgs = Array.from(attribute.node.argList()?.args() ?? []);
  let positional = 0;
  attribute.args.forEach((arg, index) => {
    const parameter = argumentParameter(
      spec,
      arg.name,
      arg.name === undefined ? positional++ : positional,
    );
    if (parameter === undefined) return;
    if (arg.name !== undefined) {
      const keyNode = rawArgs[index]?.name()?.syntax;
      if (keyNode !== undefined) {
        ctx.references.set(keyNode, {
          kind: 'parameter',
          symbol: { kind: 'parameter', name: arg.name, param: parameter },
        });
      }
    }
    if (arg.expression === undefined) return;
    bindExpression(parameter.type, arg.expression, ctx, modelContext);
  });
}

interface BindingArguments {
  readonly positional?: readonly PositionalParam<unknown, never>[];
  readonly named?: Readonly<Record<string, Param<unknown, never>>>;
}

function argumentParameter(
  spec: BindingArguments,
  name: string | undefined,
  position: number,
): Param<unknown, never> | undefined {
  if (name === undefined) return spec.positional?.[position];
  return spec.named === undefined ? undefined : own(spec.named, name);
}

function resolveOwnerField(name: string, node: SyntaxNode, ctx: BindContext): Resolution {
  const field = ctx.owner.fields[name];
  if (field !== undefined) return { kind: 'field', symbol: field };
  report(`Cannot find field "${name}" on "${ctx.owner.name}"`, node, ctx, 'field');
  return { kind: 'unresolved', name };
}

function resolveReferencedField(name: string, node: SyntaxNode, ctx: BindContext): Resolution {
  const declaring = ctx.field;
  if (declaring === undefined) return { kind: 'unresolved', name };
  if (declaring.typeContractSpaceId !== undefined) return { kind: 'crossSpace' };
  const typeNode = typeReferenceNode(declaring);
  const target = typeNode === undefined ? undefined : ctx.references.get(typeNode);
  const fields = targetFields(target);
  const field = fields?.[name];
  if (field !== undefined) return { kind: 'field', symbol: field };
  report(
    `Cannot find field "${name}" on the type of "${ctx.owner.name}.${declaring.name}"`,
    node,
    ctx,
    'field',
  );
  return { kind: 'unresolved', name };
}

function targetFields(
  target: Resolution | undefined,
): Readonly<Record<string, FieldSymbol>> | undefined {
  if (target === undefined) return undefined;
  if (target.kind === 'model' || target.kind === 'compositeType') return target.symbol.fields;
  return undefined;
}

function bindEntityConstructorArgument(
  symbol: FieldSymbol | NamedTypeSymbol,
  type: Resolution,
  ctx: ReferenceContext,
): void {
  if (type.kind !== 'contributedType') return;
  const descriptor = type.symbol.descriptor;
  const index = descriptor.kind === 'typeConstructor' ? descriptor.entityRefArg?.index : undefined;
  if (index === undefined) return;
  const positional = symbol.typeConstructor?.args.filter((arg) => arg.kind === 'positional');
  const node = positional?.[index]?.expression?.syntax;
  const written = node === undefined ? undefined : writtenEntityReference(node);
  if (node === undefined || written === undefined) return;
  ctx.references.set(node, resolveEntity(written, node, ctx));
}

function resolveEntity(
  written: WrittenEntityReference,
  node: SyntaxNode,
  ctx: ReferenceContext,
): Resolution {
  const found =
    written.namespace === undefined
      ? ctx.scope.lookup(written.name)
      : resolveQualified(
          entityQualifier(node),
          written.namespace,
          written.name,
          ctx.scope,
          ctx.references,
        );
  if (found === undefined) {
    const name = describeWrittenEntityReference(written);
    if (written.name !== '') report(`Cannot find entity "${name}"`, node, ctx, 'entity');
    return { kind: 'unresolved', name };
  }
  if ('badQualifier' in found) {
    report(found.badQualifier, node, ctx, 'entity');
    return { kind: 'unresolved', name: found.qualifier };
  }
  return found;
}

function report(
  message: string,
  node: SyntaxNode,
  ctx: ReferenceContext,
  reference: 'field' | 'entity',
): void {
  ctx.diagnostics.push({
    code: PSL_UNRESOLVED_REFERENCE,
    message,
    data: { reference },
    ...diagnosticSource(ctx.sources, node).at(),
  });
}

interface TypeReferenceOutcome {
  readonly resolution: Resolution;
  readonly message?: string;
  readonly name?: string;
}

interface ResolutionSink {
  set(node: SyntaxNode, resolution: Resolution): unknown;
}

function entityQualifier(node: SyntaxNode): IdentifierAst | undefined {
  const path = PathExprAst.cast(node);
  if (path === undefined) return undefined;
  const [qualifier] = path.segments();
  return qualifier;
}

function bindQualifier(
  qualifier: IdentifierAst | undefined,
  scope: Scope,
  references: ResolutionSink,
): ScopeResolution | undefined {
  const id = qualifier?.name();
  if (qualifier === undefined || id === undefined) return undefined;
  const resolution = scope.lookup(id);
  if (resolution !== undefined && isNamespaceLike(resolution)) {
    references.set(qualifier.syntax, resolution);
  }
  return resolution;
}

function declaredInSchema(scope: Scope, name: string): boolean {
  const found = scope.lookup(name);
  return (
    found !== undefined && found.kind !== 'contributedType' && found.kind !== 'contributedNamespace'
  );
}

function resolveTypeReference(
  reference: QualifiedNameAst | undefined,
  scope: Scope,
  references: ResolutionSink,
  describeUnresolved?: (written: string) => string | undefined,
  place: LookupPlace = 'type',
): TypeReferenceOutcome | undefined {
  if (reference === undefined || reference.isOverQualified()) return undefined;
  if (reference.space() !== undefined) return { resolution: { kind: 'crossSpace' } };
  const name = reference.identifier()?.name();
  if (name === undefined || name === '') return undefined;
  const qualifier = reference.namespace();
  const namespaceId = qualifier?.name();
  const found =
    namespaceId === undefined
      ? scope.lookup(name, place)
      : resolveQualified(qualifier, namespaceId, name, scope, references);
  if (found === undefined) {
    const written = namespaceId === undefined ? name : `${namespaceId}.${name}`;
    const message =
      describeUnresolved?.(written) ??
      (namespaceId === undefined ? undefined : missingFromNamespace(scope, namespaceId, name)) ??
      `Cannot find type "${written}"`;
    return {
      resolution: { kind: 'unresolved', name: written },
      message,
      name: written,
    };
  }
  if ('badQualifier' in found) {
    return {
      resolution: { kind: 'unresolved', name: found.qualifier },
      message: found.badQualifier,
      name: found.qualifier,
    };
  }
  if (
    found.kind === 'namespace' ||
    found.kind === 'contributedNamespace' ||
    found.kind === 'mixin'
  ) {
    const written = namespaceId === undefined ? name : `${namespaceId}.${name}`;
    const kind = found.kind === 'mixin' ? 'mixin' : 'namespace';
    return {
      resolution: found,
      message: `"${written}" is a ${kind}; a type reference must name a model, composite type, enum, or type alias`,
      name: written,
    };
  }
  return { resolution: found };
}

interface BadQualifier {
  readonly badQualifier: string;
  readonly qualifier: string;
}

const TYPE_MEMBER_KINDS: ReadonlySet<string> = new Set([
  'contributedType',
  'model',
  'compositeType',
  'namedType',
]);

/** The message for a type the nearest namespace named `namespaceId` does not have, listing the types it has; `undefined` when no namespace has that name. */
function missingFromNamespace(scope: Scope, namespaceId: string, name: string): string | undefined {
  const nearest = scope.lookupQualified(namespaceId, name);
  if (nearest === undefined) return undefined;
  const types = [...memberEntries(nearest.qualifier)]
    .filter(([, member]) => TYPE_MEMBER_KINDS.has(member.kind))
    .map(([member]) => member)
    .sort();
  const missing = `Cannot find type "${name}" in namespace "${namespaceId}".`;
  return types.length === 0 ? missing : `${missing} It has: ${types.join(', ')}.`;
}

/** `namespaceId.name` from the nearest namespace that has the member; otherwise the member is missing from the nearest namespace of that name, or, when no namespace has that name, the nearest entry of that name says why for its diagnostic. */
function resolveQualified(
  qualifier: IdentifierAst | undefined,
  namespaceId: string,
  name: string,
  scope: Scope,
  references: ResolutionSink,
): ScopeResolution | BadQualifier | undefined {
  const nearest = scope.lookupQualified(namespaceId, name);
  if (nearest === undefined) {
    return qualifiedMember(namespaceId, name, bindQualifier(qualifier, scope, references));
  }
  if (qualifier !== undefined) references.set(qualifier.syntax, nearest.qualifier);
  return nearest.member;
}

function qualifiedMember(
  namespaceId: string,
  name: string,
  qualifier: ScopeResolution | undefined,
): ScopeResolution | BadQualifier | undefined {
  if (qualifier === undefined) return undefined;
  if (!isNamespaceLike(qualifier)) {
    return {
      badQualifier: `"${namespaceId}" is ${describeQualifier(qualifier)}, not a namespace`,
      qualifier: namespaceId,
    };
  }
  return lookupMember(qualifier, name);
}

function describeQualifier(resolution: ScopeResolution): string {
  switch (resolution.kind) {
    case 'model':
      return 'a model';
    case 'compositeType':
      return 'a composite type';
    case 'namedType':
      return 'a type alias';
    case 'block':
      return `${resolution.symbol.keyword === 'enum' ? 'an' : 'a'} ${resolution.symbol.keyword}`;
    default:
      return 'a scalar type';
  }
}

function own<T>(record: Record<string, T>, name: string): T | undefined {
  return Object.hasOwn(record, name) ? record[name] : undefined;
}
