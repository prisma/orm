import type { CapabilityMixin } from '@internal/config/config-types';
import type { PslSpan } from '@internal/framework-components/psl-ast';
import type { ParseDiagnostic } from './parse';
import {
  nodePslSpan,
  type ResolvedAttribute,
  type ResolvedTypeConstructorCall,
  readResolvedAttributes,
  readResolvedConstructorCall,
} from './resolve';
import type { PslSources, Range } from './source-file';
import { type FieldAttributeAst, ModelAttributeAst } from './syntax/ast/attributes';
import {
  type CapabilitiesBlockAst,
  CapabilityKeyAst,
  CompositeTypeDeclarationAst,
  capabilitiesBlocksOf,
  capabilityKeysOf,
  type DocumentAst,
  FieldDeclarationAst,
  GenericBlockDeclarationAst,
  KeyValuePairAst,
  MixinDeclarationAst,
  type MixinInclusionAst,
  ModelDeclarationAst,
  type NamedTypeDeclarationAst,
  NamespaceDeclarationAst,
  TypesBlockAst,
} from './syntax/ast/declarations';
import type { IdentifierAst } from './syntax/ast/identifier';
import { type SyntaxNode, SyntaxToken } from './syntax/red';

export type {
  ResolvedAttribute,
  ResolvedAttributeArg,
  ResolvedTypeConstructorCall,
} from './resolve';

export interface SymbolTable {
  readonly defaultNamespace: NamespaceSymbol;
  readonly namespaces: Record<string, NamespaceSymbol>;
  readonly namedTypes: Record<string, NamedTypeSymbol>;
  /** The contract's `capabilities` block. When the contract has more than one, each is reported and this is the first. */
  readonly capabilities?: CapabilitiesSymbol;
}

interface NamespaceDeclaration {
  readonly node: NamespaceDeclarationAst;
  readonly span: PslSpan;
}

/** `NamespaceSymbol` with a writable `declarations` array: `buildSymbolTable` appends each `namespace` block it reads, and returns the namespace as the read-only `NamespaceSymbol`. */
interface MutableNamespaceSymbol extends NamespaceSymbol {
  readonly declarations: NamespaceDeclaration[];
}

export interface NamespaceSymbol {
  readonly kind: 'namespace';
  readonly id: string;
  readonly name: string;
  readonly declarations: readonly NamespaceDeclaration[];
  readonly models: Record<string, ModelSymbol>;
  readonly compositeTypes: Record<string, CompositeTypeSymbol>;
  readonly blocks: Record<string, BlockSymbol>;
  readonly mixins: Record<string, MixinSymbol>;
}

export interface ModelSymbol {
  readonly kind: 'model';
  readonly name: string;
  readonly node: ModelDeclarationAst;
  readonly span: PslSpan;
  fields: Record<string, FieldSymbol>;
  attributes: readonly ResolvedAttribute<ModelAttributeAst>[];
}

export interface CompositeTypeSymbol {
  readonly kind: 'compositeType';
  readonly name: string;
  readonly node: CompositeTypeDeclarationAst;
  readonly span: PslSpan;
  fields: Record<string, FieldSymbol>;
  attributes: readonly ResolvedAttribute<ModelAttributeAst>[];
}

export interface BlockSymbol {
  readonly kind: 'block';
  readonly name: string;
  readonly keyword: string;
  readonly node: GenericBlockDeclarationAst;
  readonly span: PslSpan;
  entries: readonly KeyValuePairAst[];
  attributes: readonly ResolvedAttribute<ModelAttributeAst>[];
}

export interface MixinSymbol {
  readonly kind: 'mixin';
  readonly name: string;
  readonly keyword: string;
  readonly node: MixinDeclarationAst;
  readonly span: PslSpan;
  readonly fields: Record<string, FieldSymbol>;
  readonly entries: readonly KeyValuePairAst[];
  /** The keys of a `capabilities` mixin; absent for every other mixin. */
  readonly keys?: readonly CapabilityKeySymbol[];
  readonly attributes: readonly ResolvedAttribute<ModelAttributeAst>[];
}

/**
 * The contract's `capabilities` block. Its `keys` are the keys written in it until the binder is created; from then on they are every key the block provides, its inclusions placed.
 */
export interface CapabilitiesSymbol {
  readonly kind: 'capabilities';
  readonly node: CapabilitiesBlockAst;
  readonly span: PslSpan;
  keys: readonly CapabilityKeySymbol[];
  /**
   * Whether `keys` is the whole list the author meant. Meaningful only after `createBinder`, which sets it: false when a key was refused by the parser, an inclusion could not be placed, or the block has no keys. Each case is reported where it is found, and a partial list must not be read as the contract's.
   */
  complete: boolean;
}

