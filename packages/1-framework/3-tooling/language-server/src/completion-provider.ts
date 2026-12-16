import type { CapabilityMixin } from '@internal/config/config-types';
import {
  type AuthoringPslBlockDescriptorNamespace,
  type DataTypeSupport,
  isAuthoringPslBlockDescriptor,
} from '@internal/framework-components/authoring';
import {
  type ArgType,
  type AttributeSpec,
  assembleAttributeSpecs,
  type BlockSpec,
  blockSpecContext,
  blockSpecFactoryOf,
  EMPTY_DATA_TYPES,
  findBlockDescriptor,
  isNamespaceLike,
  type MixinSymbol,
  memberEntries,
  type ScopeResolution,
  type SymbolTable,
} from '@internal/psl-parser';
import {
  CapabilitiesBlockAst,
  CompositeTypeDeclarationAst,
  filterChildren,
  GenericBlockDeclarationAst,
  MixinInclusionAst,
  ModelDeclarationAst,
  type SourceFile,
  type SyntaxNode,
} from '@internal/psl-parser/syntax';
import {
  type CompletionItem,
  CompletionItemKind,
  InsertTextFormat,
  MarkupKind,
  type Range,
} from 'vscode-languageserver';
import {
  type ArgumentOwner,
  type AttributeSpecSource,
  argumentRootGrammar,
  attributeSpecResolver,
  type EntryBlockAst,
} from './attribute-spec-resolution';
import { capabilityKeyList } from './capability-key-list';
import type {
  AttributeNameCompletionContext,
  CapabilityKeyCompletionContext,
  DeclarationKeywordCompletionContext,
  GenericBlockKeyCompletionContext,
  MixinInclusionCompletionContext,
  ModelTypeCompletionContext,
  NamespaceMemberCompletionContext,
  PslCompletionContext,
} from './completion-context';
import { type ScopeCompletionCapabilities, scopeCompletionItems } from './completion-scope';
import { requiredArgumentsSnippet } from './completion-snippets';
import { localFieldNames, referencedFieldNames } from './completion-symbols';
import {
  provideAttributeArgumentSlotCompletionItems,
  provideAttributeNamedKeyCompletionItems,
  provideAttributeValueCompletionItems,
} from './completion-values';

export interface PslCompletionCandidateSource extends AttributeSpecSource {
  readonly scalarTypes: readonly string[];
}

export interface ProvidePslCompletionItemsInput {
  readonly context: PslCompletionContext;
  readonly sourceFile: SourceFile;
  readonly candidates: PslCompletionCandidateSource;
  readonly clientSupportsSnippets: boolean;
  readonly clientSupportsTriggerSuggestCommand?: boolean;
  readonly clientSupportsTriggerParameterHintsCommand?: boolean;
}

type DeclarationKeywordCompletionCandidateCategory = 'native' | 'capabilities' | 'genericBlock';

interface DeclarationKeywordCompletionCandidate {
  readonly category: DeclarationKeywordCompletionCandidateCategory;
  readonly label: string;
  readonly insertText: string;
  readonly snippetText: string;
  readonly detail: string;
  readonly kind: CompletionItemKind;
}

const declarationKeywordCategoryOrder: Record<
  DeclarationKeywordCompletionCandidateCategory,
  number
> = {
  native: 0,
  capabilities: 1,
  genericBlock: 2,
};

const nameSnippetPlaceholder = '$' + '{1:Name}';
const namespaceSnippetPlaceholder = '$' + '{1:name}';
const fieldsBodySnippet = '$' + '{0:// Fields}';
const blockBodySnippet = '$' + '{0:// Block keys and attributes}';
const capabilitiesBodySnippet = '$' + '{0:// Capability keys and +lists}';
const capabilityKeysBodySnippet = '$' + '{0:// Capability keys}';
const keywordsWithoutMixins: ReadonlySet<string> = new Set(['namespace', 'types']);

