---
changes:
  - id: framework-names-an-extension-uses
    summary: |
      `@prisma/orm-framework` no longer publishes 134 names on 23 of its paths: the ones nothing outside the framework imported. 30 of them stay published on another path of `@prisma/orm-framework` with the same declaration, such as `PslExtensionBlock`, which `components/authoring` no longer exports and `components/psl-ast` still does; import those from that path. The others are no longer published anywhere. The package-level paths `@prisma/orm-framework/components`, `/contract`, `/config` and `/errors` lose the same names as the paths they combine, and each facade's `components/runtime` path loses `ActivityStateStore`, `createStateStore`, `RUNTIME_ABORTED`, `runtimeAborted`. No path is removed, and nothing else changes.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:assertRuntimeContractRequirementsSatisfied|assertResolvableTypeConstructorTemplates|extractParameterizedOutputTypeImports|CONTRACT_CODEC_DESCRIPTOR_MISSING|extractQueryOperationTypeImports|assembleControlMutationDefaults|assertNoAuthoringFieldNamespace|AUTHORING_TYPE_DESCRIPTOR_KINDS|resolveAuthoringTemplateValue|timestampNowControlDescriptor|enforceHelperCodecInvariants|assembleAuthoringDataTypes|HelperCodecInvariantInput|instantiateExecutionStack|readWrittenValueIntoCodec|resolvePslBacktickEscapes|typeChoiceCombinationText|AuthoringDescriptorKinds|domainElementCoordinates|mergeAuthoringNamespaces|TAGGED_LITERAL_MAX_BYTES|buildExtensionLoadOrder|extractCodecTypeImports|PslDefaultFunctionValue|classifyEnumMemberType|duplicateStoredMembers|ExecutionStackInstance|IntrospectSchemaResult|PslDefaultLiteralValue|BUILTIN_PSL_KIND_KEYS|flatPslCompositeTypes|PslReferentialAction|AggregateInputMatch|extractComponentIds|promoteBuiltinKinds|PslUniqueConstraint|ActivityStateStore|EmitContractResult|PslIndexConstraint|isAuthoringArgRef|storedNumeralText|createStateStore|StoredEnumMember|PslDefaultValue|RUNTIME_ABORTED|AdapterPackRef|runtimeAborted|DriverPackRef|entryForPlain|isNumeralText|MismatchCause|SchemaDiff|knownTags)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:assertResolvableTypeConstructorTemplates|assertNoAuthoringFieldNamespace|AUTHORING_TYPE_DESCRIPTOR_KINDS|resolveAuthoringTemplateValue|PslExtensionBlockPrintEntry|assembleAuthoringDataTypes|readWrittenValueIntoCodec|typeChoiceCombinationText|AuthoringDescriptorKinds|mergeAuthoringNamespaces|classifyEnumMemberType|duplicateStoredMembers|isAuthoringArgRef|PslExtensionBlock|StoredEnumMember|entryForPlain|knownTags)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/authoring['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:CONTRACT_CODEC_DESCRIPTOR_MISSING|storedNumeralText|isNumeralText)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/codec['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:AggregateInputMatch|AdapterPackRef|isRuntimeError|DriverPackRef)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/components['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:extractParameterizedOutputTypeImports|extractQueryOperationTypeImports|assembleControlMutationDefaults|timestampNowControlDescriptor|enforceHelperCodecInvariants|HelperCodecInvariantInput|resolvePslBacktickEscapes|resolveTemplateTagEscapes|TAGGED_LITERAL_MAX_BYTES|buildExtensionLoadOrder|extractCodecTypeImports|IntrospectSchemaResult|extractComponentIds|EmitContractResult|MismatchCause|SchemaDiff)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/control['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:assertRuntimeContractRequirementsSatisfied|instantiateExecutionStack|ExecutionStackInstance)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/execution['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:domainElementCoordinates|promoteBuiltinKinds)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/ir['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:AuthoringPslBlockDescriptorNamespace|PslExtensionBlockParsedAttribute|ParsedPslExtensionBlock|PslDefaultFunctionValue|PslDefaultLiteralValue|BUILTIN_PSL_KIND_KEYS|flatPslCompositeTypes|PslReferentialAction|PslUniqueConstraint|PslIndexConstraint|PslDefaultValue)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/psl-ast['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:ActivityStateStore|createStateStore|RUNTIME_ABORTED|runtimeAborted)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/runtime['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:normalizeContractConfig)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/config['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:normalizeContractConfig)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/config/config-types['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:buildEnumsMapForNamespace|compareByNameProperty|canonicalizeContract|computeExecutionHash|DomainModelShape|EnumMemberNames)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:IndexDef)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract-authoring['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:soleDomainNamespaceId)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract/default-namespace['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:buildEnumsMapForNamespace|EnumMemberNames)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract/enum-accessor['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:canonicalizeContract|computeExecutionHash)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract/hashing['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:compareByNameProperty)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract/hashing-utils['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:DomainModelShape)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract/validate-domain['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:errorEnumCodecNotInPackStack|errorJsonFormatNotSupported)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/errors['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:errorEnumCodecNotInPackStack|errorJsonFormatNotSupported)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/errors/control['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:ReturnSpec)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/operations['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:InterpretExtensionBlockAttributesInput|interpretExtensionBlockAttributes|PslAttributePositionalArgument|PslExtensionBlockAttributeArg|InterpretExtensionBlockInput|namespacePslExtensionBlocks|PslExtensionBlockPrintEntry|PslExtensionBlockAttribute|TYPE_ALIAS_ATTRIBUTE_NAMES|PslAttributeNamedArgument|PSL_UNRESOLVED_REFERENCE|interpretExtensionBlock|PslDefaultFunctionValue|PslNamedTypeDeclaration|PslDefaultLiteralValue|PslTypeConstructorCall|readResolvedAttributes|getPositionalArgument|ContributedTypeScope|DataTypeValueRefusal|PslAttributeArgument|WrittenScalarResult|diagnosticFromSpan|InspectableArgType|PslAttributeTarget|contributedTypeAt|PslDiagnosticCode|PslExtensionBlock|PslFieldAttribute|PslModelAttribute|readWrittenScalar|JsonValueArgType|PslCompositeType|readExpressionAs|typeAliasOfField|PslDefaultValue|ArgBindingSpec|PslDocumentAst|flatPslModels|interpretArgs|PslTypesBlock|PslAttribute|PslNamespace|ArgTypeKind|jsonValue|PslField|PslModel)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/psl-parser['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:writtenPresetType)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/psl-parser/interpret['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:createSyntaxTree|GreenNodeBuilder|castExpression|findChildToken|findFirstChild|isTriviaKind|greenToken|greenNode)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/psl-parser/syntax['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:tsTemplateText|JsonObject|JsonValue)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/ts-render['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:and|or)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/utils/result['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:DOCS_ERRORS_VERSION)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/utils/structured-error['\"`]"
        - "(?:import|export)\\s+(?:type\\s+)?\\{[^}]*(?<![\\w$])(?:ActivityStateStore|createStateStore|RUNTIME_ABORTED|runtimeAborted)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:postgres|mysql|mariadb|sqlite|mongo)/components/runtime['\"`]"
---

# `@prisma/orm-framework` publishes only the names extensions use

## `framework-names-an-extension-uses`

Every name `@prisma/orm-framework` publishes is one an extension may depend on, so the framework now publishes only the names that someone outside it uses: an extension, a target, a generated file, an application or the documentation. The names nothing outside the framework imported are no longer published. Their paths stay.

### Names that another path still exports

Each of these names stays published on another path, with the same declaration. Change the import's path; the name and its type do not change.

```ts
// Before
import type { PslExtensionBlock } from '@prisma/orm-framework/components/authoring';

// After
import type { PslExtensionBlock } from '@prisma/orm-framework/components/psl-ast';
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
| `@prisma/orm-framework/components/control` | `assembleControlMutationDefaults`, `buildExtensionLoadOrder`, `EmitContractResult`, `enforceHelperCodecInvariants`, `extractCodecTypeImports`, `extractComponentIds`, `extractParameterizedOutputTypeImports`, `extractQueryOperationTypeImports`, `HelperCodecInvariantInput`, `IntrospectSchemaResult`, `MismatchCause`, `resolvePslBacktickEscapes`, `SchemaDiff`, `TAGGED_LITERAL_MAX_BYTES`, `timestampNowControlDescriptor` |
| `@prisma/orm-framework/components/execution` | `assertRuntimeContractRequirementsSatisfied`, `ExecutionStackInstance`, `instantiateExecutionStack` |
| `@prisma/orm-framework/components/ir` | `domainElementCoordinates`, `promoteBuiltinKinds` |
| `@prisma/orm-framework/components/psl-ast` | `BUILTIN_PSL_KIND_KEYS`, `flatPslCompositeTypes`, `PslDefaultFunctionValue`, `PslDefaultLiteralValue`, `PslDefaultValue`, `PslIndexConstraint`, `PslReferentialAction`, `PslUniqueConstraint` |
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

Some of these names have a published way to do the same thing:

| Name | What to do instead |
| --- | --- |
| `assembleAuthoringDataTypes` | Call `assembleDataTypeSupport(components, dataTypeOfCodec)` from `components/authoring` and read its `support.entries`. |
| `enforceHelperCodecInvariants`, `HelperCodecInvariantInput` | Delete the call: `createControlStack` runs the same checks. |
| `entryForPlain`, `knownTags` | Read a written value with `readWrittenValue` from `components/authoring`: it finds the entry, and its `unknown-tag` refusal lists the known tags. |
| `readWrittenValueIntoCodec` | Delete the call. `readEnumBlockMembers` and `applyDiscriminatorRule` from `components/authoring` read enum members and `@@base` values into their codec with it, with the codec's checks; read enum blocks and discriminators with those two. |
| `buildEnumsMapForNamespace` | Use `buildNamespacedEnums(domain, codecFor)[namespaceId]` from `contract/enum-accessor`. |
| `canonicalizeContract` | Write `JSON.stringify(canonicalizeContractToObject(contract, options), null, 2)`. |
| `computeExecutionHash` | `buildExecutionSection` from `contract/hashing` builds the section with its `executionHash`. |
| `SchemaDiff` | Keep a `SchemaDiffIssue[]` and filter the array. |
| `timestampNowControlDescriptor` | Write `{ id: TIMESTAMP_NOW_GENERATOR_ID }`, importing `TIMESTAMP_NOW_GENERATOR_ID` from `components/authoring`. |
| `storedNumeralText` | Read a number's stored text with `createNumberClassifier` from `components/codec`: for a type with `form: 'text'`, its `value` is the stored text. |
| `isNumeralText` | Check the text with `createNumberClassifier` from `components/codec`, which returns `undefined` for text that is not a number. |
| `interpretArgs`, `ArgBindingSpec` | Read the arguments with `interpretAttribute`, or as a `funcCall` argument type. |
| `interpretExtensionBlock`, `interpretExtensionBlockAttributes` and their input types | Call `interpretExtensionBlocks`. |
| `readWrittenScalar`, `WrittenScalarResult` | Read a tagged literal with the `writtenScalar` argument type. |
| `InspectableArgType` | Write `ArgType<unknown, Ctx>`. |
| `ArgTypeKind`, `PslDefaultValue`, `PslDefaultFunctionValue`, `PslDefaultLiteralValue` | Switch on the value's `kind` without importing the type. |

### Each facade's `components/runtime` path

Each facade (`@prisma/orm-postgres`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-sqlite` and `@prisma/orm-mongo`) forwards `@prisma/orm-framework/components/runtime` whole, so its own `components/runtime` path no longer exports `ActivityStateStore`, `createStateStore`, `RUNTIME_ABORTED`, `runtimeAborted` either. No other path publishes them.