/**
 * A capability key a block provides, and where it is written: the key itself, in the block or in a mixin the schema declares, or, for a key of a mixin the source supplies, the inclusion that placed it.
 */
export interface CapabilityKeySymbol {
  readonly kind: 'capabilityKey';
  readonly key: string;
  readonly node: CapabilityKeyAst | MixinInclusionAst;
  readonly span: PslSpan;
}

export interface ResolvedNamedTypeBinding {
  readonly baseType?: string;
  readonly typeConstructor?: ResolvedTypeConstructorCall;
  readonly isConstructor: boolean;
  readonly attributes: readonly ResolvedAttribute<FieldAttributeAst>[];
}

/**
 * A `types {}` binding, collected without classification: whether the binding
 * refines a target scalar is pronounced by the interpreter
 * (`resolveNamedTypeDeclarations`), not by the family-blind symbol table.
 */
export interface NamedTypeSymbol extends ResolvedNamedTypeBinding {
  readonly kind: 'namedType';
  readonly name: string;
  readonly node: NamedTypeDeclarationAst;
  readonly span: PslSpan;
}

export interface FieldSymbol {
  readonly kind: 'field';
  readonly name: string;
  readonly node: FieldDeclarationAst;
  readonly span: PslSpan;
  readonly typeName: string;
  readonly typeNamespaceId?: string;
  readonly typeContractSpaceId?: string;
  readonly optional: boolean;
  readonly list: boolean;
  /** Element-nullability axis (`Foo?[]`); meaningful only when {@link list}. */
  readonly elementOptional: boolean;
  readonly typeConstructor?: ResolvedTypeConstructorCall;
  readonly attributes: readonly ResolvedAttribute<FieldAttributeAst>[];
  /** Prevents cascading unsupported-type diagnostics after invalid qualification. */
  readonly malformedType?: boolean;
}

export interface BuildSymbolTableOptions {
  readonly documents: readonly DocumentAst[];
  readonly sources: PslSources;
  readonly defaultNamespaceId: string;
}

export interface SymbolTableResult {
  readonly symbolTable: SymbolTable;
  readonly diagnostics: readonly ParseDiagnostic[];
}

/**
 * Owns duplicate-declaration detection for all PSL scopes; downstream consumers
 * should consume first-wins symbols rather than re-emitting duplicate diagnostics.
 */
