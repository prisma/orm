---
changes:
  - id: names-re-exported-from-another-package
    summary: |
      A published package that is not a database's facade no longer passes on names another published package owns. 108 re-exports leave `@prisma/orm-family-mongo`, `@prisma/orm-family-sql`, `@prisma/orm-target-mongo`, `@prisma/orm-target-mysql`, `@prisma/orm-target-postgres`, `@prisma/orm-target-sqlite`, `@prisma/orm-toolchain`; each name stays published by the package that declares it, with the same declaration, so change the import's path. `unknownTypeChoiceArgumentMessage` is no longer published. The facades forward some of these paths whole, so their paths lose the same names. No path is removed.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec|Scalars|Shape)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-mongo/contract['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:isEnumTypeHandle|ContractConfig|EnumTypeHandle|BoundEnumType|bindEnumType|CodecTypeMap|EnumMember|enumType|member)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-mongo/contract-ts['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ContractConfig)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-mongo/contract-ts/config-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:isEnumTypeHandle|EnumTypeHandle|BoundEnumType|bindEnumType|CodecTypeMap|EnumMember|enumType|member)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-mongo/contract-ts/contract-builder['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SimplifyDeep)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-mongo/orm['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RuntimeTargetInstance)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-mongo/runtime['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec|Scalars|Shape)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-sql/contract['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ContractConfig)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-sql/contract-ts/config-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:EnumTypeHandle|bindEnumType|CodecTypeMap|CodecInput|EnumMember|enumType|member)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-sql/contract-ts/contract-builder['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec|Scalars|Shape)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-sql/contract/types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-sql/family/control['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-sql/relational-core['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-sql/relational-core/ast['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-sql/runtime['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:unknownTypeChoiceArgumentMessage)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:unknownTypeChoiceArgumentMessage)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-framework/components/authoring['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:MongoControlDriverInstance)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-mongo/adapter/control['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-mongo/target['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-mongo/target/codec-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-mysql/target['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-mysql/target/codec-ids['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:suppressIdleConnectionErrors)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/driver['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:suppressIdleConnectionErrors)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/driver/runtime['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/codec-ids['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-sqlite/target['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-sqlite/target/codec-ids['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ResolvedMigrationStatement|VerifyDatabaseSchemaResult|MigrationOperationSubject|MigrationPlanSubjects|VerifyDatabaseResult|MigrationSubject|ControlStack)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-toolchain/cli/control-api['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:PrismaConfig)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-toolchain/config-loader['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ContractSpaceHeadRef|MigrationPackage)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-toolchain/migration-tools['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:MigrationPackage)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-toolchain/migration-tools/package['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:ContractSpaceHeadRef)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-toolchain/migration-tools/spaces['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-mongo/contract['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RelationNamesOf|ShapeSpec|Scalars|Shape)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RelationNamesOf|ShapeSpec|Scalars|Shape)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec|Scalars|Shape)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-mongo/contract-ts['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:isEnumTypeHandle|ContractConfig|EnumTypeHandle|BoundEnumType|bindEnumType|CodecTypeMap|EnumMember|enumType|member)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:isEnumTypeHandle|ContractConfig|EnumTypeHandle|BoundEnumType|bindEnumType|CodecTypeMap|EnumMember|enumType|member)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:isEnumTypeHandle|ContractConfig|EnumTypeHandle|BoundEnumType|bindEnumType|CodecTypeMap|EnumMember|enumType|member)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-mongo/contract-ts/config-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ContractConfig)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ContractConfig)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ContractConfig)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-mongo/contract-ts/contract-builder['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:isEnumTypeHandle|EnumTypeHandle|BoundEnumType|bindEnumType|CodecTypeMap|EnumMember|enumType|member)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:isEnumTypeHandle|EnumTypeHandle|BoundEnumType|bindEnumType|CodecTypeMap|EnumMember|enumType|member)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:isEnumTypeHandle|EnumTypeHandle|BoundEnumType|bindEnumType|CodecTypeMap|EnumMember|enumType|member)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-mongo/orm['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SimplifyDeep)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SimplifyDeep)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SimplifyDeep)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-mongo/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RuntimeTargetInstance)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RuntimeTargetInstance)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RuntimeTargetInstance)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-sql/contract['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RelationNamesOf|ShapeSpec|Scalars|Shape)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RelationNamesOf|ShapeSpec|Scalars|Shape)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec|Scalars|Shape)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-sql/contract-ts/config-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ContractConfig)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ContractConfig)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ContractConfig)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-sql/contract-ts/contract-builder['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:EnumTypeHandle|bindEnumType|CodecTypeMap|CodecInput|EnumMember|enumType|member)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:EnumTypeHandle|bindEnumType|CodecTypeMap|CodecInput|EnumMember|enumType|member)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:EnumTypeHandle|bindEnumType|CodecTypeMap|CodecInput|EnumMember|enumType|member)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-sql/contract/types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:RelationNamesOf|ShapeSpec|Scalars|Shape)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:RelationNamesOf|ShapeSpec|Scalars|Shape)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:RelationNamesOf|ShapeSpec|Scalars|Shape)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-sql/family/control['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:TargetMigrationsCapability|MigrationOperationPolicy|MigrationPlannerConflict|MigrationOperationClass|MigrationPlanOperation|MigrationPlan)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-sql/relational-core['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-sql/relational-core/ast['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:CodecCallContext|CodecDescriptor|CodecTrait|CodecRef)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-sql/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ActivityFinalizedResult|ActivityInterceptResult|ExecuteInterceptResult|ClientActivityResult|QueryInterceptResult|ActivityEndedResult|ClientActivityKind|ClientActivityEnd|ActivityParent|ClientActivity|StartActivity|RuntimeMode|Activity|Log)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/components['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:unknownTypeChoiceArgumentMessage)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:unknownTypeChoiceArgumentMessage)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:unknownTypeChoiceArgumentMessage)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-framework/components/authoring['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:unknownTypeChoiceArgumentMessage)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:unknownTypeChoiceArgumentMessage)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:unknownTypeChoiceArgumentMessage)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-mongo/adapter/control['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:MongoControlDriverInstance)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:MongoControlDriverInstance)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:MongoControlDriverInstance)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-mongo/target['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:BsonInputValue|BsonScalar|BsonValue)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-mongo/target/codec-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:BsonInputValue|BsonScalar|BsonValue)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:BsonInputValue|BsonScalar|BsonValue)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-mysql/target['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-mysql/target/codec-ids['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/driver['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:suppressIdleConnectionErrors)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:suppressIdleConnectionErrors)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:suppressIdleConnectionErrors)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/driver/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:suppressIdleConnectionErrors)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:suppressIdleConnectionErrors)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:suppressIdleConnectionErrors)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/codec-ids['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-sqlite/target['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-sqlite/target/codec-ids['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:SQL_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|SQL_CHAR_CODEC_ID|SQL_INT_CODEC_ID|SQL_RAW_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-toolchain/cli/control-api['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ResolvedMigrationStatement|VerifyDatabaseSchemaResult|MigrationOperationSubject|MigrationPlanSubjects|VerifyDatabaseResult|MigrationSubject|ControlStack)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ResolvedMigrationStatement|VerifyDatabaseSchemaResult|MigrationOperationSubject|MigrationPlanSubjects|VerifyDatabaseResult|MigrationSubject|ControlStack)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ResolvedMigrationStatement|VerifyDatabaseSchemaResult|MigrationOperationSubject|MigrationPlanSubjects|VerifyDatabaseResult|MigrationSubject|ControlStack)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-toolchain/config-loader['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:PrismaConfig)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:PrismaConfig)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:PrismaConfig)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-toolchain/migration-tools['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ContractSpaceHeadRef|MigrationPackage)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ContractSpaceHeadRef|MigrationPackage)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ContractSpaceHeadRef|MigrationPackage)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-toolchain/migration-tools/package['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:MigrationPackage)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:MigrationPackage)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:MigrationPackage)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-toolchain/migration-tools/spaces['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:ContractSpaceHeadRef)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:ContractSpaceHeadRef)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:ContractSpaceHeadRef)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