const namespaceNativeDeclarationKeywords: readonly DeclarationKeywordCompletionCandidate[] = [
  nativeDeclarationKeyword(
    'model',
    'model ',
    `model ${nameSnippetPlaceholder} {\n  ${fieldsBodySnippet}\n}`,
    'Defines a data model.',
  ),
  nativeDeclarationKeyword(
    'type',
    'type ',
    `type ${nameSnippetPlaceholder} {\n  ${fieldsBodySnippet}\n}`,
    'Defines a reusable composite type.',
  ),
];

const documentNativeDeclarationKeywords: readonly DeclarationKeywordCompletionCandidate[] = [
  ...namespaceNativeDeclarationKeywords,
  nativeDeclarationKeyword(
    'types',
    'types ',
    'types {\n  $' + '{0:// Type aliases}\n}',
    'Defines reusable type aliases.',
  ),
  nativeDeclarationKeyword(
    'namespace',
    'namespace ',
    `namespace ${namespaceSnippetPlaceholder} {\n  \${0:// Models and types}\n}`,
    'Groups declarations belonging to the same database schema or database.',
  ),
];

const capabilitiesBlockKeyword = capabilitiesDeclarationKeyword(
  'capabilities',
  'capabilities ',
  `capabilities {\n  ${capabilitiesBodySnippet}\n}`,
  'Lists the capabilities this contract requires.',
);

const capabilitiesMixinKeyword = capabilitiesDeclarationKeyword(
  'capabilities mixin',
  'capabilities mixin ',
  `capabilities mixin ${nameSnippetPlaceholder} {\n  ${capabilityKeysBodySnippet}\n}`,
  'Declares a mixin for capabilities blocks.',
);

export function providePslCompletionItems(
  input: ProvidePslCompletionItemsInput,
): readonly CompletionItem[] {
  const { context } = input;
  switch (context.kind) {
    case 'unsupported':
      return [];
    // Foreign contract-space members require the multi-input symbol table; no
    // contract-space registry exists today, so this position yields nothing yet.
    case 'spaceMember':
      return [];
    case 'fieldAttributeName':
    case 'modelAttributeName':
    case 'blockAttributeName':
      return provideAttributeNameCompletionItems(
        context,
        input.sourceFile,
        input.candidates,
        input.clientSupportsSnippets,
        input.clientSupportsTriggerParameterHintsCommand === true,
      );
    case 'fieldAttributeNamedKey':
    case 'modelAttributeNamedKey':
    case 'blockAttributeNamedKey':
    case 'blockValueNamedKey': {
      const root = argumentRootGrammar(context, input.candidates);
      return root === undefined
        ? []
        : provideAttributeNamedKeyCompletionItems(
            {
              context,
              sourceFile: input.sourceFile,
              clientSupportsSnippets: input.clientSupportsSnippets,
              clientSupportsTriggerSuggestCommand:
                input.clientSupportsTriggerSuggestCommand === true,
            },
            root,
          );
    }
    case 'fieldAttributeArgumentSlot':
    case 'modelAttributeArgumentSlot':
    case 'blockAttributeArgumentSlot':
    case 'blockValueArgumentSlot': {
      const root = argumentRootGrammar(context, input.candidates);
      return root === undefined
        ? []
        : provideAttributeArgumentSlotCompletionItems(
            {
              context,
              binder: input.candidates.binder,
              scope: input.candidates.binder.scopeAt(ownerSyntax(context)),
              sourceFile: input.sourceFile,
              clientSupportsSnippets: input.clientSupportsSnippets,
              clientSupportsTriggerSuggestCommand:
                input.clientSupportsTriggerSuggestCommand === true,
              clientSupportsTriggerParameterHintsCommand:
                input.clientSupportsTriggerParameterHintsCommand === true,
              fieldNames: (kind) =>
                kind === 'fieldRef'
                  ? localFieldNames(context, input.candidates.binder)
                  : referencedFieldNames(context, input.candidates.binder),
            },
            root,
          );
    }
    case 'fieldAttributeValue':
    case 'modelAttributeValue':
    case 'blockAttributeValue':
    case 'blockValue': {
      const root = argumentRootGrammar(context, input.candidates);
      return root === undefined
        ? []
        : provideAttributeValueCompletionItems(
            {
              context,
              binder: input.candidates.binder,
              scope: input.candidates.binder.scopeAt(ownerSyntax(context)),
              sourceFile: input.sourceFile,
              clientSupportsSnippets: input.clientSupportsSnippets,
              clientSupportsTriggerSuggestCommand:
                input.clientSupportsTriggerSuggestCommand === true,
              clientSupportsTriggerParameterHintsCommand:
                input.clientSupportsTriggerParameterHintsCommand === true,
              fieldNames: (kind) =>
                kind === 'fieldRef'
                  ? localFieldNames(context, input.candidates.binder)
                  : referencedFieldNames(context, input.candidates.binder),
            },
            root,
          );
    }
    case 'declarationKeyword':
      return provideDeclarationKeywordCompletionItems(
        context,
        input.sourceFile,
        input.candidates,
        input.clientSupportsSnippets,
      );
    case 'genericBlockKey':
      return provideGenericBlockKeyCompletionItems(context, input.sourceFile, input.candidates, {
        clientSupportsSnippets: input.clientSupportsSnippets,
        clientSupportsTriggerSuggestCommand: input.clientSupportsTriggerSuggestCommand === true,
      });
    case 'capabilityKey':
      return provideCapabilityKeyCompletionItems(context, input.sourceFile, input.candidates);
    case 'mixinInclusion':
      return provideMixinInclusionCompletionItems(
        context,
        input.sourceFile,
        input.candidates,
        input,
      );
    case 'modelType':
      return provideModelTypeCompletionItems(context, input.sourceFile, input.candidates, input);
    case 'namespaceMember':
      return provideNamespaceMemberCompletionItems(
        context,
        input.sourceFile,
        input.candidates,
        input,
      );
  }
}