export function buildSymbolTable(options: BuildSymbolTableOptions): SymbolTableResult {
  const { documents, sources, defaultNamespaceId } = options;
  const diagnostics: ParseDiagnostic[] = [];

  const namespaces: Record<string, MutableNamespaceSymbol> = Object.create(null);
  const namedTypes: Record<string, NamedTypeSymbol> = Object.create(null);
  const blocks: Record<string, BlockSymbol> = Object.create(null);
  const models: Record<string, ModelSymbol> = Object.create(null);
  const compositeTypes: Record<string, CompositeTypeSymbol> = Object.create(null);
  const mixins: Record<string, MixinSymbol> = Object.create(null);
  const topLevelNames = new Set<string>([defaultNamespaceId]);
  const defaultNamespace: MutableNamespaceSymbol = {
    kind: 'namespace',
    id: defaultNamespaceId,
    name: defaultNamespaceId,
    declarations: [],
    models,
    compositeTypes,
    blocks,
    mixins,
  };
  namespaces[defaultNamespaceId] = defaultNamespace;
  const capabilitiesBlocks: CapabilitiesBlockAst[] = [];

  for (const document of documents) {
    const sourceFile = sources.sourceFileFor(document.syntax);
    const claim = (taken: Set<string>, name: IdentifierAst | undefined): string | undefined => {
      const text = name?.name();
      if (text === undefined) return undefined;
      if (taken.has(text)) {
        const range = nameRange(name, sources);
        if (range) {
          diagnostics.push({
            code: 'PSL_DUPLICATE_DECLARATION',
            message: `Duplicate declaration of "${text}"`,
            filename: sourceFile.filename,
            range,
          });
        }
        return undefined;
      }
      taken.add(text);
      return text;
    };

    capabilitiesBlocks.push(...capabilitiesBlocksOf(document));
    for (const declaration of document.declarations()) {
      if (declaration instanceof ModelDeclarationAst) {
        const name = claim(topLevelNames, declaration.name());
        if (name !== undefined) models[name] = buildModel(name, declaration, sources, diagnostics);
      } else if (declaration instanceof CompositeTypeDeclarationAst) {
        const name = claim(topLevelNames, declaration.name());
        if (name !== undefined) {
          compositeTypes[name] = buildCompositeType(name, declaration, sources, diagnostics);
        }
      } else if (declaration instanceof GenericBlockDeclarationAst) {
        const name = claim(topLevelNames, declaration.name());
        if (name !== undefined) {
          blocks[name] = buildBlock(name, declaration, sources);
        }
      } else if (declaration instanceof MixinDeclarationAst) {
        const name = claim(topLevelNames, declaration.name());
        if (name !== undefined) {
          mixins[name] = buildMixin(name, declaration, sources, diagnostics);
        }
      } else if (declaration instanceof NamespaceDeclarationAst) {
        const id = declaration.name()?.name();
        if (id === undefined) continue;
        let namespace = namespaces[id];
        if (namespace === undefined) {
          if (claim(topLevelNames, declaration.name()) === undefined) continue;
          namespace = {
            kind: 'namespace',
            id,
            name: id,
            declarations: [{ node: declaration, span: nodePslSpan(declaration.syntax, sources) }],
            models: Object.create(null),
            compositeTypes: Object.create(null),
            blocks: Object.create(null),
            mixins: Object.create(null),
          };
          namespaces[id] = namespace;
        } else {
          namespace.declarations.push({
            node: declaration,
            span: nodePslSpan(declaration.syntax, sources),
          });
        }
        extendNamespace(
          namespace,
          declaration,
          diagnostics,
          sources,
          namespace === defaultNamespace ? topLevelNames : new Set(),
        );
      } else if (declaration instanceof TypesBlockAst) {
        for (const binding of declaration.declarations()) {
          const name = claim(topLevelNames, binding.name());
          if (name === undefined) continue;
          const resolved = resolveNamedTypeBinding(binding, sources);
          const span = nodePslSpan(binding.syntax, sources);
          namedTypes[name] = { kind: 'namedType', name, node: binding, span, ...resolved };
        }
      }
    }
  }

  diagnostics.push(...moreThanOneCapabilitiesBlock(capabilitiesBlocks, sources));
  const [capabilitiesBlock] = capabilitiesBlocks;
  const capabilities =
    capabilitiesBlock === undefined
      ? undefined
      : buildCapabilities(capabilitiesBlock, sources, diagnostics);

  return {
    symbolTable: {
      defaultNamespace,
      namespaces,
      namedTypes,
      ...(capabilities === undefined ? {} : { capabilities }),
    },
    diagnostics,
  };
}

function buildCapabilities(
  node: CapabilitiesBlockAst,
  sources: PslSources,
  diagnostics: ParseDiagnostic[],
): CapabilitiesSymbol {
  return {
    kind: 'capabilities',
    node,
    span: nodePslSpan(node.syntax, sources),
    keys: buildCapabilityKeys(node.keys(), sources, diagnostics),
    complete: true,
  };
}

function buildCapabilityKeys(
  keys: Iterable<CapabilityKeyAst>,
  sources: PslSources,
  diagnostics: ParseDiagnostic[],
): CapabilityKeySymbol[] {
  const result: CapabilityKeySymbol[] = [];
  const present = new Set<string>();
  for (const node of keys) {
    const key = node.key();
    if (key === undefined) continue;
    if (present.has(key)) {
      diagnostics.push({
        code: 'PSL_DUPLICATE_DECLARATION',
        message: `Duplicate capability "${key}"`,
        filename: sources.sourceFileFor(node.syntax).filename,
        range: nodeRange(node.syntax, sources),
      });
      continue;
    }
    present.add(key);
    result.push({ kind: 'capabilityKey', key, node, span: nodePslSpan(node.syntax, sources) });
  }
  return result;
}

/** Each block is reported with the files of the others, so the diagnostics do not depend on the order the files are read in. */
function moreThanOneCapabilitiesBlock(
  blocks: readonly CapabilitiesBlockAst[],
  sources: PslSources,
): ParseDiagnostic[] {
  if (blocks.length < 2) return [];
  return blocks.map((block, index) => {
    const others = [
      ...new Set(
        blocks
          .filter((_, other) => other !== index)
          .map((other) => fileName(sources.sourceFileFor(other.syntax).filename)),
      ),
    ];
    const where =
      blocks.length === 2
        ? `there is another in ${others[0]}`
        : `there are others in ${listed(others)}`;
    return {
      code: 'PSL_DUPLICATE_DECLARATION',
      message: `A contract has one capabilities block, but ${where}`,
      filename: sources.sourceFileFor(block.syntax).filename,
      range: keywordRange(block, sources),
    };
  });
}

