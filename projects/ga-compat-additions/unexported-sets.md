# Sets of values on types that are not exported

`pnpm api:sets` now reads types that are not exported as well as exported ones, because an exported type that refers to one hands its values to users. It also reads a union of literals on a property of the members of one `kind` of a union, named `Type.kind.property`, and refuses a set without a catch-all member on a type with a numbered name such as `Foo_2`. These are the sets it found, each with the status it now has: an open set carries its catch-all member, and every other status is an entry in `packages/9-public/value-sets.json`.

- `@prisma/orm-extension-pgvector: VectorConversionCode`: input
- `@prisma/orm-family-mongo: CollectionSetting`: open
- `@prisma/orm-family-mongo: LeadingMatch`: type-parameter
- `@prisma/orm-family-mongo: MongoIncludeExpr.cardinality`: closed
- `@prisma/orm-family-mongo: MongoStatisticsCommand`: type-parameter
- `@prisma/orm-family-mongo: UnsupportedNameSubject`: open
- `@prisma/orm-family-sql: AnyRelationState`: removed; it was an alias of `RelationState`
- `@prisma/orm-family-sql: AsciiCharacter`: closed
- `@prisma/orm-family-sql: DecodeContext.aliasSource`: open
- `@prisma/orm-family-sql: IncludeCombineBranch`: open
- `@prisma/orm-family-sql: IncludeRefinementTerminals`: type-parameter
- `@prisma/orm-family-sql: NamingStrategy`: input
- `@prisma/orm-family-sql: NestedCreateConflictAction`: input
- `@prisma/orm-family-sql: OrderByDirection`: input
- `@prisma/orm-family-sql: RelationCardinalityTag`: closed
- `@prisma/orm-family-sql: RelationModelRefSource`: open
- `@prisma/orm-family-sql: RelationModelSource`: open
- `@prisma/orm-family-sql: RelationMutation`: input
- `@prisma/orm-family-sql: RelationState`: open, since `RelationBuilder.build()` hands it back
- `@prisma/orm-family-sql: RelationWrites`: type-parameter
- `@prisma/orm-family-sql: SharedStorage.kind`: closed
- `@prisma/orm-family-sql: TargetFieldRefSource`: open, since users receive it on the `TargetFieldRef` from `constraints.ref()`
- `@prisma/orm-framework: ArgTypeContext`: type-parameter
- `@prisma/orm-framework: ArgTypeVariant`: open
- `@prisma/orm-framework: CallArgumentDescriptor`: input
- `@prisma/orm-framework: FieldOwner`: open
- `@prisma/orm-framework: FractionForm`: input
- `@prisma/orm-framework: HelperArgumentDescriptor`: input
- `@prisma/orm-framework: TemporalFromTextResult`: closed
- `@prisma/orm-framework: TemporalToTextResult`: open
- `@prisma/orm-target-mysql: ArgTypeVariant`: open
- `@prisma/orm-target-mysql: AttributeLevel`: input
- `@prisma/orm-target-mysql: ControlTargetKeysMysqlBuilds`: type-parameter
- `@prisma/orm-target-mysql: EntityDeclaration`: type-parameter
- `@prisma/orm-target-mysql: EntitySelector`: input
- `@prisma/orm-target-mysql: GreenElement`: closed
- `@prisma/orm-target-mysql: IdentifierArgType`: input
- `@prisma/orm-target-mysql: MysqlObjectType`: open
- `@prisma/orm-target-mysql: MysqlTargetErrorCode`: input
- `@prisma/orm-target-postgres: AlterColumnTypeClass`: input
- `@prisma/orm-target-postgres: OperationClass`: open
- `@prisma/orm-target-postgres: PostgresExtensionLocation`: open
- `@prisma/orm-target-postgres: RenamableConstraintKind`: input
- `@prisma/orm-target-sqlite: ArgTypeVariant`: open
- `@prisma/orm-target-sqlite: AttributeLevel`: input
- `@prisma/orm-target-sqlite: EntityDeclaration`: type-parameter
- `@prisma/orm-target-sqlite: EntitySelector`: input
- `@prisma/orm-target-sqlite: GreenElement`: closed
- `@prisma/orm-target-sqlite: IdentifierArgType`: input
- `@prisma/orm-target-sqlite: OperationClass`: open
- `@prisma/orm-toolchain: ConsentVerb`: closed, and used only by our own code, so it is no longer in any listing. What users receive is open: `AnsweredWithoutAsking.verb`, `ConsentStatementJson.kind` and `PlanQuestionVerb` take any string beside the named verbs, and `AppliedStatementReport` has a member whose `verb` is `'%future added value'`
- `@prisma/orm-toolchain: DatabasePosition`: closed
- `@prisma/orm-toolchain: MigrateTarget`: input
- `@prisma/orm-toolchain: MigrationEdgeAnnotation.pathHighlight`: closed
- `@prisma/orm-toolchain: MigrationEdgeAnnotation.status`: closed
- `@prisma/orm-toolchain: MigrationsToTarget`: open
- `@prisma/orm-toolchain: NamespaceAnswer`: open
- `@prisma/orm-toolchain: PerSpaceExecutionEntry.kind`: open
- `@prisma/orm-target-postgres: AnyAlterTableAction`: closed (found by the extended check; not on the trial list)

The extended check also reads a set on a property of one member of a union. These were found that way; where several members share a `kind`, the entry covers the values of all of them:

- `@prisma/orm-family-mongo: BuildRefusal.relationNullability.contradiction`: closed
- `@prisma/orm-family-mongo: MongoLoweredDraft.findOneAndUpdate.returnDocument`: closed
- `@prisma/orm-family-mongo: MongoLoweredDraft.rawFindOneAndUpdate.returnDocument`: closed
- `@prisma/orm-framework: DataTypeWrittenForm.plain.syntax`: input
- `@prisma/orm-framework: ParsedWrittenScalar.scalar.reason`: open
- `@prisma/orm-framework: ReadRefusal.unwritable.syntax`: open
- `@prisma/orm-toolchain: ControlProgressEvent.spanEnd.outcome`: open
- `@prisma/orm-toolchain: InstalledSpacePosition.unreachable.reason`: open

The four foreign key properties on the numbered types `ForeignKeyConstraint_2` and `ForeignKeyOptions_2` of `@prisma/orm-family-sql` are now typed with the declared closed `ReferentialAction`, so they are no longer sets of their own. The check now fails on any set on a type with a numbered name.

Sets told apart by a property other than `kind`, which the check does not read either:

- `@prisma/orm-framework: ContractSourceProvider` (by `format`)