function ownerSyntax(owner: ArgumentOwner): SyntaxNode {
  switch (owner.ownerKind) {
    case 'field':
      return owner.field.syntax;
    case 'model':
      return owner.model.syntax;
    case 'block':
    case 'blockValue':
      return owner.block.syntax;
  }
}

function provideAttributeNameCompletionItems(
  context: AttributeNameCompletionContext,
  sourceFile: SourceFile,
  source: PslCompletionCandidateSource,
  clientSupportsSnippets: boolean,
  clientSupportsTriggerParameterHintsCommand: boolean,
): readonly CompletionItem[] {
  const names = attributeNames(context, source);
  const replacementRange = {
    start: sourceFile.positionAt(context.replacementStartOffset),
    end: sourceFile.positionAt(context.replacementEndOffset),
  };

  const resolveSpec = attributeSpecResolver(context, source);

  return names.map((name) => {
    const spec = resolveSpec(name);
    const newText = attributeNameEditText({
      name,
      spec,
      hasArgumentList: context.hasArgumentList,
      clientSupportsSnippets,
    });
    return {
      label: name,
      kind: CompletionItemKind.Function,
      detail: spec?.documentation || 'PSL attribute',
      sortText: name,
      filterText: name,
      textEdit: { range: replacementRange, newText },
      ...(newText !== name ? { insertTextFormat: InsertTextFormat.Snippet } : {}),
      ...(newText !== name && clientSupportsTriggerParameterHintsCommand
        ? {
            command: {
              title: 'Show argument hints',
              command: 'editor.action.triggerParameterHints',
            },
          }
        : {}),
    };
  });
}

