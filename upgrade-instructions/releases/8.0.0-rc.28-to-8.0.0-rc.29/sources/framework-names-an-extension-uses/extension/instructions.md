---
changes:
  - id: framework-names-an-extension-uses
    summary: |
      `@prisma/orm-framework` no longer publishes 135 names on 23 of its paths: the ones nothing outside the framework imported. 30 of them stay published on another path of `@prisma/orm-framework` with the same declaration, such as `PslExtensionBlock`, which `components/authoring` no longer exports and `components/psl-ast` still does; import those from that path. The others are no longer published anywhere. The package-level paths `@prisma/orm-framework/components`, `/contract`, `/config` and `/errors` lose the same names as the paths they combine, and each facade's `components/runtime` path loses `ActivityStateStore`, `createStateStore`, `RUNTIME_ABORTED`, `runtimeAborted`. No path is removed, and nothing else changes.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:assertRuntimeContractRequirementsSatisfied|assertResolvableTypeConstructorTemplates|extractParameterizedOutputTypeImports|CONTRACT_CODEC_DESCRIPTOR_MISSING|extractQueryOperationTypeImports|assembleControlMutationDefaults|assertNoAuthoringFieldNamespace|AUTHORING_TYPE_DESCRIPTOR_KINDS|resolveAuthoringTemplateValue|timestampNowControlDescriptor|enforceHelperCodecInvariants|assembleAuthoringDataTypes|HelperCodecInvariantInput|instantiateExecutionStack|readWrittenValueIntoCodec|resolvePslBacktickEscapes|typeChoiceCombinationText|AuthoringDescriptorKinds|domainElementCoordinates|mergeAuthoringNamespaces|TAGGED_LITERAL_MAX_BYTES|buildExtensionLoadOrder|extractCodecTypeImports|PslDefaultFunctionValue|classifyEnumMemberType|duplicateStoredMembers|ExecutionStackInstance|IntrospectSchemaResult|PslDefaultLiteralValue|BUILTIN_PSL_KIND_KEYS|flatPslCompositeTypes|PslReferentialAction|AggregateInputMatch|extractComponentIds|promoteBuiltinKinds|PslUniqueConstraint|ActivityStateStore|EmitContractResult|PslIndexConstraint|isAuthoringArgRef|storedNumeralText|createStateStore|StoredEnumMember|PslDefaultValue|RUNTIME_ABORTED|AdapterPackRef|runtimeAborted|DriverPackRef|entryForPlain|isNumeralText|MismatchCause|SchemaDiff|knownTags)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:assertResolvableTypeConstructorTemplates|assertNoAuthoringFieldNamespace|AUTHORING_TYPE_DESCRIPTOR_KINDS|resolveAuthoringTemplateValue|PslExtensionBlockPrintEntry|assembleAuthoringDataTypes|readWrittenValueIntoCodec|typeChoiceCombinationText|AuthoringDescriptorKinds|mergeAuthoringNamespaces|classifyEnumMemberType|duplicateStoredMembers|isAuthoringArgRef|PslExtensionBlock|StoredEnumMember|entryForPlain|knownTags)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/authoring['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:CONTRACT_CODEC_DESCRIPTOR_MISSING|storedNumeralText|isNumeralText)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/codec['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:AggregateInputMatch|AdapterPackRef|isRuntimeError|DriverPackRef)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/components['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:extractParameterizedOutputTypeImports|extractQueryOperationTypeImports|assembleControlMutationDefaults|timestampNowControlDescriptor|enforceHelperCodecInvariants|HelperCodecInvariantInput|resolvePslBacktickEscapes|resolveTemplateTagEscapes|TAGGED_LITERAL_MAX_BYTES|buildExtensionLoadOrder|extractCodecTypeImports|IntrospectSchemaResult|extractComponentIds|EmitContractResult|MismatchCause|SchemaDiff)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/control['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:assertRuntimeContractRequirementsSatisfied|instantiateExecutionStack|ExecutionStackInstance)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/execution['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:domainElementCoordinates|promoteBuiltinKinds)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/ir['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:AuthoringPslBlockDescriptorNamespace|PslExtensionBlockParsedAttribute|ParsedPslExtensionBlock|PslDefaultFunctionValue|PslDefaultLiteralValue|BUILTIN_PSL_KIND_KEYS|flatPslCompositeTypes|PslReferentialAction|PslUniqueConstraint|PslIndexConstraint|PslDefaultValue)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/psl-ast['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ActivityStateStore|createStateStore|RUNTIME_ABORTED|runtimeAborted)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/runtime['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:normalizeContractConfig)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/config['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:normalizeContractConfig)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/config/config-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:buildEnumsMapForNamespace|compareByNameProperty|canonicalizeContract|computeExecutionHash|DomainModelShape|EnumMemberNames|EnumValues)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:IndexDef)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract-authoring['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:soleDomainNamespaceId)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract/default-namespace['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:buildEnumsMapForNamespace|EnumMemberNames|EnumValues)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract/enum-accessor['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:canonicalizeContract|computeExecutionHash)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract/hashing['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:compareByNameProperty)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract/hashing-utils['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:DomainModelShape)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/contract/validate-domain['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:errorEnumCodecNotInPackStack|errorJsonFormatNotSupported)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/errors['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:errorEnumCodecNotInPackStack|errorJsonFormatNotSupported)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/errors/control['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ReturnSpec)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/operations['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:InterpretExtensionBlockAttributesInput|interpretExtensionBlockAttributes|PslAttributePositionalArgument|PslExtensionBlockAttributeArg|InterpretExtensionBlockInput|namespacePslExtensionBlocks|PslExtensionBlockPrintEntry|PslExtensionBlockAttribute|TYPE_ALIAS_ATTRIBUTE_NAMES|PslAttributeNamedArgument|PSL_UNRESOLVED_REFERENCE|interpretExtensionBlock|PslDefaultFunctionValue|PslNamedTypeDeclaration|PslDefaultLiteralValue|PslTypeConstructorCall|readResolvedAttributes|getPositionalArgument|ContributedTypeScope|DataTypeValueRefusal|PslAttributeArgument|WrittenScalarResult|diagnosticFromSpan|InspectableArgType|PslAttributeTarget|contributedTypeAt|PslDiagnosticCode|PslExtensionBlock|PslFieldAttribute|PslModelAttribute|readWrittenScalar|JsonValueArgType|PslCompositeType|readExpressionAs|typeAliasOfField|PslDefaultValue|ArgBindingSpec|PslDocumentAst|flatPslModels|interpretArgs|PslTypesBlock|PslAttribute|PslNamespace|ArgTypeKind|jsonValue|PslField|PslModel)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/psl-parser['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:writtenPresetType)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/psl-parser/interpret['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:createSyntaxTree|GreenNodeBuilder|castExpression|findChildToken|findFirstChild|isTriviaKind|greenToken|greenNode)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/psl-parser/syntax['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:tsTemplateText|JsonObject|JsonValue)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/ts-render['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:and|or)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/utils/result['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:DOCS_ERRORS_VERSION)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/utils/structured-error['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ActivityStateStore|createStateStore|RUNTIME_ABORTED|runtimeAborted)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:postgres|mysql|mariadb|sqlite|mongo)/components/runtime['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/components['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:assertRuntimeContractRequirementsSatisfied|assertResolvableTypeConstructorTemplates|extractParameterizedOutputTypeImports|CONTRACT_CODEC_DESCRIPTOR_MISSING|extractQueryOperationTypeImports|assembleControlMutationDefaults|assertNoAuthoringFieldNamespace|AUTHORING_TYPE_DESCRIPTOR_KINDS|resolveAuthoringTemplateValue|timestampNowControlDescriptor|enforceHelperCodecInvariants|assembleAuthoringDataTypes|HelperCodecInvariantInput|instantiateExecutionStack|readWrittenValueIntoCodec|resolvePslBacktickEscapes|typeChoiceCombinationText|AuthoringDescriptorKinds|domainElementCoordinates|mergeAuthoringNamespaces|TAGGED_LITERAL_MAX_BYTES|buildExtensionLoadOrder|extractCodecTypeImports|PslDefaultFunctionValue|classifyEnumMemberType|duplicateStoredMembers|ExecutionStackInstance|IntrospectSchemaResult|PslDefaultLiteralValue|BUILTIN_PSL_KIND_KEYS|flatPslCompositeTypes|PslReferentialAction|AggregateInputMatch|extractComponentIds|promoteBuiltinKinds|PslUniqueConstraint|ActivityStateStore|EmitContractResult|PslIndexConstraint|isAuthoringArgRef|storedNumeralText|createStateStore|StoredEnumMember|PslDefaultValue|RUNTIME_ABORTED|AdapterPackRef|runtimeAborted|DriverPackRef|entryForPlain|isNumeralText|MismatchCause|SchemaDiff|knownTags)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:assertRuntimeContractRequirementsSatisfied|assertResolvableTypeConstructorTemplates|extractParameterizedOutputTypeImports|CONTRACT_CODEC_DESCRIPTOR_MISSING|extractQueryOperationTypeImports|assembleControlMutationDefaults|assertNoAuthoringFieldNamespace|AUTHORING_TYPE_DESCRIPTOR_KINDS|resolveAuthoringTemplateValue|timestampNowControlDescriptor|enforceHelperCodecInvariants|assembleAuthoringDataTypes|HelperCodecInvariantInput|instantiateExecutionStack|readWrittenValueIntoCodec|resolvePslBacktickEscapes|typeChoiceCombinationText|AuthoringDescriptorKinds|domainElementCoordinates|mergeAuthoringNamespaces|TAGGED_LITERAL_MAX_BYTES|buildExtensionLoadOrder|extractCodecTypeImports|PslDefaultFunctionValue|classifyEnumMemberType|duplicateStoredMembers|ExecutionStackInstance|IntrospectSchemaResult|PslDefaultLiteralValue|BUILTIN_PSL_KIND_KEYS|flatPslCompositeTypes|PslReferentialAction|AggregateInputMatch|extractComponentIds|promoteBuiltinKinds|PslUniqueConstraint|ActivityStateStore|EmitContractResult|PslIndexConstraint|isAuthoringArgRef|storedNumeralText|createStateStore|StoredEnumMember|PslDefaultValue|RUNTIME_ABORTED|AdapterPackRef|runtimeAborted|DriverPackRef|entryForPlain|isNumeralText|MismatchCause|SchemaDiff|knownTags)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:assertRuntimeContractRequirementsSatisfied|assertResolvableTypeConstructorTemplates|extractParameterizedOutputTypeImports|CONTRACT_CODEC_DESCRIPTOR_MISSING|extractQueryOperationTypeImports|assembleControlMutationDefaults|assertNoAuthoringFieldNamespace|AUTHORING_TYPE_DESCRIPTOR_KINDS|resolveAuthoringTemplateValue|timestampNowControlDescriptor|enforceHelperCodecInvariants|assembleAuthoringDataTypes|HelperCodecInvariantInput|instantiateExecutionStack|readWrittenValueIntoCodec|resolvePslBacktickEscapes|typeChoiceCombinationText|AuthoringDescriptorKinds|domainElementCoordinates|mergeAuthoringNamespaces|TAGGED_LITERAL_MAX_BYTES|buildExtensionLoadOrder|extractCodecTypeImports|PslDefaultFunctionValue|classifyEnumMemberType|duplicateStoredMembers|ExecutionStackInstance|IntrospectSchemaResult|PslDefaultLiteralValue|BUILTIN_PSL_KIND_KEYS|flatPslCompositeTypes|PslReferentialAction|AggregateInputMatch|extractComponentIds|promoteBuiltinKinds|PslUniqueConstraint|ActivityStateStore|EmitContractResult|PslIndexConstraint|isAuthoringArgRef|storedNumeralText|createStateStore|StoredEnumMember|PslDefaultValue|RUNTIME_ABORTED|AdapterPackRef|runtimeAborted|DriverPackRef|entryForPlain|isNumeralText|MismatchCause|SchemaDiff|knownTags)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/components/authoring['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:assertResolvableTypeConstructorTemplates|assertNoAuthoringFieldNamespace|AUTHORING_TYPE_DESCRIPTOR_KINDS|resolveAuthoringTemplateValue|PslExtensionBlockPrintEntry|assembleAuthoringDataTypes|readWrittenValueIntoCodec|typeChoiceCombinationText|AuthoringDescriptorKinds|mergeAuthoringNamespaces|classifyEnumMemberType|duplicateStoredMembers|isAuthoringArgRef|PslExtensionBlock|StoredEnumMember|entryForPlain|knownTags)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:assertResolvableTypeConstructorTemplates|assertNoAuthoringFieldNamespace|AUTHORING_TYPE_DESCRIPTOR_KINDS|resolveAuthoringTemplateValue|PslExtensionBlockPrintEntry|assembleAuthoringDataTypes|readWrittenValueIntoCodec|typeChoiceCombinationText|AuthoringDescriptorKinds|mergeAuthoringNamespaces|classifyEnumMemberType|duplicateStoredMembers|isAuthoringArgRef|PslExtensionBlock|StoredEnumMember|entryForPlain|knownTags)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:assertResolvableTypeConstructorTemplates|assertNoAuthoringFieldNamespace|AUTHORING_TYPE_DESCRIPTOR_KINDS|resolveAuthoringTemplateValue|PslExtensionBlockPrintEntry|assembleAuthoringDataTypes|readWrittenValueIntoCodec|typeChoiceCombinationText|AuthoringDescriptorKinds|mergeAuthoringNamespaces|classifyEnumMemberType|duplicateStoredMembers|isAuthoringArgRef|PslExtensionBlock|StoredEnumMember|entryForPlain|knownTags)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/components/codec['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:CONTRACT_CODEC_DESCRIPTOR_MISSING|storedNumeralText|isNumeralText)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:CONTRACT_CODEC_DESCRIPTOR_MISSING|storedNumeralText|isNumeralText)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:CONTRACT_CODEC_DESCRIPTOR_MISSING|storedNumeralText|isNumeralText)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/components/components['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:AggregateInputMatch|AdapterPackRef|isRuntimeError|DriverPackRef)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:AggregateInputMatch|AdapterPackRef|isRuntimeError|DriverPackRef)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:AggregateInputMatch|AdapterPackRef|isRuntimeError|DriverPackRef)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/components/control['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:extractParameterizedOutputTypeImports|extractQueryOperationTypeImports|assembleControlMutationDefaults|timestampNowControlDescriptor|enforceHelperCodecInvariants|HelperCodecInvariantInput|resolvePslBacktickEscapes|resolveTemplateTagEscapes|TAGGED_LITERAL_MAX_BYTES|buildExtensionLoadOrder|extractCodecTypeImports|IntrospectSchemaResult|extractComponentIds|EmitContractResult|MismatchCause|SchemaDiff)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:extractParameterizedOutputTypeImports|extractQueryOperationTypeImports|assembleControlMutationDefaults|timestampNowControlDescriptor|enforceHelperCodecInvariants|HelperCodecInvariantInput|resolvePslBacktickEscapes|resolveTemplateTagEscapes|TAGGED_LITERAL_MAX_BYTES|buildExtensionLoadOrder|extractCodecTypeImports|IntrospectSchemaResult|extractComponentIds|EmitContractResult|MismatchCause|SchemaDiff)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:extractParameterizedOutputTypeImports|extractQueryOperationTypeImports|assembleControlMutationDefaults|timestampNowControlDescriptor|enforceHelperCodecInvariants|HelperCodecInvariantInput|resolvePslBacktickEscapes|resolveTemplateTagEscapes|TAGGED_LITERAL_MAX_BYTES|buildExtensionLoadOrder|extractCodecTypeImports|IntrospectSchemaResult|extractComponentIds|EmitContractResult|MismatchCause|SchemaDiff)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/components/execution['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:assertRuntimeContractRequirementsSatisfied|instantiateExecutionStack|ExecutionStackInstance)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:assertRuntimeContractRequirementsSatisfied|instantiateExecutionStack|ExecutionStackInstance)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:assertRuntimeContractRequirementsSatisfied|instantiateExecutionStack|ExecutionStackInstance)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/components/ir['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:domainElementCoordinates|promoteBuiltinKinds)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:domainElementCoordinates|promoteBuiltinKinds)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:domainElementCoordinates|promoteBuiltinKinds)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/components/psl-ast['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:AuthoringPslBlockDescriptorNamespace|PslExtensionBlockParsedAttribute|ParsedPslExtensionBlock|PslDefaultFunctionValue|PslDefaultLiteralValue|BUILTIN_PSL_KIND_KEYS|flatPslCompositeTypes|PslReferentialAction|PslUniqueConstraint|PslIndexConstraint|PslDefaultValue)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:AuthoringPslBlockDescriptorNamespace|PslExtensionBlockParsedAttribute|ParsedPslExtensionBlock|PslDefaultFunctionValue|PslDefaultLiteralValue|BUILTIN_PSL_KIND_KEYS|flatPslCompositeTypes|PslReferentialAction|PslUniqueConstraint|PslIndexConstraint|PslDefaultValue)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:AuthoringPslBlockDescriptorNamespace|PslExtensionBlockParsedAttribute|ParsedPslExtensionBlock|PslDefaultFunctionValue|PslDefaultLiteralValue|BUILTIN_PSL_KIND_KEYS|flatPslCompositeTypes|PslReferentialAction|PslUniqueConstraint|PslIndexConstraint|PslDefaultValue)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/components/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ActivityStateStore|createStateStore|RUNTIME_ABORTED|runtimeAborted)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ActivityStateStore|createStateStore|RUNTIME_ABORTED|runtimeAborted)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ActivityStateStore|createStateStore|RUNTIME_ABORTED|runtimeAborted)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/config['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:normalizeContractConfig)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:normalizeContractConfig)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:normalizeContractConfig)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/config/config-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:normalizeContractConfig)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:normalizeContractConfig)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:normalizeContractConfig)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/contract['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:buildEnumsMapForNamespace|compareByNameProperty|canonicalizeContract|computeExecutionHash|DomainModelShape|EnumMemberNames|EnumValues)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:buildEnumsMapForNamespace|compareByNameProperty|canonicalizeContract|computeExecutionHash|DomainModelShape|EnumMemberNames|EnumValues)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:buildEnumsMapForNamespace|compareByNameProperty|canonicalizeContract|computeExecutionHash|DomainModelShape|EnumMemberNames|EnumValues)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/contract-authoring['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:IndexDef)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:IndexDef)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:IndexDef)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/contract/default-namespace['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:soleDomainNamespaceId)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:soleDomainNamespaceId)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:soleDomainNamespaceId)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/contract/enum-accessor['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:buildEnumsMapForNamespace|EnumMemberNames|EnumValues)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:buildEnumsMapForNamespace|EnumMemberNames|EnumValues)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:buildEnumsMapForNamespace|EnumMemberNames|EnumValues)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/contract/hashing['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:canonicalizeContract|computeExecutionHash)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:canonicalizeContract|computeExecutionHash)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:canonicalizeContract|computeExecutionHash)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/contract/hashing-utils['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:compareByNameProperty)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:compareByNameProperty)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:compareByNameProperty)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/contract/validate-domain['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:DomainModelShape)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:DomainModelShape)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:DomainModelShape)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/errors['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:errorEnumCodecNotInPackStack|errorJsonFormatNotSupported)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:errorEnumCodecNotInPackStack|errorJsonFormatNotSupported)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:errorEnumCodecNotInPackStack|errorJsonFormatNotSupported)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/errors/control['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:errorEnumCodecNotInPackStack|errorJsonFormatNotSupported)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:errorEnumCodecNotInPackStack|errorJsonFormatNotSupported)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:errorEnumCodecNotInPackStack|errorJsonFormatNotSupported)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/operations['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ReturnSpec)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ReturnSpec)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ReturnSpec)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/psl-parser['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:InterpretExtensionBlockAttributesInput|interpretExtensionBlockAttributes|PslAttributePositionalArgument|PslExtensionBlockAttributeArg|InterpretExtensionBlockInput|namespacePslExtensionBlocks|PslExtensionBlockPrintEntry|PslExtensionBlockAttribute|TYPE_ALIAS_ATTRIBUTE_NAMES|PslAttributeNamedArgument|PSL_UNRESOLVED_REFERENCE|interpretExtensionBlock|PslDefaultFunctionValue|PslNamedTypeDeclaration|PslDefaultLiteralValue|PslTypeConstructorCall|readResolvedAttributes|getPositionalArgument|ContributedTypeScope|DataTypeValueRefusal|PslAttributeArgument|WrittenScalarResult|diagnosticFromSpan|InspectableArgType|PslAttributeTarget|contributedTypeAt|PslDiagnosticCode|PslExtensionBlock|PslFieldAttribute|PslModelAttribute|readWrittenScalar|JsonValueArgType|PslCompositeType|readExpressionAs|typeAliasOfField|PslDefaultValue|ArgBindingSpec|PslDocumentAst|flatPslModels|interpretArgs|PslTypesBlock|PslAttribute|PslNamespace|ArgTypeKind|jsonValue|PslField|PslModel)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:InterpretExtensionBlockAttributesInput|interpretExtensionBlockAttributes|PslAttributePositionalArgument|PslExtensionBlockAttributeArg|InterpretExtensionBlockInput|namespacePslExtensionBlocks|PslExtensionBlockPrintEntry|PslExtensionBlockAttribute|TYPE_ALIAS_ATTRIBUTE_NAMES|PslAttributeNamedArgument|PSL_UNRESOLVED_REFERENCE|interpretExtensionBlock|PslDefaultFunctionValue|PslNamedTypeDeclaration|PslDefaultLiteralValue|PslTypeConstructorCall|readResolvedAttributes|getPositionalArgument|ContributedTypeScope|DataTypeValueRefusal|PslAttributeArgument|WrittenScalarResult|diagnosticFromSpan|InspectableArgType|PslAttributeTarget|contributedTypeAt|PslDiagnosticCode|PslExtensionBlock|PslFieldAttribute|PslModelAttribute|readWrittenScalar|JsonValueArgType|PslCompositeType|readExpressionAs|typeAliasOfField|PslDefaultValue|ArgBindingSpec|PslDocumentAst|flatPslModels|interpretArgs|PslTypesBlock|PslAttribute|PslNamespace|ArgTypeKind|jsonValue|PslField|PslModel)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:InterpretExtensionBlockAttributesInput|interpretExtensionBlockAttributes|PslAttributePositionalArgument|PslExtensionBlockAttributeArg|InterpretExtensionBlockInput|namespacePslExtensionBlocks|PslExtensionBlockPrintEntry|PslExtensionBlockAttribute|TYPE_ALIAS_ATTRIBUTE_NAMES|PslAttributeNamedArgument|PSL_UNRESOLVED_REFERENCE|interpretExtensionBlock|PslDefaultFunctionValue|PslNamedTypeDeclaration|PslDefaultLiteralValue|PslTypeConstructorCall|readResolvedAttributes|getPositionalArgument|ContributedTypeScope|DataTypeValueRefusal|PslAttributeArgument|WrittenScalarResult|diagnosticFromSpan|InspectableArgType|PslAttributeTarget|contributedTypeAt|PslDiagnosticCode|PslExtensionBlock|PslFieldAttribute|PslModelAttribute|readWrittenScalar|JsonValueArgType|PslCompositeType|readExpressionAs|typeAliasOfField|PslDefaultValue|ArgBindingSpec|PslDocumentAst|flatPslModels|interpretArgs|PslTypesBlock|PslAttribute|PslNamespace|ArgTypeKind|jsonValue|PslField|PslModel)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/psl-parser/interpret['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:writtenPresetType)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:writtenPresetType)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:writtenPresetType)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/psl-parser/syntax['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:createSyntaxTree|GreenNodeBuilder|castExpression|findChildToken|findFirstChild|isTriviaKind|greenToken|greenNode)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:createSyntaxTree|GreenNodeBuilder|castExpression|findChildToken|findFirstChild|isTriviaKind|greenToken|greenNode)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:createSyntaxTree|GreenNodeBuilder|castExpression|findChildToken|findFirstChild|isTriviaKind|greenToken|greenNode)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/ts-render['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:tsTemplateText|JsonObject|JsonValue)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:tsTemplateText|JsonObject|JsonValue)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:tsTemplateText|JsonObject|JsonValue)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/utils/result['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:and|or)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:and|or)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:and|or)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/utils/structured-error['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:DOCS_ERRORS_VERSION)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:DOCS_ERRORS_VERSION)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:DOCS_ERRORS_VERSION)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:postgres|mysql|mariadb|sqlite|mongo)/components/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ActivityStateStore|createStateStore|RUNTIME_ABORTED|runtimeAborted)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ActivityStateStore|createStateStore|RUNTIME_ABORTED|runtimeAborted)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ActivityStateStore|createStateStore|RUNTIME_ABORTED|runtimeAborted)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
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
| `@prisma/orm-framework/contract/enum-accessor` | `buildEnumsMapForNamespace`, `EnumMemberNames`, `EnumValues` |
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
| `readWrittenValueIntoCodec` | `readEnumBlockMembers` and `applyDiscriminatorRule` from `components/authoring` read enum members and `@@base` values into their codec with it, with the codec's checks; read enum blocks and discriminators with those two. To read another value into a codec, see the code below. |
| `buildEnumsMapForNamespace` | Call `buildNamespacedEnums` from `contract/enum-accessor` with a domain that holds only that namespace, and use `{}` when the namespace is absent; see the code below. Given the whole domain, it calls `codecFor` for every enum of every namespace, so it throws when `codecFor` has no codec for an enum in another namespace. |
| `EnumValues` | Read the accessor's values: `NamespacedEnums<Contract>['ns']['Role']['values'][number]` is the union `EnumValues` gave. |
| `canonicalizeContract` | Write `JSON.stringify(canonicalizeContractToObject(contract, { serializeContract, normalizeStorage }), null, 2)`, with `canonicalizeContractToObject` from `contract/hashing` and the serializer's `normalizeStorage`. |
| `computeExecutionHash` | `buildExecutionSection` from `contract/hashing` builds the section with its `executionHash`. |
| `SchemaDiff` | Keep a `SchemaDiffIssue[]` and filter the array. |
| `timestampNowControlDescriptor` | Write `{ id: TIMESTAMP_NOW_GENERATOR_ID }`, importing `TIMESTAMP_NOW_GENERATOR_ID` from `components/authoring`. |
| `storedNumeralText` | Read a number's stored text with `createNumberClassifier` from `components/codec`, built to hold every number; see the code below. |
| `isNumeralText` | Test whether `createNumberClassifier` from `components/codec`, built to hold every number, returns a value; see the code below. A classifier built from a target's number types is not a numeral test, because it refuses numbers none of its types holds. |
| `interpretArgs`, `ArgBindingSpec` | Read the arguments with `interpretAttribute`, or as a `funcCall` argument type. |
| `interpretExtensionBlock`, `interpretExtensionBlockAttributes` and their input types | Call `interpretExtensionBlocks`. It leaves out a block with any diagnostic, with all its attributes; to keep the valid attributes of such a block, read each declared attribute with `interpretAttribute`, building its spec with the factory in the extension's own `PslBlockSpecDescriptor`, `factory(blockSpecContext({ symbols, dataTypes }))`, and report undeclared and repeated attributes yourself; the code below also keeps each attribute's `span` and `argSpans`. |
| `readWrittenScalar`, `WrittenScalarResult` | In an attribute's arguments, read a literal with the `writtenScalar` argument type. `writtenScalar` wraps an argument type, so it cannot read an expression on its own; for that, read the literal with the syntax classes of `psl-parser/syntax`, as the code below shows. |
| `InspectableArgType` | Write `ArgType<unknown, Ctx>`. |
| `ArgTypeKind`, `PslDefaultValue`, `PslDefaultFunctionValue`, `PslDefaultLiteralValue` | Switch on the value's `kind` without importing the type. |

#### Code for some of the removed helpers

A numeral test and a number's stored text. With no integer steps, every whole number goes to `largerWhole`; with no `words`, `NaN`, `Infinity` and `-Infinity` are not numbers. So this classifier returns a value for exactly the text the removed `isNumeralText` accepted, and `storedNumeralText` returns other text as it was, like the removed helper. The id given to `dataTypeId` only labels the result; it must be a lower-case `owner/name` id of letters, digits and hyphens.

```ts
import { createNumberClassifier, dataTypeId } from '@prisma/orm-framework/components/codec';

const numeral = { type: dataTypeId('my-extension/numeral'), form: 'text' } as const;
const classifyNumeral = createNumberClassifier({ integers: [], largerWhole: numeral, fraction: numeral });

function isNumeralText(text: string): boolean {
  return classifyNumeral(text) !== undefined;
}

function storedNumeralText(text: string): string {
  const stored = classifyNumeral(text)?.value;
  return typeof stored === 'string' ? stored : text;
}
```

The enums of one namespace, with `buildNamespacedEnums` from `@prisma/orm-framework/contract/enum-accessor`:

```ts
const namespace = domain.namespaces[namespaceId];
const enums =
  namespace === undefined
    ? {}
    : (buildNamespacedEnums({ ...domain, namespaces: { [namespaceId]: namespace } }, codecFor)[
        namespaceId
      ] ?? {});
```

A literal expression read on its own, as `readWrittenScalar` did. Like the removed function, it says why there is no value: `not-a-literal` with what it `found`, or the `reason` a tagged literal's text cannot be read (`nul` or `too-large`).

```ts
import type {
  TaggedLiteralCanonicalization,
  WrittenScalar,
} from '@prisma/orm-framework/components/authoring';
import {
  ArrayLiteralAst,
  BooleanLiteralExprAst,
  type ExpressionAst,
  FunctionCallAst,
  IdentifierAst,
  NumberLiteralExprAst,
  ObjectLiteralExprAst,
  StringLiteralExprAst,
  TaggedLiteralExprAst,
} from '@prisma/orm-framework/psl-parser/syntax';

type LiteralRead =
  | { readonly ok: true; readonly written: WrittenScalar }
  | {
      readonly ok: false;
      readonly reason: Extract<TaggedLiteralCanonicalization, { readonly ok: false }>['reason'];
    }
  | {
      readonly ok: false;
      readonly reason: 'not-a-literal';
      readonly found: 'an identifier' | 'a function call' | 'a list' | 'an object' | 'an expression';
    };

function readLiteral(expression: ExpressionAst): LiteralRead {
  const syntax = expression.syntax;
  const text = StringLiteralExprAst.cast(syntax)?.value();
  if (text !== undefined) return { ok: true, written: { kind: 'string', text } };
  const number = NumberLiteralExprAst.cast(syntax);
  if (number !== undefined) {
    const digits = number.token()?.text;
    return digits === undefined
      ? { ok: false, reason: 'not-a-literal', found: 'an expression' }
      : { ok: true, written: { kind: 'number', text: digits } };
  }
  const value = BooleanLiteralExprAst.cast(syntax)?.value();
  if (value !== undefined) return { ok: true, written: { kind: 'boolean', value } };
  const tagged = TaggedLiteralExprAst.cast(syntax);
  if (tagged !== undefined) {
    const canonical = tagged.canonicalization();
    return canonical.ok
      ? { ok: true, written: { kind: 'tag', tag: tagged.tagName(), text: canonical.text } }
      : { ok: false, reason: canonical.reason };
  }
  const found =
    IdentifierAst.cast(syntax) !== undefined
      ? 'an identifier'
      : FunctionCallAst.cast(syntax) !== undefined
        ? 'a function call'
        : ArrayLiteralAst.cast(syntax) !== undefined
          ? 'a list'
          : ObjectLiteralExprAst.cast(syntax) !== undefined
            ? 'an object'
            : 'an expression';
  return { ok: false, reason: 'not-a-literal', found };
}
```

A written value read into a codec, as `readWrittenValueIntoCodec` did for one value: read it, cast it to the codec's data type, build it under the codec's type parameters, let the codec check it, and store it. `valueFrom` and `fromDataTypeValue` throw when they refuse the value; the code returns that refusal, as the removed helper did with `PSL_VALUE_REFUSED`, and lets an `InvariantError`, which means a bug rather than a refused value, go on throwing. `isInvariantError` from `@prisma/orm-framework/utils/invariant-error` tells the two apart. A value the type parameters refuse is refused by `castTypedValue` instead, as a `CastRefusal` of kind `refused-by-type`; the removed helper reported that as `PSL_VALUE_REFUSED` too. `describeRefusal` from `@prisma/orm-framework/components/authoring` words a `ReadRefusal` or `CastRefusal` as a code and a message, as the removed helper did. A written list is read element by element, then through the data type's `listCast`.

```ts
import {
  type CastRefusal,
  castTypedValue,
  type DataTypeSupport,
  type ReadRefusal,
  readWrittenValue,
  type WrittenScalar,
} from '@prisma/orm-framework/components/authoring';
import {
  type CodecLookupWithDescriptors,
  type CodecRef,
  codecForRef,
  dataTypeParams,
} from '@prisma/orm-framework/components/codec';
import type { JsonValue } from '@prisma/orm-framework/contract/types';
import { InvariantError, isInvariantError } from '@prisma/orm-framework/utils/invariant-error';

type StoredRead =
  | { readonly ok: true; readonly stored: JsonValue }
  | {
      readonly ok: false;
      readonly refusal:
        | ReadRefusal
        | CastRefusal
        | { readonly kind: 'value-refused'; readonly message: string };
    };

function readIntoCodec(
  support: DataTypeSupport,
  codecLookup: CodecLookupWithDescriptors,
  ref: CodecRef,
  written: WrittenScalar,
): StoredRead {
  const codec = codecForRef(codecLookup, ref);
  if (codec === undefined) throw new InvariantError(`No codec is registered for "${ref.codecId}".`);
  const params = dataTypeParams(codec.dataType, ref.typeParams);
  const read = readWrittenValue(support, written);
  if (!read.ok) return { ok: false, refusal: read.failure };
  const cast = castTypedValue(support, codec.dataType.id, params, read.value);
  if (!cast.ok) return { ok: false, refusal: cast.failure };
  try {
    const value = codec.dataType.valueFrom(cast.value.value, params);
    codec.fromDataTypeValue(value);
    return { ok: true, stored: codec.dataType.toContract(value) };
  } catch (error) {
    if (isInvariantError(error)) throw error;
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, refusal: { kind: 'value-refused', message } };
  }
}
```

A block attribute read on its own, keeping the `span` and `argSpans` that `interpretExtensionBlockAttributes` returned for each valid attribute. `factory` comes from the extension's own `PslBlockSpecDescriptor`; report undeclared and repeated attributes yourself.

```ts
import type { PslExtensionBlockParsedAttribute } from '@prisma/orm-framework/components/authoring';
import type { PslSpan } from '@prisma/orm-framework/components/psl-ast';
import {
  type BlockAttributeCtx,
  type BlockAttributeSpecFactory,
  type BlockSpecContext,
  type BlockSymbol,
  interpretAttribute,
  type PslDiagnostic,
} from '@prisma/orm-framework/psl-parser';
import { ok, type Result } from '@prisma/orm-framework/utils/result';

function readBlockAttribute(
  attribute: BlockSymbol['attributes'][number],
  factory: BlockAttributeSpecFactory,
  specContext: BlockSpecContext,
  ctx: BlockAttributeCtx,
): Result<PslExtensionBlockParsedAttribute, readonly PslDiagnostic[]> {
  const spec = factory(specContext);
  const result = interpretAttribute(attribute.node, spec, ctx);
  if (!result.ok) return result;
  const argSpans: Record<string, PslSpan> = {};
  let positionalSlot = 0;
  for (const arg of attribute.args) {
    const key = arg.name ?? spec.positional[positionalSlot++]?.key;
    if (key !== undefined) argSpans[key] = arg.span;
  }
  return ok({ args: result.value, argSpans, span: attribute.span });
}
```

### Each facade's `components/runtime` path

Each facade (`@prisma/orm-postgres`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-sqlite` and `@prisma/orm-mongo`) forwards `@prisma/orm-framework/components/runtime` whole, so its own `components/runtime` path no longer exports `ActivityStateStore`, `createStateStore`, `RUNTIME_ABORTED`, `runtimeAborted` either. No other path publishes them.
