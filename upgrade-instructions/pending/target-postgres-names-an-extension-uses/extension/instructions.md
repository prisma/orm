---
changes:
  - id: target-postgres-names-an-extension-uses
    summary: |
      `@prisma/orm-target-postgres` no longer publishes 102 names on 17 of its paths: the ones nothing outside the PostgreSQL target imported. 6 of them stay published on another path with the same declaration; import those from that path. The others are no longer published anywhere. `@prisma/orm-postgres` forwards some of these paths, so its `target/codec-ids` and `target/runtime` lose the same names. No path is removed.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:postgresRawCodecInferer|createPostgresAdapter)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/adapter/adapter['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:createPostgresCodecRegistryWithBuiltins|createPostgresBuiltinCodecLookup|PostgresControlAdapter|quoteIdentifier|escapeLiteral|qualifyName)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/adapter/control['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:QueryResult)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/driver['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:QueryResult)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/driver/runtime['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:buildPostgresCodecDescriptorRegistry|isPostgresCodecDescriptor)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/codec-descriptor['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/codec-ids['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:createPostgresCodecRegistryWithBuiltins|createPostgresBuiltinCodecLookup|postgresCodecDescriptorRegistry|assemblePostgresCodecRegistry|pgNumericBigNumberDescriptor|pgTimestamptzDateDescriptor|pgIntervalStringDescriptor|pgTimestampDateDescriptor|pgNumericBigNumberColumn|pgTimestamptzDateColumn|pgIntervalStringColumn|parsePostgresListText|pgTimestampDateColumn|postgresCodecRegistry|pgUnboundedIntColumn|pgInt8NumberColumn|pgIntervalColumn|pgNumericColumn|pgVarcharColumn|isPgEnumParams|pgFloat4Column|pgFloat8Column|pgTimetzColumn|pgVarbitColumn|pgFloatColumn|pgJsonbColumn|pgMoneyColumn|pgBoolColumn|pgCharColumn|pgInetColumn|pgInt2Column|pgInt4Column|pgInt8Column|pgJsonColumn|pgTextColumn|pgUuidColumn|pgBitColumn|pgIntColumn|pgOidColumn|pgXmlColumn)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/codecs['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:postgresNowGeneratorControlDescriptors|decodePostgresListText|parsePostgresListText|postgresExplicitTypes|postgresScalarTypes)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/control['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:createPostgresBuiltinDataTypeLookup|pgTimestamptzStoredText|postgresDataTypeEntries|pgTimestampStoredText|postgresTextDataTypes|pgTimetzStoredText|pgMoneyStoredText|qualifiedEnumName|moneyTextOfCents|pgDateStoredText|pgTimeStoredText|isPgOid)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/data-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:FullTextIndexDefinition)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/full-text-index-authoring['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:TsqueryParser)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/pack['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:computeContentHash|POLICY_COMMAND_SQL|ContentHashParts|policyRoleList)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/rls-canonicalize['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/runtime['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:readPostgresServerVersionNumber|POSTGRES_MIN_SERVER_VERSION)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/server-version['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:PostgresVersion)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/server-version-range['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:renderFullTextIndexDocument|CONTROL_PLANE_LC_MONETARY|validateEnumValueLength|quoteQualifiedName|quoteIdentifier|escapeLiteral|inlineLiteral|qualifyName)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/sql-utils['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:policyInputFromSerialized|PostgresSchemaNodeKind|PostgresColumnDefault|SerializedRlsPolicy|isPostgresSchema)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-target-postgres/target/types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-postgres/target/codec-ids['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-postgres/target/runtime['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/adapter/adapter['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:postgresRawCodecInferer|createPostgresAdapter)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:postgresRawCodecInferer|createPostgresAdapter)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:postgresRawCodecInferer|createPostgresAdapter)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/adapter/control['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:createPostgresCodecRegistryWithBuiltins|createPostgresBuiltinCodecLookup|PostgresControlAdapter|quoteIdentifier|escapeLiteral|qualifyName)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:createPostgresCodecRegistryWithBuiltins|createPostgresBuiltinCodecLookup|PostgresControlAdapter|quoteIdentifier|escapeLiteral|qualifyName)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:createPostgresCodecRegistryWithBuiltins|createPostgresBuiltinCodecLookup|PostgresControlAdapter|quoteIdentifier|escapeLiteral|qualifyName)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/driver['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:QueryResult)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:QueryResult)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:QueryResult)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/driver/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:QueryResult)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:QueryResult)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:QueryResult)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/codec-descriptor['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:buildPostgresCodecDescriptorRegistry|isPostgresCodecDescriptor)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:buildPostgresCodecDescriptorRegistry|isPostgresCodecDescriptor)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:buildPostgresCodecDescriptorRegistry|isPostgresCodecDescriptor)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/codec-ids['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/codecs['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:createPostgresCodecRegistryWithBuiltins|createPostgresBuiltinCodecLookup|postgresCodecDescriptorRegistry|assemblePostgresCodecRegistry|pgNumericBigNumberDescriptor|pgTimestamptzDateDescriptor|pgIntervalStringDescriptor|pgTimestampDateDescriptor|pgNumericBigNumberColumn|pgTimestamptzDateColumn|pgIntervalStringColumn|parsePostgresListText|pgTimestampDateColumn|postgresCodecRegistry|pgUnboundedIntColumn|pgInt8NumberColumn|pgIntervalColumn|pgNumericColumn|pgVarcharColumn|isPgEnumParams|pgFloat4Column|pgFloat8Column|pgTimetzColumn|pgVarbitColumn|pgFloatColumn|pgJsonbColumn|pgMoneyColumn|pgBoolColumn|pgCharColumn|pgInetColumn|pgInt2Column|pgInt4Column|pgInt8Column|pgJsonColumn|pgTextColumn|pgUuidColumn|pgBitColumn|pgIntColumn|pgOidColumn|pgXmlColumn)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:createPostgresCodecRegistryWithBuiltins|createPostgresBuiltinCodecLookup|postgresCodecDescriptorRegistry|assemblePostgresCodecRegistry|pgNumericBigNumberDescriptor|pgTimestamptzDateDescriptor|pgIntervalStringDescriptor|pgTimestampDateDescriptor|pgNumericBigNumberColumn|pgTimestamptzDateColumn|pgIntervalStringColumn|parsePostgresListText|pgTimestampDateColumn|postgresCodecRegistry|pgUnboundedIntColumn|pgInt8NumberColumn|pgIntervalColumn|pgNumericColumn|pgVarcharColumn|isPgEnumParams|pgFloat4Column|pgFloat8Column|pgTimetzColumn|pgVarbitColumn|pgFloatColumn|pgJsonbColumn|pgMoneyColumn|pgBoolColumn|pgCharColumn|pgInetColumn|pgInt2Column|pgInt4Column|pgInt8Column|pgJsonColumn|pgTextColumn|pgUuidColumn|pgBitColumn|pgIntColumn|pgOidColumn|pgXmlColumn)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:createPostgresCodecRegistryWithBuiltins|createPostgresBuiltinCodecLookup|postgresCodecDescriptorRegistry|assemblePostgresCodecRegistry|pgNumericBigNumberDescriptor|pgTimestamptzDateDescriptor|pgIntervalStringDescriptor|pgTimestampDateDescriptor|pgNumericBigNumberColumn|pgTimestamptzDateColumn|pgIntervalStringColumn|parsePostgresListText|pgTimestampDateColumn|postgresCodecRegistry|pgUnboundedIntColumn|pgInt8NumberColumn|pgIntervalColumn|pgNumericColumn|pgVarcharColumn|isPgEnumParams|pgFloat4Column|pgFloat8Column|pgTimetzColumn|pgVarbitColumn|pgFloatColumn|pgJsonbColumn|pgMoneyColumn|pgBoolColumn|pgCharColumn|pgInetColumn|pgInt2Column|pgInt4Column|pgInt8Column|pgJsonColumn|pgTextColumn|pgUuidColumn|pgBitColumn|pgIntColumn|pgOidColumn|pgXmlColumn)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/control['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:postgresNowGeneratorControlDescriptors|decodePostgresListText|parsePostgresListText|postgresExplicitTypes|postgresScalarTypes)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:postgresNowGeneratorControlDescriptors|decodePostgresListText|parsePostgresListText|postgresExplicitTypes|postgresScalarTypes)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:postgresNowGeneratorControlDescriptors|decodePostgresListText|parsePostgresListText|postgresExplicitTypes|postgresScalarTypes)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/data-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:createPostgresBuiltinDataTypeLookup|pgTimestamptzStoredText|postgresDataTypeEntries|pgTimestampStoredText|postgresTextDataTypes|pgTimetzStoredText|pgMoneyStoredText|qualifiedEnumName|moneyTextOfCents|pgDateStoredText|pgTimeStoredText|isPgOid)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:createPostgresBuiltinDataTypeLookup|pgTimestamptzStoredText|postgresDataTypeEntries|pgTimestampStoredText|postgresTextDataTypes|pgTimetzStoredText|pgMoneyStoredText|qualifiedEnumName|moneyTextOfCents|pgDateStoredText|pgTimeStoredText|isPgOid)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:createPostgresBuiltinDataTypeLookup|pgTimestamptzStoredText|postgresDataTypeEntries|pgTimestampStoredText|postgresTextDataTypes|pgTimetzStoredText|pgMoneyStoredText|qualifiedEnumName|moneyTextOfCents|pgDateStoredText|pgTimeStoredText|isPgOid)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/full-text-index-authoring['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:FullTextIndexDefinition)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:FullTextIndexDefinition)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:FullTextIndexDefinition)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/pack['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:TsqueryParser)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:TsqueryParser)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:TsqueryParser)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/rls-canonicalize['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:computeContentHash|POLICY_COMMAND_SQL|ContentHashParts|policyRoleList)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:computeContentHash|POLICY_COMMAND_SQL|ContentHashParts|policyRoleList)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:computeContentHash|POLICY_COMMAND_SQL|ContentHashParts|policyRoleList)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/server-version['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:readPostgresServerVersionNumber|POSTGRES_MIN_SERVER_VERSION)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:readPostgresServerVersionNumber|POSTGRES_MIN_SERVER_VERSION)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:readPostgresServerVersionNumber|POSTGRES_MIN_SERVER_VERSION)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/server-version-range['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:PostgresVersion)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:PostgresVersion)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:PostgresVersion)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/sql-utils['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:renderFullTextIndexDocument|CONTROL_PLANE_LC_MONETARY|validateEnumValueLength|quoteQualifiedName|quoteIdentifier|escapeLiteral|inlineLiteral|qualifyName)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:renderFullTextIndexDocument|CONTROL_PLANE_LC_MONETARY|validateEnumValueLength|quoteQualifiedName|quoteIdentifier|escapeLiteral|inlineLiteral|qualifyName)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:renderFullTextIndexDocument|CONTROL_PLANE_LC_MONETARY|validateEnumValueLength|quoteQualifiedName|quoteIdentifier|escapeLiteral|inlineLiteral|qualifyName)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-target-postgres/target/types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:policyInputFromSerialized|PostgresSchemaNodeKind|PostgresColumnDefault|SerializedRlsPolicy|isPostgresSchema)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:policyInputFromSerialized|PostgresSchemaNodeKind|PostgresColumnDefault|SerializedRlsPolicy|isPostgresSchema)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:policyInputFromSerialized|PostgresSchemaNodeKind|PostgresColumnDefault|SerializedRlsPolicy|isPostgresSchema)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-postgres/target/codec-ids['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:PG_TEXT_ARRAY_CODEC_ID|PG_VARCHAR_CODEC_ID|SQL_FLOAT_CODEC_ID|PG_FLOAT_CODEC_ID|SQL_TEXT_CODEC_ID|PG_CHAR_CODEC_ID|SQL_INT_CODEC_ID)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-postgres/target/runtime['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:validatePostgresIsolationLevel|PostgresFullTextMethods|decodePostgresListText|postgresNowGenerators)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