function attributeNames(
  context: AttributeNameCompletionContext,
  source: PslCompletionCandidateSource,
): readonly string[] {
  switch (context.kind) {
    case 'blockAttributeName': {
      const descriptor = findBlockDescriptor(source.pslBlockDescriptors, context.blockKeyword);
      return sortedUnique(Object.keys(descriptor?.attributes ?? {}));
    }
    case 'fieldAttributeName': {
      if (source.authoringContributions === undefined) {
        return [];
      }
      return sortedUnique(Object.keys(assembleAttributeSpecs(source.authoringContributions).field));
    }
    case 'modelAttributeName': {
      if (source.authoringContributions === undefined) {
        return [];
      }
      return sortedUnique(Object.keys(assembleAttributeSpecs(source.authoringContributions).model));
    }
  }
}

function attributeNameEditText(input: {
  readonly name: string;
  readonly spec: AttributeSpec<never, never> | undefined;
  readonly hasArgumentList: boolean;
  readonly clientSupportsSnippets: boolean;
}): string {
  if (!input.clientSupportsSnippets || input.spec === undefined || input.hasArgumentList) {
    return input.name;
  }

  const required = requiredArgumentsSnippet(input.spec);
  return required.length === 0 ? input.name : `${input.name}(${required})`;
}

function provideDeclarationKeywordCompletionItems(
  context: DeclarationKeywordCompletionContext,
  sourceFile: SourceFile,
  source: PslCompletionCandidateSource,
  clientSupportsSnippets: boolean,
): readonly CompletionItem[] {
  const replacementRange = {
    start: sourceFile.positionAt(context.replacementStartOffset),
    end: sourceFile.positionAt(context.offset),
  };

  return declarationKeywordCandidates(context.scope, source).map((candidate) => ({
    label: candidate.label,
    kind: candidate.kind,
    detail: candidate.detail,
    sortText: declarationKeywordSortText(candidate),
    filterText: candidate.label,
    ...(clientSupportsSnippets ? { insertTextFormat: InsertTextFormat.Snippet } : {}),
    textEdit: {
      range: replacementRange,
      newText: clientSupportsSnippets ? candidate.snippetText : candidate.insertText,
    },
  }));
}

function declarationKeywordCandidates(
  scope: DeclarationKeywordCompletionContext['scope'],
  source: PslCompletionCandidateSource,
): readonly DeclarationKeywordCompletionCandidate[] {
  const nativeCandidates =
    scope === 'namespace' ? namespaceNativeDeclarationKeywords : documentNativeDeclarationKeywords;
  const genericBlockCandidates = genericBlockDeclarationKeywordCandidates(
    source.pslBlockDescriptors,
    source.symbolTable,
    source.dataTypes ?? EMPTY_DATA_TYPES,
  );
  return [
    ...nativeCandidates.flatMap((candidate) => withMixinDeclaration(candidate, fieldsBodySnippet)),
    ...(scope === 'namespace' ? [] : [capabilitiesBlockKeyword]),
    capabilitiesMixinKeyword,
    ...genericBlockCandidates.flatMap((candidate) =>
      withMixinDeclaration(candidate, blockBodySnippet),
    ),
  ];
}

function withMixinDeclaration(
  candidate: DeclarationKeywordCompletionCandidate,
  bodySnippet: string,
): readonly DeclarationKeywordCompletionCandidate[] {
  if (keywordsWithoutMixins.has(candidate.label)) return [candidate];
  const label = `${candidate.label} mixin`;
  return [
    candidate,
    {
      category: candidate.category,
      label,
      insertText: `${label} `,
      snippetText: `${label} ${nameSnippetPlaceholder} {\n  ${bodySnippet}\n}`,
      detail: `Declares a mixin for ${candidate.label} blocks.`,
      kind: candidate.kind,
    },
  ];
}

function capabilitiesDeclarationKeyword(
  ...args: Parameters<typeof nativeDeclarationKeyword>
): DeclarationKeywordCompletionCandidate {
  return { ...nativeDeclarationKeyword(...args), category: 'capabilities' };
}

function nativeDeclarationKeyword(
  label: string,
  insertText: string,
  snippetText: string,
  documentation: string,
): DeclarationKeywordCompletionCandidate {
  return {
    category: 'native',
    label,
    insertText,
    snippetText,
    detail: documentation,
    kind: CompletionItemKind.Keyword,
  };
}

