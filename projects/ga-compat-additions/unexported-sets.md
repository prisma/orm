# Sets of values on types that are not exported

The check `pnpm api:sets` reads only exported types. These sets are on types that are not exported but reach users through exported ones, as listed by a trial run of the check that also read such types (their names in `api.txt` are stable). Each must be declared open, closed, an input or a type parameter before 8.0, as slice 1c of [plan.md](plan.md) says.

- `@prisma/orm-extension-pgvector: VectorConversionCode`
- `@prisma/orm-family-mongo: CollectionSetting`
- `@prisma/orm-family-mongo: LeadingMatch`
- `@prisma/orm-family-mongo: MongoIncludeExpr.cardinality`
- `@prisma/orm-family-mongo: MongoStatisticsCommand`
- `@prisma/orm-family-mongo: UnsupportedNameSubject`
- `@prisma/orm-family-sql: AnyRelationState`
- `@prisma/orm-family-sql: AsciiCharacter`
- `@prisma/orm-family-sql: DecodeContext.aliasSource`
- `@prisma/orm-family-sql: IncludeCombineBranch`
- `@prisma/orm-family-sql: IncludeRefinementTerminals`
- `@prisma/orm-family-sql: NamingStrategy`
- `@prisma/orm-family-sql: NestedCreateConflictAction`
- `@prisma/orm-family-sql: OrderByDirection`
- `@prisma/orm-family-sql: RelationCardinalityTag`
- `@prisma/orm-family-sql: RelationModelRefSource`
- `@prisma/orm-family-sql: RelationModelSource`
- `@prisma/orm-family-sql: RelationMutation`
- `@prisma/orm-family-sql: RelationState`
- `@prisma/orm-family-sql: RelationWrites`
- `@prisma/orm-family-sql: SharedStorage.kind`
- `@prisma/orm-family-sql: TargetFieldRefSource`
- `@prisma/orm-framework: ArgTypeContext`
- `@prisma/orm-framework: ArgTypeVariant`
- `@prisma/orm-framework: CallArgumentDescriptor`
- `@prisma/orm-framework: FieldOwner`
- `@prisma/orm-framework: FractionForm`
- `@prisma/orm-framework: HelperArgumentDescriptor`
- `@prisma/orm-framework: TemporalFromTextResult`
- `@prisma/orm-framework: TemporalToTextResult`
- `@prisma/orm-target-mysql: ArgTypeVariant`
- `@prisma/orm-target-mysql: AttributeLevel`
- `@prisma/orm-target-mysql: ControlTargetKeysMysqlBuilds`
- `@prisma/orm-target-mysql: EntityDeclaration`
- `@prisma/orm-target-mysql: EntitySelector`
- `@prisma/orm-target-mysql: GreenElement`
- `@prisma/orm-target-mysql: IdentifierArgType`
- `@prisma/orm-target-mysql: MysqlObjectType`
- `@prisma/orm-target-mysql: MysqlTargetErrorCode`
- `@prisma/orm-target-postgres: AlterColumnTypeClass`
- `@prisma/orm-target-postgres: OperationClass`
- `@prisma/orm-target-postgres: PostgresExtensionLocation`
- `@prisma/orm-target-postgres: RenamableConstraintKind`
- `@prisma/orm-target-sqlite: ArgTypeVariant`
- `@prisma/orm-target-sqlite: AttributeLevel`
- `@prisma/orm-target-sqlite: EntityDeclaration`
- `@prisma/orm-target-sqlite: EntitySelector`
- `@prisma/orm-target-sqlite: GreenElement`
- `@prisma/orm-target-sqlite: IdentifierArgType`
- `@prisma/orm-target-sqlite: OperationClass`
- `@prisma/orm-toolchain: ConsentVerb`
- `@prisma/orm-toolchain: DatabasePosition`
- `@prisma/orm-toolchain: MigrateTarget`
- `@prisma/orm-toolchain: MigrationEdgeAnnotation.pathHighlight`
- `@prisma/orm-toolchain: MigrationEdgeAnnotation.status`
- `@prisma/orm-toolchain: MigrationsToTarget`
- `@prisma/orm-toolchain: NamespaceAnswer`
- `@prisma/orm-toolchain: PerSpaceExecutionEntry.kind`

Sets told apart by a property other than `kind`, which the check does not read either:

- `@prisma/orm-framework: ContractSourceProvider` (by `format`)