function keywordRange(block: CapabilitiesBlockAst, sources: PslSources): Range {
  const keyword = block.keyword();
  if (keyword === undefined) return nodeRange(block.syntax, sources);
  const sourceFile = sources.sourceFileFor(block.syntax);
  return {
    start: sourceFile.positionAt(keyword.offset),
    end: sourceFile.positionAt(keyword.offset + keyword.text.length),
  };
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function listed(names: readonly string[]): string {
  const last = names.at(-1);
  return names.length < 2 || last === undefined
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} and ${last}`;
}

function buildModel(
  name: string,
  node: ModelDeclarationAst,
  sources: PslSources,
  diagnostics: ParseDiagnostic[],
): ModelSymbol {
  return {
    kind: 'model',
    name,
    node,
    span: nodePslSpan(node.syntax, sources),
    fields: buildFields(name, node.fields(), sources, diagnostics),
    attributes: readResolvedAttributes(node.attributes(), sources),
  };
}

function buildCompositeType(
  name: string,
  node: CompositeTypeDeclarationAst,
  sources: PslSources,
  diagnostics: ParseDiagnostic[],
): CompositeTypeSymbol {
  return {
    kind: 'compositeType',
    name,
    node,
    span: nodePslSpan(node.syntax, sources),
    fields: buildFields(name, node.fields(), sources, diagnostics),
    attributes: readResolvedAttributes(node.attributes(), sources),
  };
}

function buildBlock(
  name: string,
  node: GenericBlockDeclarationAst,
  sources: PslSources,
): BlockSymbol {
  return {
    kind: 'block',
    name,
    keyword: node.keyword()?.text ?? '',
    node,
    span: nodePslSpan(node.syntax, sources),
    entries: Array.from(node.entries()),
    attributes: readResolvedAttributes(node.attributes(), sources),
  };
}

const FIELD_BLOCK_KEYWORDS: ReadonlySet<string> = new Set(['model', 'type']);
const CAPABILITIES_KEYWORD = 'capabilities';

function buildMixin(
  name: string,
  node: MixinDeclarationAst,
  sources: PslSources,
  diagnostics: ParseDiagnostic[],
): MixinSymbol {
  const keyword = node.keyword()?.text ?? '';
  const hasFields = FIELD_BLOCK_KEYWORDS.has(keyword);
  return {
    kind: 'mixin',
    name,
    keyword,
    node,
    span: nodePslSpan(node.syntax, sources),
    fields: hasFields
      ? buildFields(name, node.fields(), sources, diagnostics)
      : Object.create(null),
    entries: hasFields ? [] : Array.from(node.entries()),
    ...(keyword === CAPABILITIES_KEYWORD
      ? { keys: buildCapabilityKeys(capabilityKeysOf(node), sources, diagnostics) }
      : {}),
    attributes: readResolvedAttributes(node.attributes(), sources),
  };
}

function extendNamespace(
  namespace: NamespaceSymbol,
  node: NamespaceDeclarationAst,
  diagnostics: ParseDiagnostic[],
  sources: PslSources,
  documentNames: Set<string>,
): void {
  const { models, compositeTypes, blocks, mixins } = namespace;

  for (const member of node.declarations()) {
    const memberName = member.name()?.name();
    if (memberName === undefined) continue;
    if (
      Object.hasOwn(models, memberName) ||
      Object.hasOwn(compositeTypes, memberName) ||
      Object.hasOwn(blocks, memberName) ||
      Object.hasOwn(mixins, memberName) ||
      documentNames.has(memberName)
    ) {
      const range = nameRange(member.name(), sources);
      if (range) {
        diagnostics.push({
          code: 'PSL_DUPLICATE_DECLARATION',
          message: `Duplicate declaration of "${memberName}"`,
          filename: sources.sourceFileFor(member.syntax).filename,
          range,
        });
      }
      continue;
    }
    documentNames.add(memberName);
    if (member instanceof ModelDeclarationAst) {
      models[memberName] = buildModel(memberName, member, sources, diagnostics);
    } else if (member instanceof CompositeTypeDeclarationAst) {
      compositeTypes[memberName] = buildCompositeType(memberName, member, sources, diagnostics);
    } else if (member instanceof GenericBlockDeclarationAst) {
      blocks[memberName] = buildBlock(memberName, member, sources);
    } else if (member instanceof MixinDeclarationAst) {
      mixins[memberName] = buildMixin(memberName, member, sources, diagnostics);
    }
  }
}

/** What an inclusion places: a mixin the schema declares, or one the contract source supplies. */
export type IncludedMixin =
  | { readonly kind: 'mixin'; readonly symbol: MixinSymbol }
  | { readonly kind: 'suppliedMixin'; readonly symbol: CapabilityMixin };

export interface PlaceMixinMembersInput {
  readonly symbolTable: SymbolTable;
  readonly sources: PslSources;
  readonly mixinOf: (inclusion: MixinInclusionAst) => IncludedMixin | undefined;
  /** The names of the mixins the contract source supplies, which a message about an empty block offers. */
  readonly suppliedMixinNames: readonly string[];
}

export function placeMixinMembers(input: PlaceMixinMembersInput): readonly ParseDiagnostic[] {
  const diagnostics: ParseDiagnostic[] = [];
  for (const records of Object.values(input.symbolTable.namespaces)) {
    for (const symbol of Object.values(records.models)) placeFields(symbol, input, diagnostics);
    for (const symbol of Object.values(records.compositeTypes)) {
      placeFields(symbol, input, diagnostics);
    }
    for (const symbol of Object.values(records.blocks)) placeEntries(symbol, input, diagnostics);
  }
  const { capabilities } = input.symbolTable;
  if (capabilities !== undefined) placeCapabilityKeys(capabilities, input, diagnostics);
  return diagnostics;
}

type IncludingSymbol = ModelSymbol | CompositeTypeSymbol | BlockSymbol | CapabilitiesSymbol;

function includesMixin(symbol: IncludingSymbol, input: PlaceMixinMembersInput): boolean {
  for (const inclusion of symbol.node.inclusions()) {
    if (input.mixinOf(inclusion) !== undefined) return true;
  }
  return false;
}

function inclusionDiagnostic(
  code: string,
  message: string,
  inclusion: MixinInclusionAst,
  sources: PslSources,
): ParseDiagnostic {
  return {
    code,
    message,
    filename: sources.sourceFileFor(inclusion.syntax).filename,
    range: nodeRange(inclusion.syntax, sources),
  };
}

function invalidMemberCode(symbol: IncludingSymbol): string {
  switch (symbol.kind) {
    case 'block':
      return 'PSL_INVALID_EXTENSION_BLOCK_MEMBER';
    case 'capabilities':
      return 'PSL_INVALID_CAPABILITIES_MEMBER';
    default:
      return 'PSL_INVALID_MODEL_MEMBER';
  }
}

function mixinToPlace(
  inclusion: MixinInclusionAst,
  symbol: IncludingSymbol,
  placed: Set<MixinSymbol | CapabilityMixin>,
  input: PlaceMixinMembersInput,
  diagnostics: ParseDiagnostic[],
): IncludedMixin | undefined {
  const included = input.mixinOf(inclusion);
  if (included === undefined) return undefined;
  if (placed.has(included.symbol)) {
    diagnostics.push(
      inclusionDiagnostic(
        invalidMemberCode(symbol),
        `Mixin "${included.symbol.name}" is already included in this block`,
        inclusion,
        input.sources,
      ),
    );
    return undefined;
  }
  placed.add(included.symbol);
  return included;
}

function declaredMixinToPlace(
  inclusion: MixinInclusionAst,
  symbol: IncludingSymbol,
  placed: Set<MixinSymbol | CapabilityMixin>,
  input: PlaceMixinMembersInput,
  diagnostics: ParseDiagnostic[],
): MixinSymbol | undefined {
  const included = mixinToPlace(inclusion, symbol, placed, input, diagnostics);
  return included?.kind === 'mixin' ? included.symbol : undefined;
}

function alreadyProvided(
  mixin: MixinSymbol,
  member: string,
  symbol: ModelSymbol | CompositeTypeSymbol | BlockSymbol,
  inclusion: MixinInclusionAst,
  sources: PslSources,
): ParseDiagnostic {
  return inclusionDiagnostic(
    'PSL_DUPLICATE_DECLARATION',
    `Mixin "${mixin.name}" provides "${member}", which "${symbol.name}" already has`,
    inclusion,
    sources,
  );
}

function writtenAttributes(
  symbol: ModelSymbol | CompositeTypeSymbol | BlockSymbol,
): ReadonlyMap<SyntaxNode, ResolvedAttribute<ModelAttributeAst>> {
  return new Map(symbol.attributes.map((attribute) => [attribute.node.syntax, attribute] as const));
}

function placeFields(
  symbol: ModelSymbol | CompositeTypeSymbol,
  input: PlaceMixinMembersInput,
  diagnostics: ParseDiagnostic[],
): void {
  if (!includesMixin(symbol, input)) return;
  const { sources } = input;
  const ownFields = new Map(
    Object.values(symbol.fields).map((field) => [field.node.syntax, field] as const),
  );
  const ownAttributes = writtenAttributes(symbol);
  const fields: Record<string, FieldSymbol> = Object.create(null);
  const attributes: ResolvedAttribute<ModelAttributeAst>[] = [];
  const placed = new Set<MixinSymbol | CapabilityMixin>();

  for (const member of symbol.node.members()) {
    if (member instanceof FieldDeclarationAst) {
      const field = ownFields.get(member.syntax);
      if (field === undefined) continue;
      if (Object.hasOwn(fields, field.name)) {
        const diagnostic = duplicateDeclaration(field.name, member.name(), sources);
        if (diagnostic !== undefined) diagnostics.push(diagnostic);
      } else {
        fields[field.name] = field;
      }
    } else if (member instanceof ModelAttributeAst) {
      const attribute = ownAttributes.get(member.syntax);
      if (attribute !== undefined) attributes.push(attribute);
    } else {
      const mixin = declaredMixinToPlace(member, symbol, placed, input, diagnostics);
      if (mixin === undefined) continue;
      for (const field of Object.values(mixin.fields)) {
        if (Object.hasOwn(fields, field.name)) {
          diagnostics.push(alreadyProvided(mixin, field.name, symbol, member, sources));
        } else {
          fields[field.name] = field;
        }
      }
      attributes.push(...mixin.attributes);
    }
  }

  symbol.fields = fields;
  symbol.attributes = attributes;
}

function placeEntries(
  symbol: BlockSymbol,
  input: PlaceMixinMembersInput,
  diagnostics: ParseDiagnostic[],
): void {
  if (!includesMixin(symbol, input)) return;
  const ownAttributes = writtenAttributes(symbol);
  const entries: KeyValuePairAst[] = [];
  const attributes: ResolvedAttribute<ModelAttributeAst>[] = [];
  const placed = new Set<MixinSymbol | CapabilityMixin>();

  for (const member of symbol.node.members()) {
    if (member instanceof KeyValuePairAst) {
      entries.push(member);
    } else if (member instanceof ModelAttributeAst) {
      const attribute = ownAttributes.get(member.syntax);
      if (attribute !== undefined) attributes.push(attribute);
    } else {
      const mixin = declaredMixinToPlace(member, symbol, placed, input, diagnostics);
      if (mixin === undefined) continue;
      const present = new Set(entries.map((entry) => entry.key()?.name()));
      for (const entry of mixin.entries) {
        const key = entry.key()?.name();
        if (key !== undefined && present.has(key)) {
          diagnostics.push(alreadyProvided(mixin, key, symbol, member, input.sources));
        } else {
          entries.push(entry);
        }
      }
      attributes.push(...mixin.attributes);
    }
  }

  symbol.entries = entries;
  symbol.attributes = attributes;
}

/**
 * A key provided twice is reported as ADR 269 reports a member provided twice: at a written key that follows the inclusion that provided it, and once at an inclusion, listing every key it repeats. A block that ends with no keys is refused unless one of its inclusions already failed.
 */
function placeCapabilityKeys(
  symbol: CapabilitiesSymbol,
  input: PlaceMixinMembersInput,
  diagnostics: ParseDiagnostic[],
): void {
  if (includesMixin(symbol, input)) {
    const { sources } = input;
    const written = new Map(symbol.keys.map((key) => [key.node.syntax, key] as const));
    const keys: CapabilityKeySymbol[] = [];
    const present = new Set<string>();
    const providedBy = new Map<string, IncludedMixin>();
    const placed = new Set<MixinSymbol | CapabilityMixin>();

    for (const member of symbol.node.members()) {
      if (member instanceof CapabilityKeyAst) {
        const key = written.get(member.syntax);
        if (key === undefined) continue;
        const provider = providedBy.get(key.key);
        if (provider !== undefined) {
          diagnostics.push({
            code: 'PSL_DUPLICATE_DECLARATION',
            message: `Duplicate capability "${key.key}": mixin "${provider.symbol.name}" already provides it`,
            filename: sources.sourceFileFor(member.syntax).filename,
            range: nodeRange(member.syntax, sources),
          });
          continue;
        }
        present.add(key.key);
        keys.push(key);
        continue;
      }
      const included = mixinToPlace(member, symbol, placed, input, diagnostics);
      if (included === undefined) continue;
      const repeated = new Map<IncludedMixin | undefined, string[]>();
      for (const key of includedKeys(included, member, sources)) {
        if (present.has(key.key)) {
          const provider = providedBy.get(key.key);
          repeated.set(provider, [...(repeated.get(provider) ?? []), key.key]);
          continue;
        }
        present.add(key.key);
        providedBy.set(key.key, included);
        keys.push(key);
      }
      if (repeated.size > 0) {
        diagnostics.push(
          inclusionDiagnostic(
            'PSL_DUPLICATE_DECLARATION',
            repeatedKeysMessage(included, repeated),
            member,
            sources,
          ),
        );
      }
    }
    symbol.keys = keys;
  }

  const everyPlaced = everyInclusionPlaced(symbol, input);
  const everyKeyRead = everyKeyReadIn(symbol, input);
  symbol.complete = everyPlaced && everyKeyRead && symbol.keys.length > 0;
  if (symbol.keys.length === 0 && everyPlaced && everyKeyRead) {
    diagnostics.push({
      code: 'PSL_INVALID_DECLARATION',
      message: emptyBlockMessage(input.suppliedMixinNames),
      filename: input.sources.sourceFileFor(symbol.node.syntax).filename,
      range: keywordRange(symbol.node, input.sources),
    });
  }
}

/** Whether the parser read every member written in the block and in each mixin the schema declares that it includes; a member it refused is one the author meant, so without it the list is partial. */
function everyKeyReadIn(symbol: CapabilitiesSymbol, input: PlaceMixinMembersInput): boolean {
  if (hasRefusedMember(symbol.node.syntax)) return false;
  for (const key of symbol.node.keys()) {
    if (key.key() === undefined) return false;
  }
  for (const inclusion of symbol.node.inclusions()) {
    const included = input.mixinOf(inclusion);
    if (included?.kind !== 'mixin') continue;
    if (hasRefusedMember(included.symbol.node.syntax)) return false;
    for (const key of capabilityKeysOf(included.symbol.node)) {
      if (key.key() === undefined) return false;
    }
  }
  return true;
}

const TRIVIA: ReadonlySet<string> = new Set(['Whitespace', 'Newline', 'Comment']);

/** The parser leaves the tokens of a member it refuses directly in the block's body, outside any member node; `parse-capabilities.test.ts` pins that layout. */
function hasRefusedMember(block: SyntaxNode): boolean {
  let inBody = false;
  for (const child of block.children()) {
    if (!(child instanceof SyntaxToken)) continue;
    if (child.kind === 'LBrace') inBody = true;
    else if (child.kind === 'RBrace') return false;
    else if (inBody && !TRIVIA.has(child.kind)) return true;
  }
  return false;
}

function emptyBlockMessage(suppliedMixinNames: readonly string[]): string {
  const key =
    'A capabilities block lists at least one capability: write a key such as "db.returning"';
  return suppliedMixinNames.length === 0
    ? key
    : `${key}, or include a list with "+<name>", where <name> is one of ${listed(suppliedMixinNames)}`;
}

/** Says, for each earlier provider, which keys an inclusion repeats; two lists the source supplies that overlap are versions of one database, so the message says to keep one. */
function repeatedKeysMessage(
  included: IncludedMixin,
  repeated: ReadonlyMap<IncludedMixin | undefined, readonly string[]>,
): string {
  const parts = Array.from(repeated, ([provider, keys]) => {
    const quoted = listed(keys.map((key) => `"${key}"`));
    return provider === undefined
      ? `${quoted}, which this capabilities block lists itself`
      : `${quoted}, which mixin "${provider.symbol.name}" already provides`;
  });
  const bothSupplied =
    included.kind === 'suppliedMixin' &&
    Array.from(repeated.keys()).every((provider) => provider?.kind === 'suppliedMixin');
  const advice = bothSupplied ? '. Include only one of these lists' : '';
  return `Mixin "${included.symbol.name}" provides ${parts.join('; and ')}${advice}`;
}

function everyInclusionPlaced(symbol: CapabilitiesSymbol, input: PlaceMixinMembersInput): boolean {
  for (const inclusion of symbol.node.inclusions()) {
    if (input.mixinOf(inclusion) === undefined) return false;
  }
  return true;
}

/** A declared mixin's keys are shared with it; a supplied mixin's are placed at the inclusion, so every position is in the author's file. */
function includedKeys(
  included: IncludedMixin,
  inclusion: MixinInclusionAst,
  sources: PslSources,
): readonly CapabilityKeySymbol[] {
  if (included.kind === 'mixin') return included.symbol.keys ?? [];
  const span = nodePslSpan(inclusion.syntax, sources);
  return [...new Set(included.symbol.keys)].map((key) => ({
    kind: 'capabilityKey',
    key,
    node: inclusion,
    span,
  }));
}

function duplicateDeclaration(
  name: string,
  nameNode: IdentifierAst | undefined,
  sources: PslSources,
): ParseDiagnostic | undefined {
  const range = nameRange(nameNode, sources);
  if (nameNode === undefined || range === undefined) return undefined;
  return {
    code: 'PSL_DUPLICATE_DECLARATION',
    message: `Duplicate declaration of "${name}"`,
    filename: sources.sourceFileFor(nameNode.syntax).filename,
    range,
  };
}

function buildFields(
  ownerName: string,
  fields: Iterable<FieldDeclarationAst>,
  sources: PslSources,
  diagnostics: ParseDiagnostic[],
): Record<string, FieldSymbol> {
  const result: Record<string, FieldSymbol> = Object.create(null);
  for (const field of fields) {
    const nameNode = field.name();
    const name = nameNode?.name();
    if (name === undefined) continue;
    if (Object.hasOwn(result, name)) {
      const diagnostic = duplicateDeclaration(name, nameNode, sources);
      if (diagnostic !== undefined) diagnostics.push(diagnostic);
      continue;
    }
    result[name] = buildField(ownerName, name, field, sources, diagnostics);
  }
  return result;
}

function buildField(
  ownerName: string,
  name: string,
  node: FieldDeclarationAst,
  sources: PslSources,
  diagnostics: ParseDiagnostic[],
): FieldSymbol {
  const attributes = readResolvedAttributes(node.attributes(), sources);
  const span = nodePslSpan(node.syntax, sources);
  const annotation = node.typeAnnotation();
  const typeName = annotation?.name();

  if (typeName?.isOverQualified()) {
    const path = typeName.path();
    diagnostics.push({
      code: 'PSL_INVALID_QUALIFIED_TYPE',
      message: `Field "${ownerName}.${name}" has an invalid qualified type "${path.join('.')}"; use at most one namespace qualifier (e.g. "ns.TypeName")`,
      filename: sources.sourceFileFor(typeName.syntax).filename,
      range: nodeRange(typeName.syntax, sources),
    });
    return {
      kind: 'field',
      name,
      node,
      span,
      typeName: path[path.length - 1] ?? '',
      optional: false,
      list: false,
      elementOptional: false,
      malformedType: true,
      attributes,
    };
  }

  const typeConstructor = annotation?.isConstructor()
    ? readResolvedConstructorCall(annotation, sources)
    : undefined;
  const typeNamespaceId = typeName?.namespace()?.name();
  const typeContractSpaceId = typeName?.space()?.name();

  return {
    kind: 'field',
    name,
    node,
    span,
    typeName: typeName?.identifier()?.name() ?? '',
    ...(typeNamespaceId !== undefined ? { typeNamespaceId } : {}),
    ...(typeContractSpaceId !== undefined ? { typeContractSpaceId } : {}),
    optional: annotation?.isOptional() ?? false,
    list: annotation?.isList() ?? false,
    elementOptional: annotation?.isElementOptional() ?? false,
    ...(typeConstructor !== undefined ? { typeConstructor } : {}),
    attributes,
  };
}

function resolveNamedTypeBinding(
  node: NamedTypeDeclarationAst,
  sources: PslSources,
): {
  baseType?: string;
  typeConstructor?: ResolvedTypeConstructorCall;
  isConstructor: boolean;
  attributes: readonly ResolvedAttribute<FieldAttributeAst>[];
} {
  const annotation = node.typeAnnotation();
  const isConstructor = annotation?.isConstructor() ?? false;
  const baseType = annotation?.name()?.identifier()?.name();
  const typeConstructor = readResolvedConstructorCall(annotation, sources);
  return {
    isConstructor,
    ...(!isConstructor && baseType !== undefined ? { baseType } : {}),
    ...(typeConstructor !== undefined ? { typeConstructor } : {}),
    attributes: readResolvedAttributes(node.attributes(), sources),
  };
}

function nameRange(name: IdentifierAst | undefined, sources: PslSources): Range | undefined {
  if (name === undefined) return undefined;
  const sourceFile = sources.sourceFileFor(name.syntax);
  for (const token of name.syntax.tokens()) {
    if (token.kind === 'Ident') {
      return {
        start: sourceFile.positionAt(token.offset),
        end: sourceFile.positionAt(token.offset + token.text.length),
      };
    }
  }
  return undefined;
}

function nodeRange(node: SyntaxNode, sources: PslSources): Range {
  const sourceFile = sources.sourceFileFor(node);
  const start = node.offset;
  const end = start + node.green.textLength;
  return {
    start: sourceFile.positionAt(start),
    end: sourceFile.positionAt(end),
  };
}