function genericBlockDeclarationKeywordCandidates(
  descriptors: AuthoringPslBlockDescriptorNamespace,
  symbols: SymbolTable,
  dataTypes: DataTypeSupport,
): readonly DeclarationKeywordCompletionCandidate[] {
  return descriptorBlockKeywords(descriptors).map((keyword) => {
    const descriptor = findBlockDescriptor(descriptors, keyword);
    return {
      category: 'genericBlock',
      label: keyword,
      insertText: `${keyword} `,
      snippetText: genericBlockSnippet(
        keyword,
        descriptor === undefined
          ? undefined
          : blockSpecFactoryOf(descriptor)(blockSpecContext({ symbols, dataTypes })),
      ),
      detail: descriptor?.documentation || 'Generic block keyword',
      kind: CompletionItemKind.Keyword,
    };
  });
}

function genericBlockSnippet(keyword: string, spec: BlockSpec | undefined): string {
  const required =
    spec?.mode === 'struct'
      ? Object.entries(spec.parameters).filter(([, parameter]) => !isOptionalType(parameter.type))
      : [];
  const lines = required.map(([name, parameter], index) => {
    const placeholder = `\${${index + 2}:${name}}`;
    return `  ${name} = ${parameter.type.kind === 'list' ? `[${placeholder}]` : placeholder}`;
  });
  const cursor = lines.length === 0 ? blockBodySnippet : '$0';
  return [`${keyword} ${nameSnippetPlaceholder} {`, ...lines, `  ${cursor}`, '}'].join('\n');
}

function isOptionalType(type: ArgType<unknown, never>): boolean {
  return 'optional' in type && type.optional === true;
}

function descriptorBlockKeywords(
  descriptors: AuthoringPslBlockDescriptorNamespace,
): readonly string[] {
  const keywords: string[] = [];
  collectDescriptorBlockKeywords(descriptors, keywords);
  return sortedUnique(keywords);
}

function collectDescriptorBlockKeywords(
  descriptors: AuthoringPslBlockDescriptorNamespace,
  keywords: string[],
): void {
  for (const value of Object.values(descriptors)) {
    if (isAuthoringPslBlockDescriptor(value)) {
      keywords.push(value.keyword);
      continue;
    }
    collectDescriptorBlockKeywords(value, keywords);
  }
}

function declarationKeywordSortText(candidate: DeclarationKeywordCompletionCandidate): string {
  return `${declarationKeywordCategoryOrder[candidate.category]}:${candidate.label}`;
}

function provideGenericBlockKeyCompletionItems(
  context: GenericBlockKeyCompletionContext,
  sourceFile: SourceFile,
  source: PslCompletionCandidateSource,
  capabilities: ScopeCompletionCapabilities,
): readonly CompletionItem[] {
  const descriptor = findBlockDescriptor(source.pslBlockDescriptors, context.blockKeyword);
  if (descriptor === undefined) {
    return [];
  }
  const spec = blockSpecFactoryOf(descriptor)(
    blockSpecContext({
      symbols: source.symbolTable,
      dataTypes: source.dataTypes ?? EMPTY_DATA_TYPES,
    }),
  );
  if (spec.mode !== 'struct') {
    return [];
  }

  const existing = existingGenericBlockParameterNames(context.block, context.offset, source);
  const hasEquals = editedKeyHasEquals(context.block, context.offset);
  const replacementRange = {
    start: sourceFile.positionAt(context.replacementStartOffset),
    end: sourceFile.positionAt(context.offset),
  };

  return Object.entries(spec.parameters)
    .filter(([parameterName]) => !existing.has(parameterName))
    .map(([parameterName, parameter], index) => {
      const snippet =
        !hasEquals && capabilities.clientSupportsSnippets && parameter.type.kind === 'list';
      const newText = hasEquals
        ? parameterName
        : snippet
          ? `${parameterName} = [$1]`
          : `${parameterName} = `;
      return {
        label: parameterName,
        kind: CompletionItemKind.Property,
        detail: parameter.documentation || 'Generic block parameter',
        sortText: genericBlockParameterSortText(index, parameterName),
        filterText: parameterName,
        textEdit: { range: replacementRange, newText },
        ...(snippet ? { insertTextFormat: InsertTextFormat.Snippet } : {}),
        ...(!hasEquals && capabilities.clientSupportsTriggerSuggestCommand === true
          ? {
              command: {
                title: 'Suggest argument values',
                command: 'editor.action.triggerSuggest',
              },
            }
          : {}),
      };
    });
}