---

# `@prisma/orm-target-postgres` publishes only the names extensions use

## `target-postgres-names-an-extension-uses`

Every name `@prisma/orm-target-postgres` publishes is one an extension may depend on, so the PostgreSQL target now publishes only the names that someone outside it uses: an extension, a generated file such as a migration, an application or the documentation. The names nothing outside the target imported are no longer published. Their paths stay. Every data type of `target/data-types`, with the parameter schemas the parameterized ones use, and every column of `adapter/column-types` stays published, as a set, and so does `postgresCodec`, which adapts a generic SQL codec descriptor to PostgreSQL.

### Names that another path still exports

Each of these names stays published on another path, with the same declaration. Change the import's path; the name and its type do not change.

| Name | Before | After |
| --- | --- | --- |
| `SQL_FLOAT_CODEC_ID` | `@prisma/orm-target-postgres/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_INT_CODEC_ID` | `@prisma/orm-target-postgres/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `SQL_TEXT_CODEC_ID` | `@prisma/orm-target-postgres/target/codec-ids` | `@prisma/orm-family-sql/relational-core/ast` |
| `TsqueryParser` | `@prisma/orm-target-postgres/target/pack` | `@prisma/orm-target-postgres/target/full-text` |
| `PostgresFullTextMethods` | `@prisma/orm-target-postgres/target/runtime` | `@prisma/orm-target-postgres/target/full-text` |
| `POSTGRES_MIN_SERVER_VERSION` | `@prisma/orm-target-postgres/target/server-version` | `@prisma/orm-target-postgres/target/server-version-range` |

### Names that are no longer published

These names are not published anywhere. Most are helpers the target's own packages use with one another. If your extension imports one, copy the code you need into the extension, or tell us what you use it for in an issue at https://github.com/prisma/prisma, so that we can publish what extensions need under a name we keep stable.

| Path | Names |
| --- | --- |
| `@prisma/orm-target-postgres/adapter/adapter` | `createPostgresAdapter`, `postgresRawCodecInferer` |
| `@prisma/orm-target-postgres/adapter/control` | `createPostgresBuiltinCodecLookup`, `createPostgresCodecRegistryWithBuiltins`, `escapeLiteral`, `PostgresControlAdapter`, `qualifyName`, `quoteIdentifier` |
| `@prisma/orm-target-postgres/driver` | `QueryResult` |
| `@prisma/orm-target-postgres/driver/runtime` | `QueryResult` |
| `@prisma/orm-target-postgres/target/codec-descriptor` | `buildPostgresCodecDescriptorRegistry`, `isPostgresCodecDescriptor` |
| `@prisma/orm-target-postgres/target/codec-ids` | `PG_CHAR_CODEC_ID`, `PG_FLOAT_CODEC_ID`, `PG_TEXT_ARRAY_CODEC_ID`, `PG_VARCHAR_CODEC_ID` |
| `@prisma/orm-target-postgres/target/codecs` | `assemblePostgresCodecRegistry`, `createPostgresBuiltinCodecLookup`, `createPostgresCodecRegistryWithBuiltins`, `isPgEnumParams`, `parsePostgresListText`, `pgBitColumn`, `pgBoolColumn`, `pgCharColumn`, `pgFloat4Column`, `pgFloat8Column`, `pgFloatColumn`, `pgInetColumn`, `pgInt2Column`, `pgInt4Column`, `pgInt8Column`, `pgInt8NumberColumn`, `pgIntColumn`, `pgIntervalColumn`, `pgIntervalStringColumn`, `pgIntervalStringDescriptor`, `pgJsonbColumn`, `pgJsonColumn`, `pgMoneyColumn`, `pgNumericBigNumberColumn`, `pgNumericBigNumberDescriptor`, `pgNumericColumn`, `pgOidColumn`, `pgTextColumn`, `pgTimestampDateColumn`, `pgTimestampDateDescriptor`, `pgTimestamptzDateColumn`, `pgTimestamptzDateDescriptor`, `pgTimetzColumn`, `pgUnboundedIntColumn`, `pgUuidColumn`, `pgVarbitColumn`, `pgVarcharColumn`, `pgXmlColumn`, `postgresCodecDescriptorRegistry`, `postgresCodecRegistry` |
| `@prisma/orm-target-postgres/target/control` | `decodePostgresListText`, `parsePostgresListText`, `postgresExplicitTypes`, `postgresNowGeneratorControlDescriptors`, `postgresScalarTypes` |
| `@prisma/orm-target-postgres/target/data-types` | `createPostgresBuiltinDataTypeLookup`, `isPgOid`, `moneyTextOfCents`, `pgDateStoredText`, `pgMoneyStoredText`, `pgTimestampStoredText`, `pgTimestamptzStoredText`, `pgTimeStoredText`, `pgTimetzStoredText`, `postgresDataTypeEntries`, `postgresTextDataTypes`, `qualifiedEnumName` |
| `@prisma/orm-target-postgres/target/full-text-index-authoring` | `FullTextIndexDefinition` |
| `@prisma/orm-target-postgres/target/rls-canonicalize` | `computeContentHash`, `ContentHashParts`, `POLICY_COMMAND_SQL`, `policyRoleList` |
| `@prisma/orm-target-postgres/target/runtime` | `decodePostgresListText`, `postgresNowGenerators`, `validatePostgresIsolationLevel` |
| `@prisma/orm-target-postgres/target/server-version` | `readPostgresServerVersionNumber` |
| `@prisma/orm-target-postgres/target/server-version-range` | `PostgresVersion` |
| `@prisma/orm-target-postgres/target/sql-utils` | `CONTROL_PLANE_LC_MONETARY`, `escapeLiteral`, `inlineLiteral`, `qualifyName`, `quoteIdentifier`, `quoteQualifiedName`, `renderFullTextIndexDocument`, `validateEnumValueLength` |
| `@prisma/orm-target-postgres/target/types` | `isPostgresSchema`, `policyInputFromSerialized`, `PostgresColumnDefault`, `PostgresSchemaNodeKind`, `SerializedRlsPolicy` |

Some of these names have a published way to do the same thing:

| Name | What to do instead |
| --- | --- |
| `createPostgresAdapter`, `postgresRawCodecInferer` | Build the runtime stack with the adapter's runtime descriptor, the default export of `@prisma/orm-target-postgres/adapter/runtime`, which builds the adapter from the stack's codecs and data types. |
| `escapeLiteral`, `quoteIdentifier`, `qualifyName`, `inlineLiteral` | Nothing published replaces them: Prisma quotes the names and values in the SQL it plans and runs itself. Code that writes its own SQL with a name or a value it only knows at run time quotes it in that code: a PostgreSQL identifier goes in double quotes with each `"` doubled, and a string literal in single quotes with each `'` doubled. That literal rule assumes `standard_conforming_strings` is on, the default since PostgreSQL 9.1. The removed helpers also refused a value containing a NUL byte, which PostgreSQL text and names cannot hold; do the same. |
| The codec column helpers of `target/codecs` (`pgBoolColumn` and the rest) | Use the column of `@prisma/orm-target-postgres/adapter/column-types` that has the same codec, as the next table says. |
| The stored-text helpers of `target/data-types` (`pgDateStoredText` and the rest) | Name the data type itself, such as `pgDate`, which stays published; how it writes its stored text is its own. |