---

# Only a database's facade passes on another package's names

## `names-re-exported-from-another-package`

Every name a GA Prisma 8 package publishes is promised until Prisma 9 (see [Versions and support](https://github.com/prisma/prisma/blob/main/docs/oss/versioning.md)). A name a package re-exports from another package is promised a second time, at a second path, and hides which package owns it. So from Prisma 8.0, only a database's facade (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-mongo`) passes on other packages' names, because forwarding the platform's paths to an application is what a facade is for. The other packages publish only their own names.

A few re-exports stay, each for a stated reason:

- Files Prisma generated, or our other products, import them at the old path.
- The MariaDB target passes on the MySQL target's operation types, so a package built on MariaDB needs only one target.
- `@prisma/orm-toolchain/cli/config-types` keeps the generic `defineConfig` and `ContractConfig` for configs that name their own family, target, adapter and driver.

### Names that moved to the package that declares them

Each of these names is still published, with the same declaration, by the package that declares it. Change the import's path; the name and its type do not change, except where the table gives a new name: `Log` was the framework's `RuntimeLog` under another name.

| Name | Before | After |
| --- | --- | --- |
| `RelationNamesOf` | `@prisma/orm-family-mongo/contract` | `@prisma/orm-framework/components/runtime` |
| `Scalars` | `@prisma/orm-family-mongo/contract` | `@prisma/orm-framework/components/runtime` |
| `Shape` | `@prisma/orm-family-mongo/contract` | `@prisma/orm-framework/components/runtime` |
| `ShapeSpec` | `@prisma/orm-family-mongo/contract` | `@prisma/orm-framework/components/runtime` |
| `bindEnumType` | `@prisma/orm-family-mongo/contract-ts` | `@prisma/orm-framework/contract-authoring` |
| `BoundEnumType` | `@prisma/orm-family-mongo/contract-ts` | `@prisma/orm-framework/contract-authoring` |
| `CodecTypeMap` | `@prisma/orm-family-mongo/contract-ts` | `@prisma/orm-framework/contract-authoring` |
| `ContractConfig` | `@prisma/orm-family-mongo/contract-ts` | `@prisma/orm-framework/config/config-types` |
| `EnumMember` | `@prisma/orm-family-mongo/contract-ts` | `@prisma/orm-framework/contract-authoring` |
| `enumType` | `@prisma/orm-family-mongo/contract-ts` | `@prisma/orm-framework/contract-authoring` |
| `EnumTypeHandle` | `@prisma/orm-family-mongo/contract-ts` | `@prisma/orm-framework/contract-authoring` |
| `isEnumTypeHandle` | `@prisma/orm-family-mongo/contract-ts` | `@prisma/orm-framework/contract-authoring` |
| `member` | `@prisma/orm-family-mongo/contract-ts` | `@prisma/orm-framework/contract-authoring` |
| `ContractConfig` | `@prisma/orm-family-mongo/contract-ts/config-types` | `@prisma/orm-framework/config/config-types` |
| `bindEnumType` | `@prisma/orm-family-mongo/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `BoundEnumType` | `@prisma/orm-family-mongo/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `CodecTypeMap` | `@prisma/orm-family-mongo/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `EnumMember` | `@prisma/orm-family-mongo/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `enumType` | `@prisma/orm-family-mongo/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `EnumTypeHandle` | `@prisma/orm-family-mongo/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `isEnumTypeHandle` | `@prisma/orm-family-mongo/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `member` | `@prisma/orm-family-mongo/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `SimplifyDeep` | `@prisma/orm-family-mongo/orm` | `@prisma/orm-framework/utils/simplify-deep` |
| `RuntimeTargetInstance` | `@prisma/orm-family-mongo/runtime` | `@prisma/orm-framework/components/execution` |
| `RelationNamesOf` | `@prisma/orm-family-sql/contract` | `@prisma/orm-framework/components/runtime` |
| `Scalars` | `@prisma/orm-family-sql/contract` | `@prisma/orm-framework/components/runtime` |
| `Shape` | `@prisma/orm-family-sql/contract` | `@prisma/orm-framework/components/runtime` |
| `ShapeSpec` | `@prisma/orm-family-sql/contract` | `@prisma/orm-framework/components/runtime` |
| `ContractConfig` | `@prisma/orm-family-sql/contract-ts/config-types` | `@prisma/orm-framework/config/config-types` |
| `bindEnumType` | `@prisma/orm-family-sql/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `CodecInput` | `@prisma/orm-family-sql/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `CodecTypeMap` | `@prisma/orm-family-sql/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `EnumMember` | `@prisma/orm-family-sql/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `enumType` | `@prisma/orm-family-sql/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `EnumTypeHandle` | `@prisma/orm-family-sql/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `member` | `@prisma/orm-family-sql/contract-ts/contract-builder` | `@prisma/orm-framework/contract-authoring` |
| `RelationNamesOf` | `@prisma/orm-family-sql/contract/types` | `@prisma/orm-framework/components/runtime` |
| `Scalars` | `@prisma/orm-family-sql/contract/types` | `@prisma/orm-framework/components/runtime` |
| `Shape` | `@prisma/orm-family-sql/contract/types` | `@prisma/orm-framework/components/runtime` |
| `ShapeSpec` | `@prisma/orm-family-sql/contract/types` | `@prisma/orm-framework/components/runtime` |
| `MigrationOperationClass` | `@prisma/orm-family-sql/family/control` | `@prisma/orm-framework/components/control` |
| `MigrationOperationPolicy` | `@prisma/orm-family-sql/family/control` | `@prisma/orm-framework/components/control` |
| `MigrationPlan` | `@prisma/orm-family-sql/family/control` | `@prisma/orm-framework/components/control` |
| `MigrationPlannerConflict` | `@prisma/orm-family-sql/family/control` | `@prisma/orm-framework/components/control` |
| `MigrationPlanOperation` | `@prisma/orm-family-sql/family/control` | `@prisma/orm-framework/components/control` |
| `TargetMigrationsCapability` | `@prisma/orm-family-sql/family/control` | `@prisma/orm-framework/components/control` |
| `CodecCallContext` | `@prisma/orm-family-sql/relational-core` | `@prisma/orm-framework/components/codec` |
| `CodecDescriptor` | `@prisma/orm-family-sql/relational-core` | `@prisma/orm-framework/components/codec` |
| `CodecRef` | `@prisma/orm-family-sql/relational-core` | `@prisma/orm-framework/components/codec` |
| `CodecTrait` | `@prisma/orm-family-sql/relational-core` | `@prisma/orm-framework/components/codec` |
| `CodecCallContext` | `@prisma/orm-family-sql/relational-core/ast` | `@prisma/orm-framework/components/codec` |
| `CodecDescriptor` | `@prisma/orm-family-sql/relational-core/ast` | `@prisma/orm-framework/components/codec` |
| `CodecRef` | `@prisma/orm-family-sql/relational-core/ast` | `@prisma/orm-framework/components/codec` |
| `CodecTrait` | `@prisma/orm-family-sql/relational-core/ast` | `@prisma/orm-framework/components/codec` |
| `Activity` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `ActivityEndedResult` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `ActivityFinalizedResult` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `ActivityInterceptResult` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `ActivityParent` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `ClientActivity` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `ClientActivityEnd` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `ClientActivityKind` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `ClientActivityResult` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `ExecuteInterceptResult` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `Log`, now `RuntimeLog` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `QueryInterceptResult` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `RuntimeMode` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `StartActivity` | `@prisma/orm-family-sql/runtime` | `@prisma/orm-framework/components/runtime` |
| `MongoControlDriverInstance` | `@prisma/orm-target-mongo/adapter/control` | `@prisma/orm-family-mongo/lowering` |
| `BsonInputValue` | `@prisma/orm-target-mongo/target` | `@prisma/orm-family-mongo/value` |
| `BsonScalar` | `@prisma/orm-target-mongo/target` | `@prisma/orm-family-mongo/value` |
| `BsonValue` | `@prisma/orm-target-mongo/target` | `@prisma/orm-family-mongo/value` |
| `BsonInputValue` | `@prisma/orm-target-mongo/target/codec-types` | `@prisma/orm-family-mongo/value` |
| `BsonScalar` | `@prisma/orm-target-mongo/target/codec-types` | `@prisma/orm-family-mongo/value` |
| `BsonValue` | `@prisma/orm-target-mongo/target/codec-types` | `@prisma/orm-family-mongo/value` |
| `SQL_CHAR_CODEC_ID` | `@prisma/orm-target-mysql/target` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_RAW_CODEC_ID` | `@prisma/orm-target-mysql/target` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_VARCHAR_CODEC_ID` | `@prisma/orm-target-mysql/target` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_CHAR_CODEC_ID` | `@prisma/orm-target-mysql/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_RAW_CODEC_ID` | `@prisma/orm-target-mysql/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_VARCHAR_CODEC_ID` | `@prisma/orm-target-mysql/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `suppressIdleConnectionErrors` | `@prisma/orm-target-postgres/driver` | `@prisma/orm-framework/utils/suppress-idle-connection-errors` |
| `suppressIdleConnectionErrors` | `@prisma/orm-target-postgres/driver/runtime` | `@prisma/orm-framework/utils/suppress-idle-connection-errors` |
| `SQL_CHAR_CODEC_ID` | `@prisma/orm-target-postgres/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_RAW_CODEC_ID` | `@prisma/orm-target-postgres/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_VARCHAR_CODEC_ID` | `@prisma/orm-target-postgres/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_CHAR_CODEC_ID` | `@prisma/orm-target-sqlite/target` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_FLOAT_CODEC_ID` | `@prisma/orm-target-sqlite/target` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_INT_CODEC_ID` | `@prisma/orm-target-sqlite/target` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_RAW_CODEC_ID` | `@prisma/orm-target-sqlite/target` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_VARCHAR_CODEC_ID` | `@prisma/orm-target-sqlite/target` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_CHAR_CODEC_ID` | `@prisma/orm-target-sqlite/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_FLOAT_CODEC_ID` | `@prisma/orm-target-sqlite/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_INT_CODEC_ID` | `@prisma/orm-target-sqlite/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_RAW_CODEC_ID` | `@prisma/orm-target-sqlite/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_VARCHAR_CODEC_ID` | `@prisma/orm-target-sqlite/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `ControlStack` | `@prisma/orm-toolchain/cli/control-api` | `@prisma/orm-framework/components/control` |
| `MigrationOperationSubject` | `@prisma/orm-toolchain/cli/control-api` | `@prisma/orm-framework/components/control` |
| `MigrationPlanSubjects` | `@prisma/orm-toolchain/cli/control-api` | `@prisma/orm-framework/components/control` |
| `MigrationSubject` | `@prisma/orm-toolchain/cli/control-api` | `@prisma/orm-framework/components/control` |
| `ResolvedMigrationStatement` | `@prisma/orm-toolchain/cli/control-api` | `@prisma/orm-framework/components/control` |
| `VerifyDatabaseResult` | `@prisma/orm-toolchain/cli/control-api` | `@prisma/orm-framework/components/control` |
| `VerifyDatabaseSchemaResult` | `@prisma/orm-toolchain/cli/control-api` | `@prisma/orm-framework/components/control` |
| `PrismaConfig` | `@prisma/orm-toolchain/config-loader` | `@prisma/orm-framework/config/config-types` |
| `ContractSpaceHeadRef` | `@prisma/orm-toolchain/migration-tools` | `@prisma/orm-framework/components/control` |
| `MigrationPackage` | `@prisma/orm-toolchain/migration-tools` | `@prisma/orm-framework/components/control` |
| `MigrationPackage` | `@prisma/orm-toolchain/migration-tools/package` | `@prisma/orm-framework/components/control` |
| `ContractSpaceHeadRef` | `@prisma/orm-toolchain/migration-tools/spaces` | `@prisma/orm-framework/components/control` |

A package-level path that combines a path's names, such as `@prisma/orm-family-sql/contract`, loses the same names.

### A name that is no longer published

`@prisma/orm-framework/components/authoring` and `@prisma/orm-framework/components` no longer publish `unknownTypeChoiceArgumentMessage`. Only Prisma's PSL parser used it, to word its errors. If your code calls it, tell us what you use it for in an issue at https://github.com/prisma/prisma.

### The facades' forwarded paths

The facades forward some of these paths whole, so each facade's path loses the same names. The application guide lists them.