function editedKeyHasEquals(block: EntryBlockAst, cursorOffset: number): boolean {
  for (const entry of block.entries()) {
    if (!entry.syntax.isOutside(cursorOffset)) return entry.equals() !== undefined;
  }
  return false;
}

function existingGenericBlockParameterNames(
  block: EntryBlockAst,
  cursorOffset: number,
  source: PslCompletionCandidateSource,
): Set<string> {
  const names = new Set<string>();
  const symbol = source.binder.declaredSymbol(block.syntax);
  const entries =
    symbol?.kind === 'block' || symbol?.kind === 'mixin' ? symbol.entries : block.entries();
  for (const entry of entries) {
    if (!entry.syntax.isOutside(cursorOffset)) {
      continue;
    }
    const name = entry.key()?.name();
    if (name !== undefined) {
      names.add(name);
    }
  }
  return names;
}

function provideModelTypeCompletionItems(
  context: ModelTypeCompletionContext,
  sourceFile: SourceFile,
  source: PslCompletionCandidateSource,
  capabilities: ScopeCompletionCapabilities,
): readonly CompletionItem[] {
  return scopeCompletionItems(
    source.binder.scopeAt(context.field.syntax).entries(),
    source.binder,
    source.dataTypes ?? EMPTY_DATA_TYPES,
    {
      start: sourceFile.positionAt(context.replacementStartOffset),
      end: sourceFile.positionAt(context.offset),
    },
    capabilities,
  );
}

function includingBlockKeyword(block: SyntaxNode): string | undefined {
  if (CapabilitiesBlockAst.cast(block) !== undefined) return 'capabilities';
  if (ModelDeclarationAst.cast(block) !== undefined) return 'model';
  if (CompositeTypeDeclarationAst.cast(block) !== undefined) return 'type';
  return GenericBlockDeclarationAst.cast(block)?.keyword()?.text;
}

function includedMixins(
  block: SyntaxNode,
  except: MixinInclusionAst,
  source: PslCompletionCandidateSource,
): ReadonlySet<MixinSymbol> {
  const included = new Set<MixinSymbol>();
  for (const inclusion of filterChildren(block, MixinInclusionAst.cast)) {
    if (inclusion.syntax === except.syntax) continue;
    const name = inclusion.name();
    const resolution = name === undefined ? undefined : source.binder.symbolForNode(name.syntax);
    if (resolution?.kind === 'mixin') included.add(resolution.symbol);
  }
  return included;
}