Each removed column helper of `target/codecs` and the column of `@prisma/orm-target-postgres/adapter/column-types` with the same codec:

| Removed helper | Codec | Column with the same codec |
| --- | --- | --- |
| `pgBitColumn` | `pg/bit@1` | `bitColumn` |
| `pgBoolColumn` | `pg/bool@1` | `boolColumn` |
| `pgCharColumn` | `pg/char@1` | None |
| `pgFloat4Column` | `pg/float4@1` | `float4Column` |
| `pgFloat8Column` | `pg/float8@1` | `float8Column` |
| `pgFloatColumn` | `pg/float@1` | None |
| `pgInetColumn` | `pg/inet@1` | None |
| `pgInt2Column` | `pg/int2@1` | `int2Column` |
| `pgInt4Column` | `pg/int4@1` | `int4Column` |
| `pgInt8Column` | `pg/int8@1` | `int8BigIntColumn` |
| `pgInt8NumberColumn` | `pg/int8number@1` | None |
| `pgIntColumn` | `pg/int@1` | None |
| `pgIntervalColumn` | `pg/interval@1` | `intervalPartsColumn` |
| `pgIntervalStringColumn` | `pg/interval-string@1` | `intervalStringColumn` |
| `pgJsonbColumn` | `pg/jsonb@1` | `jsonbColumn` |
| `pgJsonColumn` | `pg/json@1` | `plainJsonColumn` |
| `pgMoneyColumn` | `pg/money@1` | None |
| `pgNumericBigNumberColumn` | `pg/numeric-bignumber@1` | `numericBigNumberColumn` |
| `pgNumericColumn` | `pg/numeric@1` | `numericStringColumn` |
| `pgOidColumn` | `pg/oid@1` | None |
| `pgTextColumn` | `pg/text@1` | `textColumn` |
| `pgTimestampDateColumn` | `pg/timestamp-date@1` | `timestampJsDateColumn` |
| `pgTimestamptzDateColumn` | `pg/timestamptz-date@1` | `timestamptzJsDateColumn` |
| `pgTimetzColumn` | `pg/timetz@1` | `timetzColumn` |
| `pgUnboundedIntColumn` | `pg/unboundedint@1` | None |
| `pgUuidColumn` | `pg/uuid@1` | None |
| `pgVarbitColumn` | `pg/varbit@1` | `varbitColumn` |
| `pgVarcharColumn` | `pg/varchar@1` | None |
| `pgXmlColumn` | `pg/xml@1` | None |

Where the table says None, no published column has that codec. Declare the column with a column type descriptor that names the codec, such as `field.column({ codecId: 'pg/uuid@1' } as const)`, adding `typeParams` for a parameterized type, such as `{ codecId: 'pg/char@1', typeParams: { length: 10 } }`.

### The PostgreSQL facade's forwarded paths

`@prisma/orm-postgres` forwards these target paths whole, so the facade path loses the same names:

| Path | Names |
| --- | --- |
| `@prisma/orm-postgres/target/codec-ids` | `PG_CHAR_CODEC_ID`, `PG_FLOAT_CODEC_ID`, `PG_TEXT_ARRAY_CODEC_ID`, `PG_VARCHAR_CODEC_ID`, `SQL_FLOAT_CODEC_ID`, `SQL_INT_CODEC_ID`, `SQL_TEXT_CODEC_ID` |
| `@prisma/orm-postgres/target/runtime` | `PostgresFullTextMethods`, `decodePostgresListText`, `postgresNowGenerators`, `validatePostgresIsolationLevel` |
