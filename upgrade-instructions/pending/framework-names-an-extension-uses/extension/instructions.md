---
changes:
  - id: framework-names-an-extension-uses
    summary: |
      `@prisma/orm-framework` no longer publishes 134 names on 23 of its paths: the ones nothing outside the framework imported. 30 of them stay published on another path of `@prisma/orm-framework` with the same declaration, such as `PslDocumentAst`, which `psl-parser` no longer exports and `components/psl-ast` still does; import those from that path. The others are no longer published anywhere. The package-level paths `@prisma/orm-framework/components`, `/contract`, `/config` and `/errors` lose the same names as the paths they combine. No path is removed, and nothing else changes.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?<![\\w$])(?:assertRuntimeContractRequirementsSatisfied|assertResolvableTypeConstructorTemplates|InterpretExtensionBlockAttributesInput|extractParameterizedOutputTypeImports|AuthoringPslBlockDescriptorNamespace|CONTRACT_CODEC_DESCRIPTOR_MISSING|interpretExtensionBlockAttributes|extractQueryOperationTypeImports|PslExtensionBlockParsedAttribute|assembleControlMutationDefaults|assertNoAuthoringFieldNamespace|AUTHORING_TYPE_DESCRIPTOR_KINDS|PslAttributePositionalArgument|PslExtensionBlockAttributeArg|resolveAuthoringTemplateValue|enforceHelperCodecInvariants|errorEnumCodecNotInPackStack|InterpretExtensionBlockInput|errorJsonFormatNotSupported|namespacePslExtensionBlocks|PslExtensionBlockPrintEntry|assembleAuthoringDataTypes|PslExtensionBlockAttribute|TYPE_ALIAS_ATTRIBUTE_NAMES|buildEnumsMapForNamespace|HelperCodecInvariantInput|instantiateExecutionStack|PslAttributeNamedArgument|readWrittenValueIntoCodec|resolvePslBacktickEscapes|resolveTemplateTagEscapes|typeChoiceCombinationText|AuthoringDescriptorKinds|domainElementCoordinates|mergeAuthoringNamespaces|PSL_UNRESOLVED_REFERENCE|TAGGED_LITERAL_MAX_BYTES|buildExtensionLoadOrder|extractCodecTypeImports|interpretExtensionBlock|normalizeContractConfig|ParsedPslExtensionBlock|PslDefaultFunctionValue|PslNamedTypeDeclaration|classifyEnumMemberType|duplicateStoredMembers|ExecutionStackInstance|IntrospectSchemaResult|PslDefaultLiteralValue|PslTypeConstructorCall|readResolvedAttributes|BUILTIN_PSL_KIND_KEYS|compareByNameProperty|flatPslCompositeTypes|getPositionalArgument|soleDomainNamespaceId|canonicalizeContract|computeExecutionHash|ContributedTypeScope|DataTypeValueRefusal|PslAttributeArgument|PslReferentialAction|AggregateInputMatch|DOCS_ERRORS_VERSION|extractComponentIds|promoteBuiltinKinds|PslUniqueConstraint|WrittenScalarResult|ActivityStateStore|diagnosticFromSpan|EmitContractResult|InspectableArgType|PslAttributeTarget|PslIndexConstraint|contributedTypeAt|isAuthoringArgRef|PslDiagnosticCode|PslExtensionBlock|PslFieldAttribute|PslModelAttribute|readWrittenScalar|storedNumeralText|writtenPresetType|createStateStore|createSyntaxTree|DomainModelShape|GreenNodeBuilder|JsonValueArgType|PslCompositeType|readExpressionAs|StoredEnumMember|typeAliasOfField|EnumMemberNames|PslDefaultValue|RUNTIME_ABORTED|AdapterPackRef|ArgBindingSpec|castExpression|findChildToken|findFirstChild|isRuntimeError|PslDocumentAst|runtimeAborted|tsTemplateText|DriverPackRef|entryForPlain|flatPslModels|interpretArgs|isNumeralText|MismatchCause|PslDiagnostic|PslTypesBlock|isTriviaKind|PslAttribute|PslNamespace|ArgTypeKind|greenToken|JsonObject|ReturnSpec|SchemaDiff|greenNode|jsonValue|JsonValue|knownTags|IndexDef|PslField|PslModel|and|or)(?![\\w$])[^;]*?\\bfrom\\s*['\"`]@prisma/orm-framework/"
---

# `@prisma/orm-framework` publishes only the names extensions use

## `framework-names-an-extension-uses`

Every name `@prisma/orm-framework` publishes is one an extension may depend on, so the framework now publishes only the names that someone outside it uses: an extension, a target, a generated file, an application or the documentation. The names nothing outside the framework imported are no longer published. Their paths stay, and so does the code behind them.

### Names that another path still exports

Each of these names stays published on another path, with the same declaration. Change the import's path; the name and its type do not change.

```ts
// Before
import type { PslDocumentAst } from '@prisma/orm-framework/psl-parser';

// After
import type { PslDocumentAst } from '@prisma/orm-framework/components/psl-ast';
```

| Name | Before | After |
| --- | --- | --- |
| `PslExtensionBlock` | `@prisma/orm-framework/components/authoring` | `@prisma/orm-framework/components/psl-ast` |
| `PslExtensionBlockPrintEntry` | `@prisma/orm-framework/components/authoring` | `@prisma/orm-framework/components/psl-ast` |
| `isRuntimeError` | `@prisma/orm-framework/components/components` | `@prisma/orm-framework/components/runtime` |
| `resolveTemplateTagEscapes` | `@prisma/orm-framework/components/control` | `@prisma/orm-framework/components/authoring` |
| `AuthoringPslBlockDescriptorNamespace` | `@prisma/orm-framework/components/psl-ast` | `@prisma/orm-framework/components/authoring` |
| `ParsedPslExtensionBlock` | `@prisma/orm-framework/components/psl-ast` | `@prisma/orm-framework/components/authoring` |
| `PslExtensionBlockParsedAttribute` | `@prisma/orm-framework/components/psl-ast` | `@prisma/orm-framework/components/authoring` |
| `soleDomainNamespaceId` | `@prisma/orm-framework/contract/default-namespace` | `@prisma/orm-framework/contract/types` |
| `flatPslModels` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `namespacePslExtensionBlocks` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslAttribute` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslAttributeArgument` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslAttributeNamedArgument` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslAttributePositionalArgument` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslAttributeTarget` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslCompositeType` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslDiagnosticCode` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslDocumentAst` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslExtensionBlock` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslExtensionBlockAttribute` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslExtensionBlockAttributeArg` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslExtensionBlockPrintEntry` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslField` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslFieldAttribute` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslModel` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslModelAttribute` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslNamedTypeDeclaration` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslNamespace` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslTypeConstructorCall` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |
| `PslTypesBlock` | `@prisma/orm-framework/psl-parser` | `@prisma/orm-framework/components/psl-ast` |

### Names that are no longer published

These names are not published anywhere. Most are helpers the framework's own packages use with one another. If your extension imports one, copy the code you need into the extension, or tell us what you use it for in an issue at https://github.com/prisma/prisma, so that we can publish what extensions need under a name we keep stable.

The package-level path that combines a path's names, such as `@prisma/orm-framework/components` for `@prisma/orm-framework/components/control`, loses the same names.

| Path | Names |
| --- | --- |
| `@prisma/orm-framework/components/authoring` | `assembleAuthoringDataTypes`, `assertNoAuthoringFieldNamespace`, `assertResolvableTypeConstructorTemplates`, `AUTHORING_TYPE_DESCRIPTOR_KINDS`, `AuthoringDescriptorKinds`, `classifyEnumMemberType`, `duplicateStoredMembers`, `entryForPlain`, `isAuthoringArgRef`, `knownTags`, `mergeAuthoringNamespaces`, `readWrittenValueIntoCodec`, `resolveAuthoringTemplateValue`, `StoredEnumMember`, `typeChoiceCombinationText` |
| `@prisma/orm-framework/components/codec` | `CONTRACT_CODEC_DESCRIPTOR_MISSING`, `isNumeralText`, `storedNumeralText` |
| `@prisma/orm-framework/components/components` | `AdapterPackRef`, `AggregateInputMatch`, `DriverPackRef` |
| `@prisma/orm-framework/components/control` | `assembleControlMutationDefaults`, `buildExtensionLoadOrder`, `EmitContractResult`, `enforceHelperCodecInvariants`, `extractCodecTypeImports`, `extractComponentIds`, `extractParameterizedOutputTypeImports`, `extractQueryOperationTypeImports`, `HelperCodecInvariantInput`, `IntrospectSchemaResult`, `MismatchCause`, `resolvePslBacktickEscapes`, `SchemaDiff`, `TAGGED_LITERAL_MAX_BYTES` |
| `@prisma/orm-framework/components/execution` | `assertRuntimeContractRequirementsSatisfied`, `ExecutionStackInstance`, `instantiateExecutionStack` |
| `@prisma/orm-framework/components/ir` | `domainElementCoordinates`, `promoteBuiltinKinds` |
| `@prisma/orm-framework/components/psl-ast` | `BUILTIN_PSL_KIND_KEYS`, `flatPslCompositeTypes`, `PslDefaultFunctionValue`, `PslDefaultLiteralValue`, `PslDefaultValue`, `PslDiagnostic`, `PslIndexConstraint`, `PslReferentialAction`, `PslUniqueConstraint` |
| `@prisma/orm-framework/components/runtime` | `ActivityStateStore`, `createStateStore`, `RUNTIME_ABORTED`, `runtimeAborted` |
| `@prisma/orm-framework/config/config-types` | `normalizeContractConfig` |
| `@prisma/orm-framework/contract-authoring` | `IndexDef` |
| `@prisma/orm-framework/contract/enum-accessor` | `buildEnumsMapForNamespace`, `EnumMemberNames` |
| `@prisma/orm-framework/contract/hashing` | `canonicalizeContract`, `computeExecutionHash` |
| `@prisma/orm-framework/contract/hashing-utils` | `compareByNameProperty` |
| `@prisma/orm-framework/contract/validate-domain` | `DomainModelShape` |
| `@prisma/orm-framework/errors/control` | `errorEnumCodecNotInPackStack`, `errorJsonFormatNotSupported` |
| `@prisma/orm-framework/operations` | `ReturnSpec` |
| `@prisma/orm-framework/psl-parser` | `ArgBindingSpec`, `ArgTypeKind`, `contributedTypeAt`, `ContributedTypeScope`, `DataTypeValueRefusal`, `diagnosticFromSpan`, `getPositionalArgument`, `InspectableArgType`, `interpretArgs`, `interpretExtensionBlock`, `interpretExtensionBlockAttributes`, `InterpretExtensionBlockAttributesInput`, `InterpretExtensionBlockInput`, `jsonValue`, `JsonValueArgType`, `PSL_UNRESOLVED_REFERENCE`, `PslDefaultFunctionValue`, `PslDefaultLiteralValue`, `PslDefaultValue`, `readExpressionAs`, `readResolvedAttributes`, `readWrittenScalar`, `TYPE_ALIAS_ATTRIBUTE_NAMES`, `typeAliasOfField`, `WrittenScalarResult` |
| `@prisma/orm-framework/psl-parser/interpret` | `writtenPresetType` |
| `@prisma/orm-framework/psl-parser/syntax` | `castExpression`, `createSyntaxTree`, `findChildToken`, `findFirstChild`, `greenNode`, `GreenNodeBuilder`, `greenToken`, `isTriviaKind` |
| `@prisma/orm-framework/ts-render` | `JsonObject`, `JsonValue`, `tsTemplateText` |
| `@prisma/orm-framework/utils/result` | `and`, `or` |
| `@prisma/orm-framework/utils/structured-error` | `DOCS_ERRORS_VERSION` |