function provideMixinInclusionCompletionItems(
  context: MixinInclusionCompletionContext,
  sourceFile: SourceFile,
  source: PslCompletionCandidateSource,
  capabilities: ScopeCompletionCapabilities,
): readonly CompletionItem[] {
  const block = context.inclusion.syntax.parent;
  const keyword = block === undefined ? undefined : includingBlockKeyword(block);
  if (block === undefined || keyword === undefined) return [];
  const scope = source.binder.scopeAt(block);
  const namespaceId = context.namespace;
  const qualifier = namespaceId === undefined ? undefined : scope.lookup(namespaceId);
  const visible =
    namespaceId === undefined
      ? scope.entries()
      : qualifier !== undefined && isNamespaceLike(qualifier)
        ? memberEntries(qualifier)
        : [];
  const entries: (readonly [string, ScopeResolution])[] = [];
  for (const entry of visible) {
    if (entry[1].kind === 'mixin' || entry[1].kind === 'namespace') entries.push(entry);
  }
  const included = includedMixins(block, context.inclusion, source);
  const range = {
    start: sourceFile.positionAt(context.replacementStartOffset),
    end: sourceFile.positionAt(context.offset),
  };
  const declared = scopeCompletionItems(
    entries,
    source.binder,
    source.dataTypes ?? EMPTY_DATA_TYPES,
    range,
    capabilities,
    {
      offers: (mixin) => mixin.keyword === keyword && !included.has(mixin),
      namespaces: namespaceId === undefined,
    },
  );
  if (keyword !== 'capabilities' || namespaceId !== undefined) return declared;
  const supplied = source.binder.capabilityMixins.filter(
    (mixin) =>
      scope.lookup(mixin.name, 'inclusion') === undefined &&
      !includedSuppliedMixins(block, context.inclusion, source).has(mixin),
  );
  return [...declared, ...supplied.map((mixin) => suppliedMixinItem(mixin, range))];
}

function includedSuppliedMixins(
  block: SyntaxNode,
  except: MixinInclusionAst,
  source: PslCompletionCandidateSource,
): ReadonlySet<CapabilityMixin> {
  const included = new Set<CapabilityMixin>();
  for (const inclusion of filterChildren(block, MixinInclusionAst.cast)) {
    if (inclusion.syntax === except.syntax) continue;
    const name = inclusion.name();
    const mixin = name === undefined ? undefined : source.binder.suppliedMixinOf(name.syntax);
    if (mixin !== undefined) included.add(mixin);
  }
  return included;
}

function suppliedMixinItem(mixin: CapabilityMixin, range: Range): CompletionItem {
  return {
    label: mixin.name,
    kind: CompletionItemKind.Interface,
    detail: mixin.description,
    documentation: { kind: MarkupKind.Markdown, value: capabilityKeyList(mixin.keys) },
    filterText: mixin.name,
    textEdit: { range, newText: mixin.name },
  };
}

function provideCapabilityKeyCompletionItems(
  context: CapabilityKeyCompletionContext,
  sourceFile: SourceFile,
  source: PslCompletionCandidateSource,
): readonly CompletionItem[] {
  const range = {
    start: sourceFile.positionAt(context.replacementStartOffset),
    end: sourceFile.positionAt(context.replacementEndOffset),
  };
  const providers = new Map<string, string[]>();
  for (const mixin of source.binder.capabilityMixins) {
    for (const key of mixin.keys) providers.set(key, [...(providers.get(key) ?? []), mixin.name]);
  }
  return Array.from(providers, ([key, names]) => ({
    label: key,
    kind: CompletionItemKind.Constant,
    detail: names.join(', '),
    filterText: key,
    textEdit: { range, newText: key },
  }));
}

function provideNamespaceMemberCompletionItems(
  context: NamespaceMemberCompletionContext,
  sourceFile: SourceFile,
  source: PslCompletionCandidateSource,
  capabilities: ScopeCompletionCapabilities,
): readonly CompletionItem[] {
  // A foreign contract-space reference resolves against external symbols that no
  // registry exposes yet; local namespace members must not stand in for them.
  if (context.space !== undefined) {
    return [];
  }
  const qualifier = source.binder.scopeAt(context.field.syntax).lookup(context.namespace);
  return scopeCompletionItems(
    qualifier !== undefined && isNamespaceLike(qualifier) ? memberEntries(qualifier) : [],
    source.binder,
    source.dataTypes ?? EMPTY_DATA_TYPES,
    {
      start: sourceFile.positionAt(context.replacementStartOffset),
      end: sourceFile.positionAt(context.offset),
    },
    capabilities,
  );
}

function sortedUnique(names: readonly string[]): readonly string[] {
  return [...new Set(names)].sort(compareNames);
}

function genericBlockParameterSortText(index: number, label: string): string {
  return `${index.toString().padStart(4, '0')}:${label}`;
}

function compareNames(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}
