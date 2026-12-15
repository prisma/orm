#!/usr/bin/env node
/**
 * Changes each import of a path or name the platform packages (`@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-postgres`, `@prisma/orm-toolchain`) no longer publish to a published path that exports the same declaration, and renames the exported names that contained "internal". Most names of a removed path are no longer published anywhere; the script leaves each import of them and lists it. Run it after the `facade-paths-an-application-uses` script, which sends some imports to these paths.
 *
 * Usage: node platform-paths-an-extension-uses.ts [project-root]
 *
 * The script reads each file with the TypeScript compiler of the project, so the project needs its `typescript` package installed. The project root defaults to the working directory. The script walks it, skipping `node_modules`, `dist`, `build`, directories whose name starts with a dot and, in a git repository, the files and folders git ignores, unless git ignores the project root itself, and rewrites each `.ts`, `.mts`, `.cts`, `.tsx`, `.js`, `.mjs`, `.cjs` and `.jsx` file in place. It prints each file it changed, then, under `Not changed:`, each import it could not rewrite and each place it wants checked. It works out every file's new text before it writes any, so a run that stops before writing changes no file. If a write fails, it stops, names the file it failed on, which may be partly written, and names the files it did not write. A second run changes nothing.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type * as TS from 'typescript';

type TypeScript = typeof TS;

/**
 * Where the names of a path published at release 8.0.0-rc.25 went. A removed path sends every name
 * to `to` unless `names` says otherwise; a kept path keeps every name but those in `names`. A name
 * goes only to a path that exports the same declaration, and `null` means it is published nowhere.
 */
interface Destination {
  readonly removed: boolean;
  readonly to: string | null;
  readonly names?: Readonly<Record<string, string | null>>;
}

/** The published paths that exported a name this change renames, at release 8.0.0-rc.25 or now. */
const RENAMED_EXPORTERS: ReadonlySet<string> = new Set([
  '@prisma/orm-extension-supabase/runtime',
  '@prisma/orm-family-mongo/runtime',
  '@prisma/orm-family-sql/relational-core',
  '@prisma/orm-family-sql/relational-core/middleware',
  '@prisma/orm-family-sql/runtime',
  '@prisma/orm-framework/utils',
  '@prisma/orm-framework/utils/internal-error',
  '@prisma/orm-framework/utils/invariant-error',
  '@prisma/orm-mariadb/family-runtime',
  '@prisma/orm-mongo/family-runtime',
  '@prisma/orm-mysql/family-runtime',
  '@prisma/orm-postgres/family-runtime',
  '@prisma/orm-sqlite/family-runtime',
]);

export const PATHS: Readonly<Record<string, Destination>> = {
  '@prisma/orm-framework/contract/resolve-domain-model': {
    removed: true,
    to: '@prisma/orm-framework/contract/types',
  },
  '@prisma/orm-framework/psl-parser/tokenizer': { removed: true, to: null },
  '@prisma/orm-framework/target-package-config': {
    removed: true,
    to: '@prisma/orm-framework/target-package-config/type-declarations',
  },
  '@prisma/orm-framework/type-implementations': {
    removed: true,
    to: null,
    names: {
      booleanFromInteger: '@prisma/orm-framework/type-implementations/boolean',
      DATE_STRING_NOW_GENERATOR_ID: '@prisma/orm-framework/type-implementations/now',
      dateOfThisRealm: '@prisma/orm-framework/type-implementations/date',
      dateStringNow: '@prisma/orm-framework/type-implementations/now',
      dateTimeStringNow: '@prisma/orm-framework/type-implementations/now',
      decimalTextWithoutExponent: '@prisma/orm-framework/type-implementations/decimal',
      decimalTextWithoutLeadingZeros: '@prisma/orm-framework/type-implementations/decimal',
      describeValue: '@prisma/orm-framework/type-implementations/temporal-text',
      findNonJsonValue: '@prisma/orm-framework/type-implementations/json',
      FindNonJsonValueOptions: '@prisma/orm-framework/type-implementations/json',
      findTemporal: '@prisma/orm-framework/type-implementations/temporal',
      fractionDigitsOf: '@prisma/orm-framework/type-implementations/now',
      GeneratorParams: '@prisma/orm-framework/type-implementations/now',
      hasDigitsBelow: '@prisma/orm-framework/type-implementations/date',
      hasDigitsBelowAMillisecond: '@prisma/orm-framework/type-implementations/date',
      INSTANT_NOW_GENERATOR_ID: '@prisma/orm-framework/type-implementations/now',
      INSTANT_STRING_NOW_GENERATOR_ID: '@prisma/orm-framework/type-implementations/now',
      instantNow: '@prisma/orm-framework/type-implementations/now',
      instantStringNow: '@prisma/orm-framework/type-implementations/now',
      integerFromBoolean: '@prisma/orm-framework/type-implementations/boolean',
      isDate: '@prisma/orm-framework/type-implementations/date',
      isDecimalText: '@prisma/orm-framework/type-implementations/decimal',
      ISO_DURATION: '@prisma/orm-framework/type-implementations/duration',
      ISO_DURATION_AS_WRITTEN: '@prisma/orm-framework/type-implementations/duration',
      isValidDate: '@prisma/orm-framework/type-implementations/date',
      NonJsonValue: '@prisma/orm-framework/type-implementations/json',
      PLAIN_DATE_NOW_GENERATOR_ID: '@prisma/orm-framework/type-implementations/now',
      PLAIN_DATE_TIME_NOW_GENERATOR_ID: '@prisma/orm-framework/type-implementations/now',
      PLAIN_TIME_NOW_GENERATOR_ID: '@prisma/orm-framework/type-implementations/now',
      plainDateNow: '@prisma/orm-framework/type-implementations/now',
      plainDateTimeNow: '@prisma/orm-framework/type-implementations/now',
      plainTimeNow: '@prisma/orm-framework/type-implementations/now',
      printedDecimalText: '@prisma/orm-framework/type-implementations/decimal',
      setFallbackTemporal: '@prisma/orm-framework/type-implementations/temporal',
      temporalFromText: '@prisma/orm-framework/type-implementations/temporal-text',
      TemporalImplementation: '@prisma/orm-framework/type-implementations/temporal',
      TemporalTag: '@prisma/orm-framework/type-implementations/temporal-text',
      temporalToText: '@prisma/orm-framework/type-implementations/temporal-text',
      TemporalValue: '@prisma/orm-framework/type-implementations/temporal-text',
      TIME_STRING_NOW_GENERATOR_ID: '@prisma/orm-framework/type-implementations/now',
      timeStringNow: '@prisma/orm-framework/type-implementations/now',
      utcIsoTextOf: '@prisma/orm-framework/type-implementations/date',
      withoutUtcDesignator: '@prisma/orm-framework/type-implementations/temporal-text',
      withoutZerosBelowAMillisecond: '@prisma/orm-framework/type-implementations/date',
      withThreeFractionDigits: '@prisma/orm-framework/type-implementations/date',
    },
  },
  '@prisma/orm-framework/utils': {
    removed: true,
    to: null,
    names: {
      abortable: '@prisma/orm-framework/utils/abortable',
      and: '@prisma/orm-framework/utils/result',
      assertDefined: '@prisma/orm-framework/utils/assertions',
      assertNever: '@prisma/orm-framework/utils/invariant-error',
      blindCast: '@prisma/orm-framework/utils/casts',
      canonicalStringify: '@prisma/orm-framework/utils/canonical-stringify',
      castAs: '@prisma/orm-framework/utils/casts',
      clipToUtf8Bytes: '@prisma/orm-framework/utils/text',
      counted: '@prisma/orm-framework/utils/text',
      Diagnostic: '@prisma/orm-framework/utils/structured-error',
      DOCS_BASE: '@prisma/orm-framework/utils/structured-error',
      DOCS_ERRORS_VERSION: '@prisma/orm-framework/utils/structured-error',
      docsUrlFor: '@prisma/orm-framework/utils/structured-error',
      hashContent: '@prisma/orm-framework/utils/hash-content',
      ifDefined: '@prisma/orm-framework/utils/defined',
      InternalError: '@prisma/orm-framework/utils/invariant-error',
      invariant: '@prisma/orm-framework/utils/assertions',
      isArrayEqual: '@prisma/orm-framework/utils/array-equal',
      isInternalError: '@prisma/orm-framework/utils/invariant-error',
      isRecord: '@prisma/orm-framework/utils/guards',
      isStructuredError: '@prisma/orm-framework/utils/structured-error',
      isStructuredErrorCode: '@prisma/orm-framework/utils/structured-error',
      isThenable: '@prisma/orm-framework/utils/promise',
      JsonArray: '@prisma/orm-framework/utils/json',
      JsonObject: '@prisma/orm-framework/utils/json',
      JsonPrimitive: '@prisma/orm-framework/contract/types',
      JsonValue: '@prisma/orm-framework/utils/json',
      NextAction: '@prisma/orm-framework/utils/structured-error',
      notOk: '@prisma/orm-framework/utils/result',
      NotOk: '@prisma/orm-framework/utils/result',
      ok: '@prisma/orm-framework/utils/result',
      Ok: '@prisma/orm-framework/utils/result',
      okVoid: '@prisma/orm-framework/utils/result',
      or: '@prisma/orm-framework/utils/result',
      redactDatabaseUrl: '@prisma/orm-framework/utils/redact-db-url',
      RedactedDatabaseUrl: '@prisma/orm-framework/utils/redact-db-url',
      Result: '@prisma/orm-framework/utils/result',
      Simplify: '@prisma/orm-framework/utils/types',
      SimplifyDeep: '@prisma/orm-framework/utils/simplify-deep',
      structuredError: '@prisma/orm-framework/utils/structured-error',
      StructuredError: '@prisma/orm-framework/utils/structured-error',
      StructuredErrorOptions: '@prisma/orm-framework/utils/structured-error',
      suppressIdleConnectionErrors: '@prisma/orm-framework/utils/suppress-idle-connection-errors',
      UnionToIntersection: '@prisma/orm-framework/utils/types',
      utf8ByteLength: '@prisma/orm-framework/utils/text',
      withoutTrailing: '@prisma/orm-framework/utils/text',
    },
  },
  '@prisma/orm-framework/utils/internal-error': {
    removed: true,
    to: '@prisma/orm-framework/utils/invariant-error',
  },
  '@prisma/orm-family-sql/builder': {
    removed: true,
    to: null,
    names: {
      AggregateFunctions: '@prisma/orm-family-sql/builder/types',
      Db: '@prisma/orm-family-sql/builder/runtime',
      DeleteQuery: '@prisma/orm-family-sql/builder/types',
      Expression: '@prisma/orm-family-sql/relational-core/expression',
      Functions: '@prisma/orm-family-sql/builder/types',
      GatedMethod: '@prisma/orm-family-sql/builder/types',
      GroupedQuery: '@prisma/orm-family-sql/builder/types',
      InsertQuery: '@prisma/orm-family-sql/builder/types',
      QueryContext: '@prisma/orm-family-sql/builder/types',
      ResolveRow: '@prisma/orm-family-sql/builder/types',
      Scope: '@prisma/orm-family-sql/builder/types',
      ScopeField: '@prisma/orm-family-sql/relational-core/expression',
      SelectQuery: '@prisma/orm-family-sql/builder/types',
      Subquery: '@prisma/orm-family-sql/builder/types',
      TableProxy: '@prisma/orm-family-sql/builder/types',
      UpdateQuery: '@prisma/orm-family-sql/builder/types',
      WhereFilter: '@prisma/orm-family-sql/builder/types',
    },
  },
  '@prisma/orm-family-sql/contract': {
    removed: false,
    to: null,
    names: {
      AuthoredCheckInput: null,
      CheckConstraintSchema: null,
      checkSqlDefaultText: '@prisma/orm-family-sql/family/control',
      CodecTraitsLookup: null,
      col: null,
      ColumnDefaultFunctionSchema: null,
      ColumnDefaultLiteralSchema: null,
      ColumnDefaultSchema: null,
      ContractEnumSchema: null,
      createNamespaceEntrySchema: null,
      createSqlContractSchema: null,
      createSqlStorageSchema: null,
      fk: null,
      ForeignKeyReferenceSchema: null,
      ForeignKeySchema: null,
      ForeignKeySourceSchema: null,
      index: null,
      IndexSchema: null,
      lowerAuthoredCheck: null,
      model: null,
      pk: null,
      ReferentialActionSchema: null,
      reservedSqlDefaultText: null,
      resolveSqlToOneRelationStorage: null,
      SqlToOneRelationStorage: null,
      StorageTableSchema: null,
      StorageValueSetSchema: null,
      table: null,
      unique: null,
      validateExecutionDefaultsTargetMappedColumns: null,
      validateIndexTypes: null,
      validateModel: null,
      validateModelStorageReferences: null,
      validateRelationJoinFields: null,
      validateSqlContractFully: null,
      ValidateSqlContractFullyOptions: null,
      validateSqlStorageConsistency: null,
      validateStorage: null,
      validateStorageSemantics: null,
      valueObjectStorageTypeMissingMessage: null,
    },
  },
  '@prisma/orm-family-sql/contract/authored-check-naming': { removed: true, to: null },
  '@prisma/orm-family-sql/contract/factories': { removed: true, to: null },
  '@prisma/orm-family-sql/contract/index-type-validation': { removed: true, to: null },
  '@prisma/orm-family-sql/contract/validators': {
    removed: true,
    to: null,
    names: {
      CheckConstraintSchema: null,
      checkSqlDefaultText: '@prisma/orm-family-sql/family/control',
      ColumnDefaultFunctionSchema: null,
      ColumnDefaultLiteralSchema: null,
      ColumnDefaultSchema: null,
      ContractEnumSchema: null,
      createNamespaceEntrySchema: null,
      createSqlContractSchema: null,
      createSqlStorageSchema: null,
      ForeignKeyReferenceSchema: null,
      ForeignKeySchema: null,
      ForeignKeySourceSchema: null,
      IndexSchema: null,
      ReferentialActionSchema: null,
      reservedSqlDefaultText: null,
      resolveSqlToOneRelationStorage: null,
      SqlToOneRelationStorage: null,
      StorageTableSchema: null,
      StorageValueSetSchema: null,
      validateExecutionDefaultsTargetMappedColumns: null,
      validateModel: null,
      validateModelStorageReferences: null,
      validateRelationJoinFields: null,
      validateSqlContractFully: null,
      ValidateSqlContractFullyOptions: null,
      validateSqlStorageConsistency: null,
      validateStorage: null,
      validateStorageSemantics: null,
      valueObjectStorageTypeMissingMessage: null,
    },
  },
  '@prisma/orm-family-sql/contract-emitter': { removed: true, to: null },
  '@prisma/orm-family-sql/contract-psl': {
    removed: true,
    to: null,
    names: {
      ControlMutationDefaults: '@prisma/orm-framework/components/control',
      DefaultFunctionLoweringContext: '@prisma/orm-framework/components/control',
      interpretPslDocumentToSqlContract: null,
      InterpretPslDocumentToSqlContractInput: null,
      MutationDefaultGeneratorDescriptor: '@prisma/orm-framework/components/control',
    },
  },
  '@prisma/orm-family-sql/contract-psl/attribute-specs': { removed: true, to: null },
  '@prisma/orm-family-sql/contract-psl/default-table-name': { removed: true, to: null },
  '@prisma/orm-family-sql/contract-psl/diagnostics': { removed: true, to: null },
  '@prisma/orm-family-sql/contract-ts': {
    removed: true,
    to: null,
    names: {
      applySqlSpecifierControlPolicy: '@prisma/orm-family-sql/contract-ts/contract-builder',
      AttachedEntities: '@prisma/orm-family-sql/contract-ts/contract-builder',
      AuthoredColumnDefault: '@prisma/orm-family-sql/contract-ts/contract-builder',
      AuthoredColumnDefaultLiteralValue: '@prisma/orm-family-sql/contract-ts/contract-builder',
      autoincrement: '@prisma/orm-family-sql/contract-ts/contract-builder',
      bindEnumType: '@prisma/orm-family-sql/contract-ts/contract-builder',
      BoundEnumType: '@prisma/orm-family-sql/contract-ts/contract-builder',
      buildBoundContract: '@prisma/orm-family-sql/contract-ts/contract-builder',
      buildContractDefinition: '@prisma/orm-family-sql/contract-ts/contract-builder',
      buildSqlContractFromDefinition: '@prisma/orm-family-sql/contract-ts/contract-builder',
      CapabilityContributor: '@prisma/orm-family-sql/contract-ts/contract-builder',
      check: '@prisma/orm-family-sql/contract-ts/contract-builder',
      CheckNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      CodecInput: '@prisma/orm-family-sql/contract-ts/contract-builder',
      CodecTypeMap: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ColumnNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ColumnRef: '@prisma/orm-family-sql/contract-ts/contract-builder',
      columnsPhrase: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ComposedAuthoringHelpers: '@prisma/orm-family-sql/contract-ts/contract-builder',
      composedExtensionPackRefs: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ConfigTarget: '@prisma/orm-family-sql/contract-ts/config-types',
      ContractConfig: '@prisma/orm-family-sql/contract-ts/config-types',
      ContractDefinition: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ContractInput: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ContractModelBuilder: '@prisma/orm-family-sql/contract-ts/contract-builder',
      createComposedAuthoringHelpers: '@prisma/orm-family-sql/contract-ts/contract-builder',
      DeferredIndexColumn: '@prisma/orm-family-sql/contract-ts/contract-builder',
      DeferredIndexExpression: '@prisma/orm-family-sql/contract-ts/contract-builder',
      DeferredIndexOptions: '@prisma/orm-family-sql/contract-ts/contract-builder',
      defineContract: '@prisma/orm-family-sql/contract-ts/contract-builder',
      emptyContract: '@prisma/orm-family-sql/contract-ts/config-types',
      EnumMember: '@prisma/orm-family-sql/contract-ts/contract-builder',
      enumType: '@prisma/orm-family-sql/contract-ts/contract-builder',
      EnumTypeHandle: '@prisma/orm-family-sql/contract-ts/contract-builder',
      extensionModel: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ExtractCodecTypesFromPack: '@prisma/orm-family-sql/contract-ts/contract-builder',
      field: '@prisma/orm-family-sql/contract-ts/contract-builder',
      FieldNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ForeignKeyModelReference: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ForeignKeyNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ForeignKeyTableReference: '@prisma/orm-family-sql/contract-ts/contract-builder',
      IndexConstraint: '@prisma/orm-family-sql/contract-ts/contract-builder',
      IndexExpressionInput: '@prisma/orm-family-sql/contract-ts/contract-builder',
      IndexNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      IndexOptionsFunction: '@prisma/orm-family-sql/contract-ts/contract-builder',
      IndexOptionsInput: '@prisma/orm-family-sql/contract-ts/contract-builder',
      isValueObjectMember: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ManyOptions: '@prisma/orm-family-sql/contract-ts/contract-builder',
      member: '@prisma/orm-family-sql/contract-ts/contract-builder',
      MergeEnums: '@prisma/orm-family-sql/contract-ts/contract-builder',
      mergeSharedTable: '@prisma/orm-family-sql/contract-ts/contract-builder',
      model: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ModelLike: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ModelNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      now: '@prisma/orm-family-sql/contract-ts/contract-builder',
      PrimaryKeyNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      refuseOtherTargetOnLoad: '@prisma/orm-family-sql/contract-ts/config-types',
      rel: '@prisma/orm-family-sql/contract-ts/contract-builder',
      RelationNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ScalarFieldBuilder: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ScalarMemberNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      SharedForeignKeyView: '@prisma/orm-family-sql/contract-ts/contract-builder',
      SharedTableMerge: '@prisma/orm-family-sql/contract-ts/contract-builder',
      SharedTableRefusal: '@prisma/orm-family-sql/contract-ts/contract-builder',
      sql: '@prisma/orm-family-sql/contract-ts/contract-builder',
      SqlExpression: '@prisma/orm-family-sql/contract-ts/contract-builder',
      SqlNamespaceFactory: '@prisma/orm-family-sql/contract-ts/contract-builder',
      storedAsListColumn: '@prisma/orm-family-sql/contract-ts/contract-builder',
      TableNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      TableProperties: '@prisma/orm-family-sql/contract-ts/contract-builder',
      TableSharer: '@prisma/orm-family-sql/contract-ts/contract-builder',
      TargetFieldRef: '@prisma/orm-family-sql/contract-ts/contract-builder',
      typescriptContract: '@prisma/orm-family-sql/contract-ts/config-types',
      typescriptContractFromPath: '@prisma/orm-family-sql/contract-ts/config-types',
      TypeScriptContractFromPathOptions: '@prisma/orm-family-sql/contract-ts/config-types',
      TypeScriptContractSpecifierOptions: '@prisma/orm-family-sql/contract-ts/config-types',
      unbound: '@prisma/orm-family-sql/contract-ts/contract-builder',
      UniqueConstraintNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ValueObjectFieldNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ValueObjectMemberNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      ValueObjectNode: '@prisma/orm-family-sql/contract-ts/contract-builder',
      VariantTableSharer: '@prisma/orm-family-sql/contract-ts/contract-builder',
    },
  },
  '@prisma/orm-family-sql/family': {
    removed: true,
    to: null,
    names: {
      acceptedByDataType: '@prisma/orm-family-sql/family/control',
      appliedStatementsInOrder: '@prisma/orm-family-sql/family/control',
      arraysEqual: '@prisma/orm-family-sql/family/diff',
      assembleAuthoringContributions: '@prisma/orm-family-sql/family/control',
      backfillOfDefaultedField: '@prisma/orm-family-sql/family/control',
      buildChildRelationField: '@prisma/orm-family-sql/family/psl-infer',
      CallSubjects: '@prisma/orm-family-sql/family/control',
      CallWithCompanions: '@prisma/orm-family-sql/family/control',
      checkDatabasePoliciesHeld: '@prisma/orm-family-sql/family/control',
      checkSqlDefaultText: '@prisma/orm-family-sql/family/control',
      checkSqlExpressionText: '@prisma/orm-family-sql/family/control',
      classifyDiffSubjectGranularity: '@prisma/orm-family-sql/family/diff',
      classifySqlDiffIssue: '@prisma/orm-family-sql/family/diff',
      CodecControlHooks: '@prisma/orm-family-sql/family/control',
      COLUMN_RENAME_UNMATCHED_CODE: '@prisma/orm-family-sql/family/control',
      ColumnOnOneSide: '@prisma/orm-family-sql/family/control',
      ColumnRename: '@prisma/orm-family-sql/family/control',
      ColumnRenameRequest: '@prisma/orm-family-sql/family/control',
      columnTakesTemporaryValue: '@prisma/orm-family-sql/family/control',
      ColumnTypeOf: '@prisma/orm-family-sql/family/psl-build',
      ColumnTypeReadsDefault: '@prisma/orm-family-sql/family/psl-build',
      computeSqlDiffVerdict: '@prisma/orm-family-sql/family/diff',
      computeStorageTypeVerdict: '@prisma/orm-family-sql/family/diff',
      ContractColumn: '@prisma/orm-family-sql/family/control',
      contractColumns: '@prisma/orm-family-sql/family/control',
      ContractColumns: '@prisma/orm-family-sql/family/control',
      contractNamespaceToSchemaIR: '@prisma/orm-family-sql/family/control',
      contractToSchemaIR: '@prisma/orm-family-sql/family/control',
      ContractToSchemaIROptions: '@prisma/orm-family-sql/family/control',
      ControlPolicySubject: '@prisma/orm-family-sql/family/control',
      ConvertedColumn: '@prisma/orm-family-sql/family/control',
      convertedColumnMeta: '@prisma/orm-family-sql/family/control',
      convertedColumnOf: '@prisma/orm-family-sql/family/control',
      createMigrationPlan: '@prisma/orm-family-sql/family/control',
      CreateSqlMigrationPlanOptions: '@prisma/orm-family-sql/family/control',
      createSqlTextSources: '@prisma/orm-family-sql/family/control',
      DefaultMappingOptions: '@prisma/orm-family-sql/family/psl-build',
      DefaultMappingResult: '@prisma/orm-family-sql/family/psl-build',
      DefaultResolver: '@prisma/orm-family-sql/family/control',
      DefaultResolverColumn: '@prisma/orm-family-sql/family/control',
      deriveBackRelationFieldName: '@prisma/orm-family-sql/family/psl-infer',
      deriveRelationFieldName: '@prisma/orm-family-sql/family/psl-infer',
      detectDestructiveChanges: '@prisma/orm-family-sql/family/control',
      detectTableNameCaseChanges: '@prisma/orm-family-sql/family/control',
      encodeStoredValue: '@prisma/orm-family-sql/family/control',
      EnumInfo: '@prisma/orm-family-sql/family/psl-infer',
      exactName: '@prisma/orm-family-sql/family/control',
      ExecuteRequestLowerer: '@prisma/orm-family-sql/family/control-adapter',
      extractCodecControlHooks: '@prisma/orm-family-sql/family/control',
      fewestArgumentsCall: '@prisma/orm-family-sql/family/psl-build',
      FieldEvent: '@prisma/orm-family-sql/family/control',
      FieldEventCall: '@prisma/orm-family-sql/family/control',
      FieldEventContext: '@prisma/orm-family-sql/family/control',
      fieldEventStorage: '@prisma/orm-family-sql/family/control',
      fieldOfColumn: '@prisma/orm-family-sql/family/control',
      fieldRenameStorageEffect: '@prisma/orm-family-sql/family/control',
      fieldStatementColumns: '@prisma/orm-family-sql/family/control',
      FieldStatementColumns: '@prisma/orm-family-sql/family/control',
      FieldStorageEffect: '@prisma/orm-family-sql/family/control',
      fillKeyProblem: '@prisma/orm-family-sql/family/control',
      FillValueCheck: '@prisma/orm-family-sql/family/control',
      fillValueProblem: '@prisma/orm-family-sql/family/control',
      FillValueTypes: '@prisma/orm-family-sql/family/control',
      GeneratorCallRefusal: '@prisma/orm-family-sql/family/psl-build',
      generatorCallsFor: '@prisma/orm-family-sql/family/psl-build',
      GeneratorCallsResult: '@prisma/orm-family-sql/family/psl-build',
      idGeneratorFunctionBindings: '@prisma/orm-family-sql/family/pack',
      inferColumnTypes: '@prisma/orm-family-sql/family/psl-build',
      InferredRelations: '@prisma/orm-family-sql/family/psl-infer',
      InferredTypeConstructor: '@prisma/orm-family-sql/family/psl-build',
      inferredTypeConstructors: '@prisma/orm-family-sql/family/psl-build',
      InferredTypeConstructors: '@prisma/orm-family-sql/family/psl-build',
      inferRelations: '@prisma/orm-family-sql/family/psl-infer',
      INIT_ADDITIVE_POLICY: '@prisma/orm-family-sql/family/control',
      IntrospectedTable: '@prisma/orm-family-sql/family/psl-build',
      isUnfilledSlot: '@prisma/orm-family-sql/family/control',
      JsonKeyPath: '@prisma/orm-family-sql/family/control',
      JsonPath: '@prisma/orm-family-sql/family/control',
      JsonPathStep: '@prisma/orm-family-sql/family/control',
      jsonPathText: '@prisma/orm-family-sql/family/control',
      keepRowsEdit: '@prisma/orm-family-sql/family/control',
      keyPathOf: '@prisma/orm-family-sql/family/control',
      Lowerer: '@prisma/orm-family-sql/family/control-adapter',
      mapDefault: '@prisma/orm-family-sql/family/psl-build',
      MarkedRemoval: '@prisma/orm-family-sql/family/control',
      Migration: '@prisma/orm-family-sql/family/migration',
      MigrationOperationClass: '@prisma/orm-family-sql/family/control',
      MigrationOperationPolicy: '@prisma/orm-family-sql/family/control',
      MigrationPlan: '@prisma/orm-family-sql/family/control',
      MigrationPlanner: '@prisma/orm-family-sql/family/control',
      MigrationPlannerConflict: '@prisma/orm-family-sql/family/control',
      MigrationPlannerResult: '@prisma/orm-family-sql/family/control',
      MigrationPlanOperation: '@prisma/orm-family-sql/family/control',
      modelRenameStorageEffect: '@prisma/orm-family-sql/family/control',
      ModelStorageEffect: '@prisma/orm-family-sql/family/control',
      ModelTable: '@prisma/orm-family-sql/family/control',
      NamespaceRename: '@prisma/orm-family-sql/family/control',
      NamespaceStatementTarget: '@prisma/orm-family-sql/family/control',
      NO_RENAMED_ORIGINS: '@prisma/orm-family-sql/family/control',
      NoTable: '@prisma/orm-family-sql/family/control',
      otherSpaceDeclaring: '@prisma/orm-family-sql/family/control',
      parseContractMarkerRow: '@prisma/orm-family-sql/family/verify',
      parseContractSignatureRow: '@prisma/orm-family-sql/family/verify',
      parseJsonPath: '@prisma/orm-family-sql/family/control',
      partitionCallsByControlPolicy: '@prisma/orm-family-sql/family/control',
      partitionIssuesByControlPolicy: '@prisma/orm-family-sql/family/control',
      PhaseCallText: '@prisma/orm-family-sql/family/psl-build',
      planEnumValueRewrites: '@prisma/orm-family-sql/family/control',
      planFieldEventCalls: '@prisma/orm-family-sql/family/control',
      planFieldEventOperations: '@prisma/orm-family-sql/family/control',
      PlanFieldEventOperationsOptions: '@prisma/orm-family-sql/family/control',
      PlannedStatement: '@prisma/orm-family-sql/family/control',
      PlannedStatements: '@prisma/orm-family-sql/family/control',
      PlannedStoredRewrites: '@prisma/orm-family-sql/family/control',
      plannerFailure: '@prisma/orm-family-sql/family/control',
      plannerSuccess: '@prisma/orm-family-sql/family/control',
      planStatements: '@prisma/orm-family-sql/family/control',
      planStoredRewrites: '@prisma/orm-family-sql/family/control',
      planValueObjectFieldFills: '@prisma/orm-family-sql/family/control',
      planValueObjectFieldRewrites: '@prisma/orm-family-sql/family/control',
      planVariantRowRewrites: '@prisma/orm-family-sql/family/control',
      pluralize: '@prisma/orm-family-sql/family/psl-infer',
      PslPrinterOptions: '@prisma/orm-family-sql/family/psl-infer',
      PslTypeArgument: '@prisma/orm-family-sql/family/psl-build',
      PslTypeCall: '@prisma/orm-family-sql/family/psl-build',
      readColumnDefault: '@prisma/orm-family-sql/family/control',
      ReadColumnDefault: '@prisma/orm-family-sql/family/control',
      readReportedDefault: '@prisma/orm-family-sql/family/control',
      ReadReportedDefault: '@prisma/orm-family-sql/family/control',
      RelationField: '@prisma/orm-family-sql/family/psl-infer',
      removalsOfMigration: '@prisma/orm-family-sql/family/control',
      ReportedBody: '@prisma/orm-family-sql/family/control',
      ReportedLiteralDefault: '@prisma/orm-family-sql/family/control',
      RequiredColumn: '@prisma/orm-family-sql/family/control',
      RequiredColumnMark: '@prisma/orm-family-sql/family/control',
      requiredColumnMeta: '@prisma/orm-family-sql/family/control',
      requiredColumnOf: '@prisma/orm-family-sql/family/control',
      requiredColumnsOfMigration: '@prisma/orm-family-sql/family/control',
      resolveColumnRenameAgainst: '@prisma/orm-family-sql/family/control',
      ResolvedDomainModel: '@prisma/orm-family-sql/family/runtime',
      resolveDomainModel: '@prisma/orm-family-sql/family/runtime',
      ResolvedStorageTable: '@prisma/orm-family-sql/contract/resolve-storage-table',
      ResolveIdentityValueInput: '@prisma/orm-family-sql/family/control',
      resolveIntrospectedColumnType: '@prisma/orm-family-sql/family/control-adapter',
      resolveStorageTable: '@prisma/orm-family-sql/contract/resolve-storage-table',
      resolveTableRenameAgainst: '@prisma/orm-family-sql/family/control',
      rowsHoldingValueFailure: '@prisma/orm-family-sql/family/control',
      RowsHoldingValueMark: '@prisma/orm-family-sql/family/control',
      rowsHoldingValueMeta: '@prisma/orm-family-sql/family/control',
      rowsHoldingValueOf: '@prisma/orm-family-sql/family/control',
      rowsWithoutValueFailure: '@prisma/orm-family-sql/family/control',
      rowsWithoutValueSummary: '@prisma/orm-family-sql/family/control',
      runnerFailure: '@prisma/orm-family-sql/family/control',
      runnerSuccess: '@prisma/orm-family-sql/family/control',
      sameInNormalForm: '@prisma/orm-family-sql/family/psl-build',
      SameName: '@prisma/orm-family-sql/family/control',
      scalarTypeNamesOf: '@prisma/orm-family-sql/family/control',
      SchemaTables: '@prisma/orm-family-sql/family/control',
      SingleOperationCall: '@prisma/orm-family-sql/family/control',
      slotSource: '@prisma/orm-family-sql/family/control',
      SqlContractSerializer: '@prisma/orm-family-sql/family/ir',
      SqlContractSerializerBase: '@prisma/orm-family-sql/family/ir',
      SqlControlAdapter: '@prisma/orm-family-sql/family/control-adapter',
      SqlControlExtensionDescriptor: '@prisma/orm-family-sql/family/control',
      SqlControlFamilyInstance: '@prisma/orm-family-sql/family/control',
      SqlControlTargetDescriptor: '@prisma/orm-family-sql/family/control',
      SqlDefaultFunctionName: '@prisma/orm-family-sql/family/control',
      sqlDefaultFunctions: '@prisma/orm-family-sql/family/control',
      SqlDescribedContractSpace: '@prisma/orm-family-sql/family/control',
      SqlDiffVerdict: '@prisma/orm-family-sql/family/diff',
      SqlDiffVerdictInput: '@prisma/orm-family-sql/family/diff',
      SqlEntityHydrationFactory: '@prisma/orm-family-sql/family/ir',
      sqlIntegerArgumentGeneratorFunctions: '@prisma/orm-family-sql/family/pack',
      SqlMigrationPlan: '@prisma/orm-family-sql/family/control',
      SqlMigrationPlanContractInfo: '@prisma/orm-family-sql/family/control',
      SqlMigrationPlanner: '@prisma/orm-family-sql/family/control',
      SqlMigrationPlannerPlanOptions: '@prisma/orm-family-sql/family/control',
      SqlMigrationPlanOperation: '@prisma/orm-family-sql/family/control',
      SqlMigrationPlanOperationStep: '@prisma/orm-family-sql/family/control',
      SqlMigrationPlanOperationTarget: '@prisma/orm-family-sql/family/control',
      SqlMigrationRunner: '@prisma/orm-family-sql/family/control',
      SqlMigrationRunnerErrorCode: '@prisma/orm-family-sql/family/control',
      SqlMigrationRunnerExecuteCallbacks: '@prisma/orm-family-sql/family/control',
      SqlMigrationRunnerExecuteOptions: '@prisma/orm-family-sql/family/control',
      SqlMigrationRunnerFailure: '@prisma/orm-family-sql/family/control',
      SqlMigrationRunnerResult: '@prisma/orm-family-sql/family/control',
      SqlMigrationRunnerSuccessValue: '@prisma/orm-family-sql/family/control',
      sqlOfSlot: '@prisma/orm-family-sql/family/control',
      SqlPlannerConflict: '@prisma/orm-family-sql/family/control',
      SqlPlannerConflictKind: '@prisma/orm-family-sql/family/control',
      SqlPlannerConflictLocation: '@prisma/orm-family-sql/family/control',
      SqlPlannerFailureResult: '@prisma/orm-family-sql/family/control',
      SqlPlannerResult: '@prisma/orm-family-sql/family/control',
      SqlPlannerSuccessResult: '@prisma/orm-family-sql/family/control',
      SqlPlanTargetDetails: '@prisma/orm-family-sql/family/control',
      SqlPslBuildContext: '@prisma/orm-family-sql/family/control',
      SqlQuote: '@prisma/orm-family-sql/family/control',
      SqlQuotingRules: '@prisma/orm-family-sql/family/control',
      SqlSchemaDiffFn: '@prisma/orm-family-sql/family/control',
      SqlSchemaDiffInput: '@prisma/orm-family-sql/family/control',
      SqlSchemaDiffResult: '@prisma/orm-family-sql/family/control',
      SqlSchemaVerifierBase: '@prisma/orm-family-sql/family/ir',
      SqlSlot: '@prisma/orm-family-sql/family/control',
      sqlTargetTypeConstructors: '@prisma/orm-family-sql/family/pack',
      SqlTextSources: '@prisma/orm-family-sql/family/control',
      sqlTypeLookupsOf: '@prisma/orm-family-sql/family/control',
      StatementColumn: '@prisma/orm-family-sql/family/control',
      StatementOperations: '@prisma/orm-family-sql/family/control',
      StatementOwnership: '@prisma/orm-family-sql/family/control',
      StatementPlanningTarget: '@prisma/orm-family-sql/family/control',
      storageNameOfOperation: '@prisma/orm-family-sql/family/control',
      StorageRenames: '@prisma/orm-family-sql/family/control',
      StorageTypePlanResult: '@prisma/orm-family-sql/family/control',
      StorageTypeVerdict: '@prisma/orm-family-sql/family/diff',
      StorageTypeVerdictInput: '@prisma/orm-family-sql/family/diff',
      StoredEnumValue: '@prisma/orm-family-sql/family/control',
      StoredKeyFill: '@prisma/orm-family-sql/family/control',
      StoredKeyFillField: '@prisma/orm-family-sql/family/control',
      StoredKeyRewrite: '@prisma/orm-family-sql/family/control',
      StoredRewrite: '@prisma/orm-family-sql/family/control',
      StoredRewriteCalls: '@prisma/orm-family-sql/family/control',
      StoredValueCallClasses: '@prisma/orm-family-sql/family/control',
      StoredValueCodec: '@prisma/orm-family-sql/family/control',
      storedValueOperationIndexes: '@prisma/orm-family-sql/family/control',
      StoredValueReplacement: '@prisma/orm-family-sql/family/control',
      StoredValueRewrite: '@prisma/orm-family-sql/family/control',
      StoredValueSubject: '@prisma/orm-family-sql/family/control',
      storedValueSubjects: '@prisma/orm-family-sql/family/control',
      subjectsOfCalls: '@prisma/orm-family-sql/family/control',
      SubjectStorage: '@prisma/orm-family-sql/family/control',
      SuppressionRecord: '@prisma/orm-family-sql/family/control',
      TABLE_NAME_CASE_CHANGED_CODE: '@prisma/orm-family-sql/family/control',
      TableMove: '@prisma/orm-family-sql/family/control',
      TableNameCaseGuardTable: '@prisma/orm-family-sql/family/control',
      TableRename: '@prisma/orm-family-sql/family/control',
      TableRenameByHand: '@prisma/orm-family-sql/family/control',
      TableRenameRequest: '@prisma/orm-family-sql/family/control',
      TargetMigrationsCapability: '@prisma/orm-family-sql/family/control',
      TargetRefusal: '@prisma/orm-family-sql/family/control',
      timestampNowRuntimeGenerator: '@prisma/orm-family-sql/family/runtime',
      toEnumMemberName: '@prisma/orm-family-sql/family/psl-build',
      toEnumName: '@prisma/orm-family-sql/family/psl-infer',
      toFieldName: '@prisma/orm-family-sql/family/psl-infer',
      toModelName: '@prisma/orm-family-sql/family/psl-infer',
      UNBOUND_DOMAIN_NAMESPACE_ID: '@prisma/orm-family-sql/family/runtime',
      unconvertedFieldOf: '@prisma/orm-family-sql/family/control',
      UnfilledValue: '@prisma/orm-family-sql/family/control',
      unknownCallNames: '@prisma/orm-family-sql/family/control',
      unmatchedColumnRename: '@prisma/orm-family-sql/family/control',
      unmatchedTableRename: '@prisma/orm-family-sql/family/control',
      UnnamedFieldFill: '@prisma/orm-family-sql/family/control',
      unnamedFieldFillOf: '@prisma/orm-family-sql/family/control',
      VariantRowRewrite: '@prisma/orm-family-sql/family/control',
      verifySqlSchemaByDiff: '@prisma/orm-family-sql/family/diff',
      VerifySqlSchemaByDiffInput: '@prisma/orm-family-sql/family/diff',
      WorkingSchemaOrigins: '@prisma/orm-family-sql/family/control',
      WrittenPslTypeCall: '@prisma/orm-family-sql/family/psl-build',
      writtenTypeChoiceCall: '@prisma/orm-family-sql/family/psl-build',
      WrittenTypeChoiceCall: '@prisma/orm-family-sql/family/psl-build',
    },
  },
  '@prisma/orm-family-sql/relational-core/functions': {
    removed: true,
    to: null,
    names: {
      BooleanCodecType: '@prisma/orm-family-sql/builder/types',
      BuiltinFunctions: null,
      createFunctions: '@prisma/orm-family-sql/builder/runtime',
      Functions: '@prisma/orm-family-sql/builder/types',
      FunctionsContext: null,
      Subquery: '@prisma/orm-family-sql/builder/types',
      SubqueryMarker: null,
    },
  },
  '@prisma/orm-family-sql/relational-core/middleware': {
    removed: true,
    to: '@prisma/orm-family-sql/relational-core',
  },
  '@prisma/orm-family-sql/schema-ir': {
    removed: true,
    to: '@prisma/orm-family-sql/schema-ir/types',
  },
  '@prisma/orm-target-postgres/adapter': {
    removed: true,
    to: null,
    names: {
      BinaryExpr: '@prisma/orm-family-sql/relational-core/ast',
      bitColumn: '@prisma/orm-target-postgres/adapter/column-types',
      boolColumn: '@prisma/orm-target-postgres/adapter/column-types',
      byteaColumn: '@prisma/orm-target-postgres/adapter/column-types',
      charColumn: '@prisma/orm-target-postgres/adapter/column-types',
      ColumnRef: '@prisma/orm-family-sql/relational-core/ast',
      createPostgresAdapter: '@prisma/orm-target-postgres/adapter/adapter',
      createPostgresBuiltinCodecLookup: '@prisma/orm-target-postgres/adapter/control',
      createPostgresCodecRegistryWithBuiltins: '@prisma/orm-target-postgres/adapter/control',
      dateStringColumn: '@prisma/orm-target-postgres/adapter/column-types',
      dateTemporalColumn: '@prisma/orm-target-postgres/adapter/column-types',
      Direction: '@prisma/orm-family-sql/relational-core/ast',
      escapeLiteral: '@prisma/orm-target-postgres/target/sql-utils',
      Expr: null,
      float4Column: '@prisma/orm-target-postgres/adapter/column-types',
      float8Column: '@prisma/orm-target-postgres/adapter/column-types',
      int2Column: '@prisma/orm-target-postgres/adapter/column-types',
      int4Column: '@prisma/orm-target-postgres/adapter/column-types',
      int8BigIntColumn: '@prisma/orm-target-postgres/adapter/column-types',
      intervalPartsColumn: '@prisma/orm-target-postgres/adapter/column-types',
      intervalStringColumn: '@prisma/orm-target-postgres/adapter/column-types',
      jsonbColumn: '@prisma/orm-target-postgres/adapter/column-types',
      numericStringColumn: '@prisma/orm-target-postgres/adapter/column-types',
      OrderClause: null,
      ParamRef: '@prisma/orm-family-sql/relational-core/ast',
      plainJsonColumn: '@prisma/orm-target-postgres/adapter/column-types',
      postgresAdapterCapabilities: '@prisma/orm-target-postgres/adapter/adapter',
      postgresAdapterContractContributions: '@prisma/orm-target-postgres/adapter/adapter',
      PostgresAdapterOptions: null,
      PostgresCodecRegistry: '@prisma/orm-target-postgres/target/codecs',
      PostgresContract: '@prisma/orm-target-postgres/target/types',
      PostgresControlAdapter: '@prisma/orm-target-postgres/adapter/control',
      PostgresLoweredStatement: null,
      postgresRawCodecInferer: '@prisma/orm-target-postgres/adapter/adapter',
      qualifyName: '@prisma/orm-target-postgres/target/sql-utils',
      quoteIdentifier: '@prisma/orm-target-postgres/target/sql-utils',
      rawColumn: '@prisma/orm-target-postgres/adapter/column-types',
      renderLoweredSql: null,
      SelectAst: '@prisma/orm-family-sql/relational-core/ast',
      SqlRuntimeAdapter: '@prisma/orm-target-postgres/adapter/runtime',
      StorageColumn: '@prisma/orm-family-sql/contract/types',
      StorageTable: '@prisma/orm-family-sql/contract/types',
      textColumn: '@prisma/orm-target-postgres/adapter/column-types',
      timestampInstantColumn: '@prisma/orm-target-postgres/adapter/column-types',
      timestampJsDateColumn: '@prisma/orm-target-postgres/adapter/column-types',
      timestampStringColumn: '@prisma/orm-target-postgres/adapter/column-types',
      timestampTemporalColumn: '@prisma/orm-target-postgres/adapter/column-types',
      timestamptzJsDateColumn: '@prisma/orm-target-postgres/adapter/column-types',
      timestamptzStringColumn: '@prisma/orm-target-postgres/adapter/column-types',
      timestamptzTemporalColumn: '@prisma/orm-target-postgres/adapter/column-types',
      timeStringColumn: '@prisma/orm-target-postgres/adapter/column-types',
      timeTemporalColumn: '@prisma/orm-target-postgres/adapter/column-types',
      timetzColumn: '@prisma/orm-target-postgres/adapter/column-types',
      varbitColumn: '@prisma/orm-target-postgres/adapter/column-types',
      varcharColumn: '@prisma/orm-target-postgres/adapter/column-types',
    },
  },
  '@prisma/orm-target-postgres/adapter/sql-renderer': { removed: true, to: null },
  '@prisma/orm-target-postgres/adapter/types': {
    removed: true,
    to: null,
    names: {
      BinaryExpr: '@prisma/orm-family-sql/relational-core/ast',
      ColumnRef: '@prisma/orm-family-sql/relational-core/ast',
      Direction: '@prisma/orm-family-sql/relational-core/ast',
      Expr: null,
      OrderClause: null,
      ParamRef: '@prisma/orm-family-sql/relational-core/ast',
      PostgresAdapterOptions: null,
      PostgresCodecRegistry: '@prisma/orm-target-postgres/target/codecs',
      PostgresContract: '@prisma/orm-target-postgres/target/types',
      PostgresLoweredStatement: null,
      SelectAst: '@prisma/orm-family-sql/relational-core/ast',
      StorageColumn: '@prisma/orm-family-sql/contract/types',
      StorageTable: '@prisma/orm-family-sql/contract/types',
    },
  },
  '@prisma/orm-target-postgres/target': {
    removed: true,
    to: null,
    names: {
      AdaptedPostgresCodecDescriptor: '@prisma/orm-target-postgres/target/codec-descriptor',
      AddCheckConstraintCall: null,
      addColumnAction: null,
      AddColumnAction: null,
      AddColumnCall: null,
      AddColumnWithTemporaryDefaultCall: null,
      addConstraintAction: null,
      AddConstraintAction: null,
      AddForeignKeyCall: null,
      AddNativeEnumValueCall: null,
      AddPrimaryKeyCall: null,
      AddRequiredColumnToEmptyTableCall: null,
      AddUniqueCall: null,
      alterColumnTypeAction: null,
      AlterColumnTypeAction: null,
      AlterColumnTypeCall: null,
      alterTable: null,
      AlterTableActionVisitor: null,
      alterTypeCheck: null,
      AnyAlterTableAction: null,
      AnyPostgresCodecDescriptor: '@prisma/orm-target-postgres/target/codec-descriptor',
      AnyPostgresDdlNode: null,
      assemblePostgresCodecRegistry: '@prisma/orm-target-postgres/target/codecs',
      assemblePostgresCodecRegistryWithBuiltins: '@prisma/orm-target-postgres/target/codecs',
      Bit: '@prisma/orm-target-postgres/target/codec-types',
      buildBuiltinIdentityValue: null,
      buildColumnTypeSql: null,
      buildPostgresCodecDescriptorRegistry: '@prisma/orm-target-postgres/target/codec-descriptor',
      buildPostgresPlanDiff: null,
      buildSchemaLookupMap: null,
      CatalogColumnType: null,
      Char: '@prisma/orm-target-postgres/target/codec-types',
      checkExpression: '@prisma/orm-target-postgres/target/migration',
      coalesceSubtreeIssues: null,
      CodecTypes: '@prisma/orm-target-postgres/target/codec-types',
      col: '@prisma/orm-target-postgres/target/migration',
      columnDefaultAst: null,
      ColumnDefaultCheckBuilder: null,
      columnDefaultSequenceAst: null,
      columnExistsAst: null,
      ColumnExistsCheckBuilder: null,
      columnNullabilityAst: null,
      columnTypeAst: null,
      ColumnTypeCheck: null,
      computeContentHash: '@prisma/orm-target-postgres/target/rls-canonicalize',
      constraintExistsAst: null,
      ConstraintExistsCheckBuilder: null,
      ContentHashParts: '@prisma/orm-target-postgres/target/rls-canonicalize',
      contractToPostgresDatabaseSchemaNode: null,
      CONTROL_PLANE_LC_MONETARY: '@prisma/orm-target-postgres/target/sql-utils',
      CreateExtensionCall: null,
      CreateIndexCall: null,
      CreateIndexElements: null,
      CreateNativeEnumTypeCall: null,
      createPostgresBuiltinCodecLookup: '@prisma/orm-target-postgres/adapter/control',
      createPostgresBuiltinDataTypeLookup: '@prisma/orm-target-postgres/target/data-types',
      createPostgresCodecRegistryWithBuiltins: '@prisma/orm-target-postgres/adapter/control',
      createPostgresMigrationPlanner: null,
      CreatePostgresRlsPolicyCall: null,
      createSchema: null,
      CreateSchemaCall: null,
      createTable: null,
      CreateTableCall: null,
      dataTransform: null,
      DataTransformCall: null,
      DataTransformClosure: '@prisma/orm-target-postgres/target/migration',
      DataTransformOptions: '@prisma/orm-target-postgres/target/migration',
      DdlIndexElements: null,
      decodePostgresListText: '@prisma/orm-target-postgres/target/control',
      DEFAULT_FULL_TEXT_SEARCH_LANGUAGE: '@prisma/orm-target-postgres/target/sql-utils',
      definePostgresCodecs: '@prisma/orm-target-postgres/target/codec-descriptor',
      DeleteRowsCall: null,
      describeFullTextIndexProblem: '@prisma/orm-target-postgres/target/full-text-index-authoring',
      DisableRowLevelSecurityCall: null,
      DropCheckConstraintCall: null,
      DropColumnCall: null,
      DropConstraintCall: null,
      dropDefaultAction: null,
      DropDefaultAction: null,
      DropDefaultCall: null,
      DropExtensionCall: null,
      DropIndexCall: null,
      DropNativeEnumTypeCall: null,
      DropNotNullCall: null,
      DropPostgresRlsPolicyCall: null,
      DropSchemaCall: null,
      DropTableCall: null,
      EnableRowLevelSecurityCall: null,
      errorPostgresMigrationStackMissing: null,
      escapeLiteral: '@prisma/orm-target-postgres/target/sql-utils',
      extensionExistsAst: null,
      ExtensionExistsCheckBuilder: null,
      extensionInSchemaAst: null,
      FillStoredKeyCall: null,
      fn: '@prisma/orm-target-postgres/target/migration',
      foreignKey: '@prisma/orm-target-postgres/target/migration',
      FULL_TEXT_INDEX_TYPE: '@prisma/orm-target-postgres/target/full-text-index-authoring',
      FullTextColumnCodecs: '@prisma/orm-target-postgres/target/full-text-index-authoring',
      fullTextDocument: '@prisma/orm-target-postgres/target/full-text',
      FullTextDocument: '@prisma/orm-target-postgres/target/full-text',
      FullTextDocumentColumn: '@prisma/orm-target-postgres/target/full-text',
      FullTextDocumentGroups: '@prisma/orm-target-postgres/target/full-text',
      FullTextFieldsInput: '@prisma/orm-target-postgres/target/full-text-index-authoring',
      FullTextHeadlineOptions: '@prisma/orm-target-postgres/target/operation-types',
      FullTextIndexCandidate: '@prisma/orm-target-postgres/target/full-text-index-authoring',
      FullTextIndexDefinition: '@prisma/orm-target-postgres/target/full-text-index-authoring',
      FullTextIndexProblem: '@prisma/orm-target-postgres/target/full-text-index-authoring',
      fullTextIndexProblems: '@prisma/orm-target-postgres/target/full-text-index-authoring',
      FullTextIndexReference: '@prisma/orm-target-postgres/target/operation-types',
      FullTextMatchesOptions: '@prisma/orm-target-postgres/target/operation-types',
      FullTextRankOptions: '@prisma/orm-target-postgres/target/operation-types',
      FullTextSearchLanguage: '@prisma/orm-target-postgres/target/operation-types',
      hasForeignKey: null,
      hasIndex: null,
      hasUniqueConstraint: null,
      indexExistsAst: null,
      IndexExistsCheckBuilder: null,
      inlineLiteral: '@prisma/orm-target-postgres/target/sql-utils',
      int4: null,
      int8: null,
      introspectedTypeText: null,
      IntrospectedTypeText: null,
      isPgEnumParams: '@prisma/orm-target-postgres/target/codecs',
      isPgOid: '@prisma/orm-target-postgres/target/data-types',
      isPostgresCodecDescriptor: '@prisma/orm-target-postgres/target/codec-descriptor',
      isPostgresSchema: '@prisma/orm-target-postgres/target/types',
      jsonb: null,
      JsonValue: '@prisma/orm-target-postgres/target/codec-types',
      lit: '@prisma/orm-target-postgres/target/migration',
      MARKER_LOCK_KEY: null,
      MARKER_LOCK_SQL: null,
      Migration: '@prisma/orm-target-postgres/target/migration',
      MIGRATION_MODULE: null,
      MigrationCLI: '@prisma/orm-target-postgres/target/migration',
      moneyTextOfCents: '@prisma/orm-target-postgres/target/data-types',
      noNullValuesAst: null,
      Numeric: '@prisma/orm-target-postgres/target/codec-types',
      ParameterizedOutputTypesForTypeParams: '@prisma/orm-target-postgres/target/codec-types',
      parsePostgresListText: '@prisma/orm-target-postgres/target/control',
      PG_BIT_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_BOOL_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_BYTEA_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_CHAR_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_DATE_STRING_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_DATE_TEMPORAL_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_ENUM_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_FLOAT_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_FLOAT4_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_FLOAT8_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_INET_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_INT_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_INT2_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_INT4_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_INT8_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_INT8_NUMBER_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_INTERVAL_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_INTERVAL_STRING_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_JSON_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_JSONB_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_MONEY_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_NUMERIC_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_OID_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TEXT_ARRAY_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TEXT_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TIME_STRING_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TIME_TEMPORAL_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TIMESTAMP_DATE_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TIMESTAMP_INSTANT_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TIMESTAMP_STRING_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TIMESTAMP_TEMPORAL_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TIMESTAMPTZ_DATE_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TIMESTAMPTZ_STRING_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TIMESTAMPTZ_TEMPORAL_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TIMETZ_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_TSQUERY_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_UNBOUNDED_INT_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_UUID_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_VARBIT_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_VARCHAR_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      PG_XML_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      pgBit: '@prisma/orm-target-postgres/target/data-types',
      pgBitColumn: '@prisma/orm-target-postgres/target/codecs',
      PgBitDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgBitLengthParams: '@prisma/orm-target-postgres/target/data-types',
      pgBool: '@prisma/orm-target-postgres/target/data-types',
      pgBoolColumn: '@prisma/orm-target-postgres/target/codecs',
      PgBoolDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgBytea: '@prisma/orm-target-postgres/target/data-types',
      pgChar: '@prisma/orm-target-postgres/target/data-types',
      pgCharacterLengthParams: '@prisma/orm-target-postgres/target/data-types',
      pgCharColumn: '@prisma/orm-target-postgres/target/codecs',
      PgCharDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgDate: '@prisma/orm-target-postgres/target/data-types',
      pgDateStoredText: '@prisma/orm-target-postgres/target/data-types',
      pgEnum: '@prisma/orm-target-postgres/target/data-types',
      PgEnumCodec: '@prisma/orm-target-postgres/target/codecs',
      pgEnumDescriptor: '@prisma/orm-target-postgres/target/codecs',
      PgEnumDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgEnumParams: '@prisma/orm-target-postgres/target/data-types',
      PgEnumParams: '@prisma/orm-target-postgres/target/codecs',
      pgFloat4: '@prisma/orm-target-postgres/target/data-types',
      pgFloat4Column: '@prisma/orm-target-postgres/target/codecs',
      PgFloat4Descriptor: '@prisma/orm-target-postgres/target/codecs',
      pgFloat8: '@prisma/orm-target-postgres/target/data-types',
      pgFloat8Column: '@prisma/orm-target-postgres/target/codecs',
      PgFloat8Descriptor: '@prisma/orm-target-postgres/target/codecs',
      pgFloatColumn: '@prisma/orm-target-postgres/target/codecs',
      PgFloatDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgInet: '@prisma/orm-target-postgres/target/data-types',
      pgInetColumn: '@prisma/orm-target-postgres/target/codecs',
      PgInetDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgInt2: '@prisma/orm-target-postgres/target/data-types',
      pgInt2Column: '@prisma/orm-target-postgres/target/codecs',
      PgInt2Descriptor: '@prisma/orm-target-postgres/target/codecs',
      pgInt4: '@prisma/orm-target-postgres/target/data-types',
      pgInt4Column: '@prisma/orm-target-postgres/target/codecs',
      PgInt4Descriptor: '@prisma/orm-target-postgres/target/codecs',
      pgInt8: '@prisma/orm-target-postgres/target/data-types',
      pgInt8Column: '@prisma/orm-target-postgres/target/codecs',
      PgInt8Descriptor: '@prisma/orm-target-postgres/target/codecs',
      pgInt8NumberColumn: '@prisma/orm-target-postgres/target/codecs',
      PgInt8NumberDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgIntColumn: '@prisma/orm-target-postgres/target/codecs',
      PgIntDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgInterval: '@prisma/orm-target-postgres/target/data-types',
      PgInterval: '@prisma/orm-target-postgres/target/codec-types',
      pgIntervalColumn: '@prisma/orm-target-postgres/target/codecs',
      PgIntervalDescriptor: '@prisma/orm-target-postgres/target/codecs',
      PgIntervalStringCodec: '@prisma/orm-target-postgres/target/codecs',
      pgIntervalStringColumn: '@prisma/orm-target-postgres/target/codecs',
      pgIntervalStringDescriptor: '@prisma/orm-target-postgres/target/codecs',
      PgIntervalStringDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgJson: '@prisma/orm-target-postgres/target/data-types',
      pgJsonb: '@prisma/orm-target-postgres/target/data-types',
      pgJsonbColumn: '@prisma/orm-target-postgres/target/codecs',
      PgJsonbDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgJsonbEnumRefusal: '@prisma/orm-target-postgres/target/data-types',
      pgJsonColumn: '@prisma/orm-target-postgres/target/codecs',
      PgJsonDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgMoney: '@prisma/orm-target-postgres/target/data-types',
      pgMoneyColumn: '@prisma/orm-target-postgres/target/codecs',
      PgMoneyDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgMoneyStoredText: '@prisma/orm-target-postgres/target/data-types',
      pgNumeric: '@prisma/orm-target-postgres/target/data-types',
      pgNumericColumn: '@prisma/orm-target-postgres/target/codecs',
      PgNumericDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgNumericParams: '@prisma/orm-target-postgres/target/data-types',
      pgOid: '@prisma/orm-target-postgres/target/data-types',
      pgOidColumn: '@prisma/orm-target-postgres/target/codecs',
      PgOidDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgPrecisionParams: '@prisma/orm-target-postgres/target/data-types',
      pgTable: null,
      pgText: '@prisma/orm-target-postgres/target/data-types',
      pgTextArray: '@prisma/orm-target-postgres/target/data-types',
      pgTextColumn: '@prisma/orm-target-postgres/target/codecs',
      PgTextDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgTime: '@prisma/orm-target-postgres/target/data-types',
      pgTimestamp: '@prisma/orm-target-postgres/target/data-types',
      PgTimestampDateCodec: '@prisma/orm-target-postgres/target/codecs',
      pgTimestampDateColumn: '@prisma/orm-target-postgres/target/codecs',
      pgTimestampDateDescriptor: '@prisma/orm-target-postgres/target/codecs',
      PgTimestampDateDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgTimestampStoredText: '@prisma/orm-target-postgres/target/data-types',
      pgTimestamptz: '@prisma/orm-target-postgres/target/data-types',
      PgTimestamptzDateCodec: '@prisma/orm-target-postgres/target/codecs',
      pgTimestamptzDateColumn: '@prisma/orm-target-postgres/target/codecs',
      pgTimestamptzDateDescriptor: '@prisma/orm-target-postgres/target/codecs',
      PgTimestamptzDateDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgTimestamptzStoredText: '@prisma/orm-target-postgres/target/data-types',
      pgTimeStoredText: '@prisma/orm-target-postgres/target/data-types',
      pgTimetz: '@prisma/orm-target-postgres/target/data-types',
      pgTimetzColumn: '@prisma/orm-target-postgres/target/codecs',
      PgTimetzDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgTimetzStoredText: '@prisma/orm-target-postgres/target/data-types',
      pgTsquery: '@prisma/orm-target-postgres/target/data-types',
      pgUnboundedIntColumn: '@prisma/orm-target-postgres/target/codecs',
      PgUnboundedIntDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgUuid: '@prisma/orm-target-postgres/target/data-types',
      pgUuidColumn: '@prisma/orm-target-postgres/target/codecs',
      PgUuidDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgVarbit: '@prisma/orm-target-postgres/target/data-types',
      pgVarbitColumn: '@prisma/orm-target-postgres/target/codecs',
      PgVarbitDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgVarchar: '@prisma/orm-target-postgres/target/data-types',
      pgVarcharColumn: '@prisma/orm-target-postgres/target/codecs',
      PgVarcharDescriptor: '@prisma/orm-target-postgres/target/codecs',
      pgXml: '@prisma/orm-target-postgres/target/data-types',
      pgXmlColumn: '@prisma/orm-target-postgres/target/codecs',
      PgXmlDescriptor: '@prisma/orm-target-postgres/target/codecs',
      phrasetoTsquery: '@prisma/orm-target-postgres/target/full-text',
      placeholder: '@prisma/orm-target-postgres/target/migration',
      plaintoTsquery: '@prisma/orm-target-postgres/target/full-text',
      planIssues: null,
      POLICY_COMMAND_SQL: '@prisma/orm-target-postgres/target/rls-canonicalize',
      POLICY_OPERATION_PREDICATES: '@prisma/orm-target-postgres/target/rls-canonicalize',
      policyInputFromSerialized: '@prisma/orm-target-postgres/target/types',
      policyRoleList: '@prisma/orm-target-postgres/target/rls-canonicalize',
      POSTGRES_MIN_SERVER_VERSION: '@prisma/orm-target-postgres/target/server-version-range',
      postgresAggregateDescriptors: null,
      PostgresAlterIndexRename: null,
      PostgresAlterPolicyRename: null,
      PostgresAlterSchemaRename: null,
      PostgresAlterTable: null,
      PostgresAlterTableSetSchema: null,
      postgresCodec: '@prisma/orm-target-postgres/target/codec-descriptor',
      PostgresCodecDescriptor: '@prisma/orm-target-postgres/target/codec-descriptor',
      postgresCodecDescriptorRegistry: '@prisma/orm-target-postgres/target/codecs',
      PostgresCodecDescriptorRegistry: '@prisma/orm-target-postgres/target/codec-descriptor',
      PostgresCodecOptions: '@prisma/orm-target-postgres/target/codec-descriptor',
      postgresCodecRegistry: '@prisma/orm-target-postgres/target/codecs',
      PostgresCodecRegistry: '@prisma/orm-target-postgres/target/codecs',
      postgresCodecTraitsOf: '@prisma/orm-target-postgres/target/full-text-index-authoring',
      PostgresColumnDefault: '@prisma/orm-target-postgres/target/types',
      PostgresContract: '@prisma/orm-target-postgres/target/types',
      PostgresContractSerializer: '@prisma/orm-target-postgres/target/runtime',
      PostgresContractView: '@prisma/orm-target-postgres/target/runtime',
      PostgresCreateIndex: null,
      postgresCreateNamespace: '@prisma/orm-target-postgres/target/types',
      PostgresCreatePolicy: null,
      PostgresCreateSchema: null,
      PostgresCreateTable: null,
      PostgresCreateType: null,
      PostgresDatabaseSchemaNode: '@prisma/orm-target-postgres/target/types',
      PostgresDatabaseSchemaNodeInput: '@prisma/orm-target-postgres/target/types',
      postgresDataTypeEntries: '@prisma/orm-target-postgres/target/data-types',
      postgresDataTypes: '@prisma/orm-target-postgres/target/data-types',
      PostgresDdlNode: null,
      PostgresDdlVisitor: null,
      PostgresDisableRowLevelSecurity: null,
      PostgresDropIndex: null,
      PostgresDropPolicy: null,
      PostgresDropSchema: null,
      PostgresDropType: null,
      postgresError: null,
      postgresExplicitTypes: '@prisma/orm-target-postgres/target/control',
      PostgresExtension: '@prisma/orm-target-postgres/target/types',
      PostgresExtensionInput: '@prisma/orm-target-postgres/target/types',
      PostgresExtensionSchemaNode: '@prisma/orm-target-postgres/target/types',
      PostgresExtensionSchemaNodeInput: '@prisma/orm-target-postgres/target/types',
      PostgresFullTextMethods: '@prisma/orm-target-postgres/target/full-text',
      PostgresIsolationLevel: '@prisma/orm-target-postgres/target/runtime',
      postgresIsolationLevels: '@prisma/orm-target-postgres/target/runtime',
      postgresIsolationLevelSchema: '@prisma/orm-target-postgres/target/runtime',
      PostgresListDecoder: '@prisma/orm-target-postgres/target/runtime',
      PostgresNamespaceSchemaNode: '@prisma/orm-target-postgres/target/types',
      PostgresNamespaceSchemaNodeInput: '@prisma/orm-target-postgres/target/types',
      PostgresNativeEnum: '@prisma/orm-target-postgres/target/types',
      PostgresNativeEnumInput: '@prisma/orm-target-postgres/target/types',
      PostgresNativeEnumSchemaNode: '@prisma/orm-target-postgres/target/types',
      PostgresNativeEnumSchemaNodeInput: '@prisma/orm-target-postgres/target/types',
      postgresNowGeneratorControlDescriptors: '@prisma/orm-target-postgres/target/control',
      postgresNowGenerators: '@prisma/orm-target-postgres/target/runtime',
      PostgresPlanTargetDetails: '@prisma/orm-target-postgres/target/planner-target-details',
      PostgresPolicySchemaNode: '@prisma/orm-target-postgres/target/types',
      PostgresPolicySchemaNodeInput: '@prisma/orm-target-postgres/target/types',
      postgresRenderCheckExpressions: '@prisma/orm-target-postgres/target/types',
      PostgresReportedDefault: null,
      postgresResolveDefault: null,
      PostgresRlsEnablement: '@prisma/orm-target-postgres/target/types',
      PostgresRlsEnablementInput: '@prisma/orm-target-postgres/target/types',
      PostgresRlsPolicy: '@prisma/orm-target-postgres/target/types',
      PostgresRlsPolicyInput: '@prisma/orm-target-postgres/target/types',
      PostgresRole: '@prisma/orm-target-postgres/target/types',
      PostgresRoleInput: '@prisma/orm-target-postgres/target/types',
      PostgresRoleSchemaNode: '@prisma/orm-target-postgres/target/types',
      PostgresRoleSchemaNodeInput: '@prisma/orm-target-postgres/target/types',
      PostgresRuntimeTargetInstance: '@prisma/orm-target-postgres/target/runtime',
      postgresScalarTypes: '@prisma/orm-target-postgres/target/control',
      PostgresSchema: '@prisma/orm-target-postgres/target/types',
      PostgresSchemaNodeKind: '@prisma/orm-target-postgres/target/types',
      PostgresTableSchemaNode: '@prisma/orm-target-postgres/target/types',
      PostgresTableSchemaNodeInput: '@prisma/orm-target-postgres/target/types',
      PostgresTableSource: null,
      postgresTextDataTypes: '@prisma/orm-target-postgres/target/data-types',
      PostgresTsqueryArgument: '@prisma/orm-target-postgres/target/full-text',
      PostgresUnboundSchema: '@prisma/orm-target-postgres/target/types',
      primaryKey: '@prisma/orm-target-postgres/target/migration',
      prisma7PostgresBinding: '@prisma/orm-target-postgres/target/prisma7-binding',
      qualifiedEnumName: '@prisma/orm-target-postgres/target/data-types',
      qualifyName: '@prisma/orm-target-postgres/target/sql-utils',
      qualifyTableName: null,
      QueryOperationTypes: '@prisma/orm-target-postgres/target/operation-types',
      QueryOperationTypesForCodecs: '@prisma/orm-target-postgres/target/operation-types',
      quoteIdentifier: '@prisma/orm-target-postgres/target/sql-utils',
      quoteQualifiedName: '@prisma/orm-target-postgres/target/sql-utils',
      rawSql: '@prisma/orm-target-postgres/target/migration',
      RawSqlCall: null,
      readPostgresDefault: null,
      RemoveStoredKeyCall: null,
      RemoveStoredValueCall: null,
      RenameColumnCall: null,
      RenameConstraintCall: null,
      RenameIndexCall: null,
      RenamePostgresRlsPolicyCall: null,
      RenameSchemaCall: null,
      RenameStoredKeyCall: null,
      RenameTableCall: null,
      renderCallsToTypeScript: null,
      RenderedRlsPolicyLiteral: '@prisma/orm-target-postgres/target/types',
      renderFullTextIndexDocument: '@prisma/orm-target-postgres/target/sql-utils',
      renderOps: null,
      ReplaceStoredValueCall: null,
      resolveDdlSchemaForNamespaceStorage: null,
      resolveIdentityValue: null,
      rlsEnabledAst: null,
      RlsEnabledCheckBuilder: null,
      rlsPolicyExistsAst: null,
      RlsPolicyExistsCheckBuilder: null,
      sequenceNameAvailableAst: null,
      SerializedRlsPolicy: '@prisma/orm-target-postgres/target/types',
      SetDefaultCall: null,
      SetExtensionSchemaCall: null,
      SetNotNullCall: null,
      SetTableSchemaCall: null,
      sql: '@prisma/orm-target-postgres/target/migration',
      SQL_CHAR_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      SQL_FLOAT_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      SQL_INT_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      SQL_RAW_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      SQL_TEXT_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      SQL_VARCHAR_CODEC_ID: '@prisma/orm-target-postgres/target/codec-ids',
      stackDataTypes: null,
      tableExistsAst: null,
      TableExistsCheckBuilder: null,
      tableIsEmptyAst: null,
      tablePrimaryKeyAst: null,
      TablePrimaryKeyCheckBuilder: null,
      text: null,
      TextArgument: '@prisma/orm-target-postgres/target/full-text',
      textArray: null,
      TimestampString: '@prisma/orm-target-postgres/target/codec-types',
      timestamptz: null,
      timestamptzJsDate: null,
      TimestamptzString: '@prisma/orm-target-postgres/target/codec-types',
      TimeString: '@prisma/orm-target-postgres/target/codec-types',
      Timetz: '@prisma/orm-target-postgres/target/codec-types',
      toRegclass: null,
      toTsquery: '@prisma/orm-target-postgres/target/full-text',
      tsquery: '@prisma/orm-target-postgres/target/full-text',
      TsqueryArgument: '@prisma/orm-target-postgres/target/operation-types',
      TsqueryExpression: '@prisma/orm-target-postgres/target/full-text',
      TsqueryParser: '@prisma/orm-target-postgres/target/full-text',
      TsqueryParserOptions: '@prisma/orm-target-postgres/target/full-text',
      TsqueryTag: '@prisma/orm-target-postgres/target/full-text',
      TypeScriptRenderablePostgresMigration: null,
      unique: '@prisma/orm-target-postgres/target/migration',
      validateEnumValueLength: '@prisma/orm-target-postgres/target/sql-utils',
      validatePostgresIsolationLevel: '@prisma/orm-target-postgres/target/runtime',
      VarBit: '@prisma/orm-target-postgres/target/codec-types',
      Varchar: '@prisma/orm-target-postgres/target/codec-types',
      websearchToTsquery: '@prisma/orm-target-postgres/target/full-text',
      weightGroupsOf: '@prisma/orm-target-postgres/target/full-text-index-authoring',
    },
  },
  '@prisma/orm-target-postgres/target/aggregates': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/contract-free': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/data-transform': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/ddl': {
    removed: true,
    to: null,
    names: {
      AddColumnAction: null,
      AddConstraintAction: null,
      AlterColumnTypeAction: null,
      AlterTableActionVisitor: null,
      AnyAlterTableAction: null,
      AnyPostgresDdlNode: null,
      CreateIndexElements: null,
      DdlIndexElements: null,
      DropDefaultAction: null,
      PostgresAlterIndexRename: null,
      PostgresAlterPolicyRename: null,
      PostgresAlterSchemaRename: null,
      PostgresAlterTable: null,
      PostgresAlterTableSetSchema: null,
      PostgresCreateIndex: null,
      PostgresCreatePolicy: null,
      PostgresCreateSchema: null,
      PostgresCreateTable: null,
      PostgresCreateType: null,
      PostgresDdlNode: null,
      PostgresDdlVisitor: null,
      PostgresDisableRowLevelSecurity: null,
      PostgresDropIndex: null,
      PostgresDropPolicy: null,
      PostgresDropSchema: null,
      PostgresDropType: null,
      RlsPolicyOperation: '@prisma/orm-target-postgres/target/rls-canonicalize',
    },
  },
  '@prisma/orm-target-postgres/target/default-normalizer': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/diff-database-schema': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/errors': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/issue-planner': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/marker-lock': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/native-type-normalizer': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/op-factory-call': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/planner': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/planner-ddl-builders': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/planner-identity-values': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/planner-produced-postgres-migration': {
    removed: true,
    to: null,
  },
  '@prisma/orm-target-postgres/target/planner-schema-lookup': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/planner-sql-checks': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/render-ops': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/render-typescript': { removed: true, to: null },
  '@prisma/orm-target-postgres/target/schema-ir-annotations': { removed: true, to: null },
  '@prisma/orm-toolchain/cli/control-api/testing': { removed: true, to: null },
  '@prisma/orm-toolchain/cli/init-output': { removed: true, to: null },
  '@prisma/orm-toolchain/cli-telemetry': { removed: true, to: null },
  '@prisma/orm-toolchain/cli-telemetry/sender': { removed: true, to: null },
  '@prisma/orm-toolchain/emitter': {
    removed: true,
    to: null,
    names: {
      deduplicateImports: '@prisma/orm-toolchain/emitter/domain-type-generation',
      emit: null,
      EmitOptions: null,
      EmitResult: null,
      EmitStackInput: null,
      EmittedArtifactPaths: null,
      generateCodecTypeIntersection: '@prisma/orm-toolchain/emitter/domain-type-generation',
      generateContractDts: null,
      generateHashTypeAliases: '@prisma/orm-toolchain/emitter/domain-type-generation',
      generateModelRelationsType: '@prisma/orm-toolchain/emitter/domain-type-generation',
      generateRootsType: '@prisma/orm-toolchain/emitter/domain-type-generation',
      getEmittedArtifactPaths: null,
      serializeObjectKey: '@prisma/orm-toolchain/emitter/domain-type-generation',
      serializeValue: '@prisma/orm-toolchain/emitter/domain-type-generation',
      typesImportRequirements: '@prisma/orm-toolchain/emitter/domain-type-generation',
    },
  },
  '@prisma/orm-toolchain/emitter/type-expression-safety': { removed: true, to: null },
  '@prisma/orm-toolchain/migration-tools': {
    removed: false,
    to: null,
    names: {
      assertHashIsGraphNode: null,
      ContractRef: null,
      ContractRefProvenance: null,
      contractSnapshotDir: null,
      contractSnapshotFiles: null,
      ContractSnapshotInput: null,
      createSnapshotContentVerifier: null,
      detectCycles: null,
      detectOrphans: null,
      EMPTY_CONTRACT_HASH: null,
      EMPTY_CONTRACT_REF: null,
      errorContractDeserializationFailed: null,
      errorContractSnapshotHashMismatch: null,
      errorContractSnapshotMissing: null,
      errorDescriptorHeadHashMismatch: null,
      errorInvalidJson: null,
      errorInvalidRefFile: null,
      errorInvalidRefName: null,
      errorNoInvariantPath: null,
      errorUnknownInvariant: null,
      findEdgeByDirName: null,
      findPath: null,
      findPathWithDecision: null,
      findPathWithInvariants: null,
      hasContractSnapshot: null,
      historyEndsFrom: null,
      isGraphNode: null,
      isInSpaceHistory: null,
      isLiveMarkerRef: null,
      isReservedContractRef: null,
      LIVE_MARKER_REF: null,
      MigrationEdge: null,
      MigrationGraph: null,
      MigrationMetadata: '@prisma/orm-framework/components/control',
      MigrationRef: null,
      MigrationRefProvenance: null,
      MigrationToolsError: null,
      NoInvariantPathExtensionSpace: null,
      NoInvariantPathStructuralEdge: null,
      parseContractRef: null,
      parseMigrationRef: null,
      PathDecision: null,
      readContractSnapshotJson: null,
      readContractSnapshotJsonTolerant: null,
      reconstructGraph: null,
      RefResolutionAmbiguous: null,
      RefResolutionContext: null,
      RefResolutionError: null,
      RefResolutionInvalidFormat: null,
      RefResolutionNotFound: null,
      RefResolutionWrongGrammar: null,
      RESERVED_CONTRACT_REFS: null,
      singleLineDeclarations: null,
      SnapshotContentVerifier: null,
      snapshotsImportPathFrom: null,
      WORKING_CONTRACT_REF: null,
      writeContractSnapshot: null,
    },
  },
  '@prisma/orm-toolchain/migration-tools/constants': { removed: true, to: null },
  '@prisma/orm-toolchain/migration-tools/contract-snapshot-store': { removed: true, to: null },
  '@prisma/orm-toolchain/migration-tools/errors': { removed: true, to: null },
  '@prisma/orm-toolchain/migration-tools/graph': { removed: true, to: null },
  '@prisma/orm-toolchain/migration-tools/metadata': {
    removed: true,
    to: '@prisma/orm-framework/components/control',
  },
  '@prisma/orm-toolchain/migration-tools/migration-graph': { removed: true, to: null },
  '@prisma/orm-toolchain/migration-tools/ref-resolution': { removed: true, to: null },
};

/** The exported names that contained "internal", the one this script moves that the contract signature renamed, and their new names. The other one, `ContractMarkerRow`, became `ContractSignatureRow`, which Prisma 8.0 no longer publishes, so the script leaves it for the author: a row passes to `parseContractSignatureRow` as `unknown`. */
export const RENAMED: Readonly<Record<string, string>> = {
  parseContractMarkerRow: 'parseContractSignatureRow',
  InternalError: 'InvariantError',
  isInternalError: 'isInvariantError',
  PreparedStatementInternals: 'LoweredPreparedStatement',
  SqlParamRefMutatorInternal: 'SqlRuntimeParamRefMutator',
  MongoParamRefMutatorInternal: 'MongoRuntimeParamRefMutator',
  SupabaseInternalDb: 'SupabaseSchemasDb',
  SupabaseExtensionContract: 'SupabaseSchemasContract',
};

/** A removed path whose module is still published under a new path, so a mock of it can follow. */
const SAME_MODULE: Readonly<Record<string, string>> = {
  '@prisma/orm-framework/utils/internal-error': '@prisma/orm-framework/utils/invariant-error',
};

/** The database packages, each with its control client and the family package whose `typescriptContract` it takes. */
const DATABASES = {
  postgres: { client: 'createPostgresControlClient', family: '@prisma/orm-family-sql' },
  sqlite: { client: 'createSqliteControlClient', family: '@prisma/orm-family-sql' },
  mysql: { client: 'createMysqlControlClient', family: '@prisma/orm-family-sql' },
  mariadb: { client: 'createMariadbControlClient', family: '@prisma/orm-family-sql' },
  mongo: { client: 'createMongoControlClient', family: '@prisma/orm-family-mongo' },
} as const;

export type Database = keyof typeof DATABASES;

const isDatabase = (name: string): name is Database => Object.hasOwn(DATABASES, name);

/** The one database package the project at `root` depends on, if it names exactly one. */
export function databaseOf(root: string): Database | undefined {
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  } catch {
    return undefined;
  }
  const found = new Set<Database>();
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const deps = manifest[field];
    if (typeof deps !== 'object' || deps === null) continue;
    for (const name of Object.keys(deps)) {
      const database = /^@prisma\/orm-([a-z]+)$/.exec(name)?.[1];
      if (database !== undefined && isDatabase(database)) found.add(database);
    }
  }
  return found.size === 1 ? [...found][0] : undefined;
}

/** How the control client replaces a name with no published home, or `undefined` when it does not. */
function controlClientHint(name: string, database: Database | undefined): string | undefined {
  const family = database === undefined ? undefined : DATABASES[database].family;
  const contractSource =
    family === undefined
      ? '`typescriptContract(contract)` from `@prisma/orm-family-sql/contract-ts/config-types`, or from `@prisma/orm-family-mongo/contract-ts/config-types` on MongoDB'
      : `\`typescriptContract(contract)\` from \`${family}/contract-ts/config-types\``;
  const client =
    database === undefined
      ? "your database package's control client: `createPostgresControlClient()` from `@prisma/orm-postgres/control`, or `createSqliteControlClient`, `createMysqlControlClient`, `createMariadbControlClient` or `createMongoControlClient` from that package's `control`"
      : `\`${DATABASES[database].client}()\` from \`@prisma/orm-${database}/control\``;
  switch (name) {
    case 'emit':
      return `give your database package's \`defineConfig\` the contract (a file path, or ${contractSource}), then pass its contract's \`source\`, \`output\` and \`typesModule\` to the \`emit\` of ${client}; its result carries \`contractJson\` and \`contractDts\`, and the guide has a complete example`;
    case 'interpretPslDocumentToSqlContract':
      return `emit through ${client}, as the guide's example does, with the path of the \`.prisma\` file as the \`contract\` of \`defineConfig\``;
    case 'generateContractDts':
      return `call \`renderContractDts({ contract, typesModule })\` on ${client}, with the parsed \`contract.json\` and the \`typesModule\` of the config's contract`;
    case 'getEmittedArtifactPaths':
      return 'the `.d.ts` is written beside the `.json`: its path is the `.json` path with the `.json` extension replaced by `.d.ts`';
    default:
      return undefined;
  }
}

/** The paths that exported `InternalError` and `isInternalError`. */
const ERROR_PATHS: ReadonlySet<string> = new Set([
  '@prisma/orm-framework/utils',
  '@prisma/orm-framework/utils/internal-error',
  '@prisma/orm-framework/utils/invariant-error',
]);

const PRISMA_ERROR_FLAG = 'isPrismaInternalError';
const PRISMA_ERROR_FLAG_RENAMED = 'isPrismaInvariantError';
const OLD_CLASS_NAME = 'InternalError';
const NEW_CLASS_NAME = 'InvariantError';

const MOCKS = new Set(['mock', 'doMock', 'unmock', 'doUnmock']);
const LOADERS = new Set(['importActual', 'importMock', 'requireActual', 'requireMock']);

const isPrisma = (specifier: string) => specifier.startsWith('@prisma/orm-');

/** Where a name imported from `path` is published now: the same path, another one, or nowhere (`null`). */
export function destinationOf(path: string, name: string): string | null {
  const entry = PATHS[path];
  if (entry === undefined) return path;
  if (entry.names !== undefined && name in entry.names) return entry.names[name] ?? null;
  return entry.removed ? entry.to : path;
}

/** The one path that publishes every name `path` did, for a form whose names the script cannot follow. */
function wholeDestinationOf(path: string): string | null | undefined {
  const entry = PATHS[path];
  if (entry === undefined) return undefined;
  if (!entry.removed) return entry.names === undefined ? undefined : null;
  return entry.names === undefined ? entry.to : null;
}

interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface Rewritten {
  readonly source: string;
  /** What the script could not rewrite, or rewrote and wants the user to check, one line each. */
  readonly left: readonly string[];
}

const DEFAULT_IMPORT = 'the default export';

export function rewriteWith(
  ts: TypeScript,
  fileName: string,
  source: string,
  database?: Database,
): Rewritten {
  const kind = /\.(tsx|jsx)$/.test(fileName)
    ? ts.ScriptKind.TSX
    : /\.(js|mjs|cjs)$/.test(fileName)
      ? ts.ScriptKind.JS
      : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const edits: Edit[] = [];
  const left: string[] = [];
  const renamedBindings = new Map<string, string>();
  const renamedImportNames: TS.Identifier[] = [];
  const namespaces = new Map<string, string>();
  const namespaceImportNames: TS.Identifier[] = [];
  let importsPrisma = false;
  /** Whether a Prisma import binds `InternalError` or `isInternalError` in this file, so a check of the old class name means Prisma's error. */
  let bindsPrismaError = false;

  const replace = (node: TS.Node, text: string) =>
    edits.push({ start: node.getStart(file), end: node.getEnd(), text });
  const quoteOf = (literal: TS.StringLiteralLike) => literal.getText(file)[0] ?? "'";
  const retarget = (literal: TS.StringLiteralLike, path: string) =>
    replace(literal, `${quoteOf(literal)}${path}${quoteOf(literal)}`);

  /** The rewritten statements for an import or a re-export of `elements` from `path`. */
  function splitNamed(
    statement: TS.ImportDeclaration | TS.ExportDeclaration,
    literal: TS.StringLiteralLike,
    elements: readonly (TS.ImportSpecifier | TS.ExportSpecifier)[],
    defaultName: string | undefined,
  ): void {
    const path = literal.text;
    const keyword = ts.isImportDeclaration(statement) ? 'import' : 'export';
    const typeOnly = ts.isImportDeclaration(statement)
      ? statement.importClause?.isTypeOnly === true
      : statement.isTypeOnly;
    const groups = new Map<string, string[]>();
    const texts = new Map<TS.ImportSpecifier | TS.ExportSpecifier, string>();
    const stays: string[] = [];
    const lost: string[] = [];
    let changed = false;
    for (const element of elements) {
      const imported = (element.propertyName ?? element.name).getText(file);
      const local = element.name.getText(file);
      const target = destinationOf(path, imported);
      const renamed = RENAMED[imported];
      const type = element.isTypeOnly ? 'type ' : '';
      let text = element.getText(file);
      if (renamed !== undefined) {
        changed = true;
        if (keyword === 'export') {
          text = `${type}${renamed} as ${local}`;
          if (local === imported)
            left.push(
              `${path}: this file re-exports ${local} under its old name; ${imported} is now ${renamed}, so rename it where the project imports it`,
            );
        } else if (element.propertyName !== undefined) {
          text = `${type}${renamed} as ${local}`;
          if (imported === 'InternalError' || imported === 'isInternalError')
            bindsPrismaError = true;
        } else {
          text = `${type}${renamed}`;
          renamedBindings.set(local, renamed);
          renamedImportNames.push(element.name);
          if (imported === 'InternalError' || imported === 'isInternalError')
            bindsPrismaError = true;
        }
      }
      texts.set(element, text);
      if (target === null) {
        stays.push(text);
        lost.push(imported);
        continue;
      }
      if (target !== path) changed = true;
      groups.set(target, [...(groups.get(target) ?? []), text]);
    }
    if (!changed && stays.length === 0) return;
    const [only] = [...groups.keys()];
    if (stays.length === 0 && groups.size === 1 && only !== undefined) {
      for (const [element, text] of texts)
        if (text !== element.getText(file)) replace(element, text);
      if (only !== path) retarget(literal, only);
      return;
    }
    if (lost.length > 0) left.push(`${path}: ${lost.join(', ')}, which no published path exports`);
    for (const name of lost) {
      const hint = controlClientHint(name, database);
      if (hint !== undefined) left.push(`${path}: for ${name}, ${hint}`);
    }
    const quote = quoteOf(literal);
    const type = typeOnly ? ' type' : '';
    const write = (names: readonly string[], target: string, withDefault: boolean) => {
      const head = withDefault && defaultName !== undefined ? ` ${defaultName},` : '';
      return `${keyword}${type}${head} { ${names.join(', ')} } from ${quote}${target}${quote};`;
    };
    const statements: string[] = [];
    if (stays.length > 0) statements.push(write(stays, path, true));
    else if (defaultName !== undefined && groups.size === 0) statements.push(write([], path, true));
    let first = statements.length === 0;
    for (const [target, names] of groups) {
      statements.push(write(names, target, first));
      first = false;
    }
    if (first && defaultName !== undefined) {
      left.push(`${path}: ${DEFAULT_IMPORT}, which the script cannot follow`);
    }
    replace(statement, statements.join('\n'));
  }

  function wholeModule(literal: TS.StringLiteralLike, form: string): void {
    const path = literal.text;
    const whole = wholeDestinationOf(path);
    if (whole === undefined) return;
    if (whole === null) {
      const entry = PATHS[path];
      left.push(
        entry?.removed !== true
          ? `${path}: ${form} of a path that no longer exports some of its names`
          : entry.names === undefined
            ? `${path}: ${form}; no published path exports its names`
            : `${path}: ${form}, whose names are not all published on one path`,
      );
      return;
    }
    retarget(literal, whole);
  }

  function visitImport(statement: TS.ImportDeclaration): void {
    const literal = statement.moduleSpecifier;
    if (!ts.isStringLiteral(literal) || !isPrisma(literal.text)) return;
    importsPrisma = true;
    const clause = statement.importClause;
    if (clause === undefined) {
      wholeModule(literal, 'a side-effect import');
      return;
    }
    const bindings = clause.namedBindings;
    if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
      namespaces.set(bindings.name.text, literal.text);
      namespaceImportNames.push(bindings.name);
      if (ERROR_PATHS.has(literal.text)) bindsPrismaError = true;
      wholeModule(literal, 'a namespace import');
      return;
    }
    const elements = bindings !== undefined && ts.isNamedImports(bindings) ? bindings.elements : [];
    if (elements.length === 0 && clause.name !== undefined) {
      wholeModule(literal, DEFAULT_IMPORT);
      return;
    }
    splitNamed(statement, literal, elements, clause.name?.text);
  }

  function visitExport(statement: TS.ExportDeclaration): void {
    const literal = statement.moduleSpecifier;
    if (literal === undefined || !ts.isStringLiteral(literal) || !isPrisma(literal.text)) return;
    importsPrisma = true;
    const clause = statement.exportClause;
    if (clause === undefined || ts.isNamespaceExport(clause)) {
      const form = clause === undefined ? '`export *`' : '`export * as`';
      if (RENAMED_EXPORTERS.has(literal.text))
        left.push(
          `${literal.text}: this file re-exports it with ${form}, so it now exports the new names of the renamed names in the guide's table; rename them where the project imports them`,
        );
      wholeModule(literal, form);
      return;
    }
    splitNamed(statement, literal, clause.elements, undefined);
  }

  function visitCall(call: TS.CallExpression): void {
    const [first, second] = call.arguments;
    if (first === undefined || !ts.isStringLiteralLike(first) || !isPrisma(first.text)) return;
    const callee = call.expression;
    const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
    const path = first.text;
    if (
      callee.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(callee) && callee.text === 'require') ||
      (method !== undefined && LOADERS.has(method))
    ) {
      importsPrisma = true;
      const whole = wholeDestinationOf(path);
      if (whole === undefined) {
        if (RENAMED_EXPORTERS.has(path))
          left.push(
            `${path}: a dynamic import or \`require\`: check the names it uses, as some are renamed`,
          );
        return;
      }
      if (whole === null) {
        left.push(
          `${path}: a dynamic import or \`require\` of a path whose names are no longer published together`,
        );
        return;
      }
      retarget(first, whole);
      left.push(
        `${path}: a dynamic import or \`require\`, now of ${whole}: check the names it uses`,
      );
      return;
    }
    if (method !== undefined && MOCKS.has(method)) {
      importsPrisma = true;
      if (PATHS[path] === undefined) {
        if (second !== undefined && RENAMED_EXPORTERS.has(path))
          left.push(
            `${path}: a mock with a factory of a path whose names are renamed; rename what its factory returns, as the guide's table says`,
          );
        return;
      }
      const same = SAME_MODULE[path];
      if (same !== undefined && second === undefined) {
        retarget(first, same);
        return;
      }
      left.push(
        `${path}: a mock of a path this change moves; point it at the module the code under test now imports, and rename what its factory returns`,
      );
    }
  }

  const isShorthandName = (parent: TS.Node, node: TS.Identifier): boolean =>
    ts.isShorthandPropertyAssignment(parent) && parent.name === node;

  const isNameNotReference = (node: TS.Identifier): boolean => {
    const parent = node.parent;
    if (parent === undefined) return true;
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
    if (ts.isQualifiedName(parent) && parent.right === node) return true;
    if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent))
      return true;
    if (ts.isBindingElement(parent) && parent.propertyName === node) return true;
    if (
      (ts.isPropertyAssignment(parent) ||
        ts.isPropertyDeclaration(parent) ||
        ts.isPropertySignature(parent) ||
        ts.isMethodDeclaration(parent) ||
        ts.isMethodSignature(parent) ||
        ts.isGetAccessorDeclaration(parent) ||
        ts.isSetAccessorDeclaration(parent) ||
        ts.isEnumMember(parent)) &&
      parent.name === node
    )
      return true;
    return false;
  };

  const nameChecks: TS.StringLiteralLike[] = [];
  const flagUses: TS.Node[] = [];

  function collect(node: TS.Node): void {
    if (ts.isImportDeclaration(node)) visitImport(node);
    else if (ts.isExportDeclaration(node)) visitExport(node);
    else if (ts.isCallExpression(node)) visitCall(node);
    else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal) &&
      isPrisma(node.argument.literal.text)
    ) {
      importsPrisma = true;
      wholeModule(node.argument.literal, 'an `import()` type');
      const member =
        node.qualifier !== undefined && ts.isIdentifier(node.qualifier)
          ? node.qualifier
          : undefined;
      const renamed = member === undefined ? undefined : RENAMED[member.text];
      if (member !== undefined && renamed !== undefined) replace(member, renamed);
    }
    if (ts.isBinaryExpression(node)) {
      const equality = [
        ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ts.SyntaxKind.EqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsToken,
      ].includes(node.operatorToken.kind);
      const isName = (side: TS.Expression) =>
        ts.isPropertyAccessExpression(side) && side.name.text === 'name';
      for (const [side, other] of [
        [node.left, node.right],
        [node.right, node.left],
      ] as const) {
        if (
          equality &&
          ts.isStringLiteralLike(side) &&
          side.text === OLD_CLASS_NAME &&
          isName(other)
        )
          nameChecks.push(side);
      }
    }
    if (
      ts.isCaseClause(node) &&
      ts.isStringLiteralLike(node.expression) &&
      node.expression.text === OLD_CLASS_NAME &&
      ts.isPropertyAccessExpression(node.parent.parent.expression) &&
      node.parent.parent.expression.name.text === 'name'
    )
      nameChecks.push(node.expression);
    if (
      (ts.isStringLiteral(node) && node.text === PRISMA_ERROR_FLAG) ||
      (ts.isIdentifier(node) && node.text === PRISMA_ERROR_FLAG)
    )
      flagUses.push(node);
    ts.forEachChild(node, collect);
  }
  collect(file);

  // A local binding of a renamed name or of a namespace import's name, such as a parameter, shadows the import and keeps its name and its members.
  let bindsImport = (_node: TS.Identifier): boolean => true;
  if (renamedImportNames.length > 0 || namespaceImportNames.length > 0) {
    const host = ts.createCompilerHost({});
    host.getSourceFile = (name) => (name === file.fileName ? file : undefined);
    host.fileExists = (name) => name === file.fileName;
    const program = ts.createProgram({
      rootNames: [file.fileName],
      options: { noLib: true, noResolve: true, allowJs: true },
      host,
    });
    if (program.getSourceFile(file.fileName) !== file)
      throw new ScriptStop(
        `TypeScript did not take in ${fileName}, so the script cannot tell a local binding from an import there.`,
      );
    const checker = program.getTypeChecker();
    const imported = new Set(
      [...renamedImportNames, ...namespaceImportNames].map((name) =>
        checker.getSymbolAtLocation(name),
      ),
    );
    bindsImport = (node) => {
      const parent = node.parent;
      const symbol =
        parent !== undefined && isShorthandName(parent, node)
          ? checker.getShorthandAssignmentValueSymbol(parent)
          : parent !== undefined && ts.isExportSpecifier(parent)
            ? checker.getExportSpecifierLocalTargetSymbol(parent)
            : checker.getSymbolAtLocation(node);
      return symbol === undefined || imported.has(symbol);
    };
  }

  function rename(node: TS.Node): void {
    if (ts.isIdentifier(node)) {
      const bound = renamedBindings.has(node.text) && bindsImport(node);
      const renamed = bound ? renamedBindings.get(node.text) : undefined;
      if (renamed !== undefined && !isNameNotReference(node)) {
        const parent = node.parent;
        if (parent !== undefined && isShorthandName(parent, node))
          replace(node, `${node.text}: ${renamed}`);
        else replace(node, renamed);
      }
      if (renamed !== undefined && node.parent !== undefined && ts.isExportSpecifier(node.parent)) {
        const specifier = node.parent;
        if (
          specifier.parent.parent.moduleSpecifier === undefined &&
          (specifier.propertyName ?? specifier.name) === node
        ) {
          replace(
            specifier,
            `${specifier.isTypeOnly ? 'type ' : ''}${renamed} as ${specifier.name.text}`,
          );
          if (specifier.name.text === node.text)
            left.push(
              `${specifier.name.text}: this file exports it under its old name; it is now ${renamed}, so rename it where the project imports it`,
            );
        }
      }
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      namespaces.has(node.expression.text) &&
      bindsImport(node.expression)
    ) {
      const renamed = RENAMED[node.name.text];
      if (namespaces.has(node.expression.text) && renamed !== undefined)
        replace(node.name, renamed);
      const path = namespaces.get(node.expression.text);
      if (
        path !== undefined &&
        destinationOf(path, node.name.text) === null &&
        PATHS[path]?.removed !== true
      )
        left.push(`${path}: ${node.name.text}, which no published path exports`);
    }
    if (
      ts.isQualifiedName(node) &&
      ts.isIdentifier(node.left) &&
      namespaces.has(node.left.text) &&
      bindsImport(node.left)
    ) {
      const renamed = RENAMED[node.right.text];
      if (renamed !== undefined) replace(node.right, renamed);
    }
    ts.forEachChild(node, rename);
  }
  rename(file);

  for (const literal of nameChecks) {
    if (bindsPrismaError)
      replace(literal, `${quoteOf(literal)}${NEW_CLASS_NAME}${quoteOf(literal)}`);
    else
      left.push(
        `a check of an error's name against '${OLD_CLASS_NAME}', in a file with no Prisma import of InternalError; if it means Prisma's error, use isInvariantError`,
      );
  }
  for (const node of flagUses) {
    if (!importsPrisma) {
      left.push(
        `${PRISMA_ERROR_FLAG}, in a file that imports nothing from Prisma; Prisma's error now carries ${PRISMA_ERROR_FLAG_RENAMED}`,
      );
      continue;
    }
    replace(
      node,
      ts.isStringLiteral(node)
        ? `${quoteOf(node)}${PRISMA_ERROR_FLAG_RENAMED}${quoteOf(node)}`
        : PRISMA_ERROR_FLAG_RENAMED,
    );
  }

  const sorted = edits
    .filter(
      (edit, index) =>
        edits.findIndex((other) => other.start === edit.start && other.end === edit.end) === index,
    )
    .sort((a, b) => b.start - a.start);
  let result = source;
  let floor = Number.POSITIVE_INFINITY;
  for (const edit of sorted) {
    if (edit.end > floor) continue;
    result = `${result.slice(0, edit.start)}${edit.text}${result.slice(edit.end)}`;
    floor = edit.start;
  }
  return { source: result, left: [...new Set(left)] };
}

/** A stop the script expects, such as a missing `typescript`, as against a fault in the script. */
class ScriptStop extends Error {}

function hasCompilerApi(module: unknown): module is TypeScript {
  return (
    typeof module === 'object' &&
    module !== null &&
    'createProgram' in module &&
    typeof module.createProgram === 'function'
  );
}

function versionOf(module: unknown): string {
  return typeof module === 'object' &&
    module !== null &&
    'version' in module &&
    typeof module.version === 'string'
    ? module.version
    : 'unknown';
}

/** TypeScript's compiler, from the project the script works on, or else from beside the script. */
export function loadTypeScript(root: string): TypeScript {
  const withoutCompiler = new Set<string>();
  for (const from of [join(root, 'package.json'), fileURLToPath(import.meta.url)]) {
    let found: unknown;
    try {
      found = createRequire(from)('typescript');
    } catch {
      continue;
    }
    if (hasCompilerApi(found)) return found;
    withoutCompiler.add(versionOf(found));
  }
  if (withoutCompiler.size > 0)
    throw new ScriptStop(
      `This script reads code with the TypeScript compiler, and the \`typescript\` package it found, version ${[...withoutCompiler].join(' and ')}, has no compiler: the \`typescript\` package of TypeScript 7 exports only its version. The script needs TypeScript 5 or 6. There are two ways to give it one. The first changes nothing in the project: make an empty folder outside the project, write a \`package.json\` in it that holds \`{"type": "module"}\`, run \`pnpm add typescript@5\` in that folder, copy this script into it, and run the copy with the project folder as its argument: \`node <folder>/${basename(fileURLToPath(import.meta.url))} <project folder>\`. Without that \`package.json\`, Node prints a \`MODULE_TYPELESS_PACKAGE_JSON\` warning, which is harmless. The second installs TypeScript 5 in the project for the run: \`pnpm add -D typescript@5\`, with \`-w\` added at the root of a pnpm workspace. It changes \`package.json\` and the lockfile, so after the run put back the \`typescript\` version you had, with \`pnpm add -D typescript@<your version>\` (with \`-w\` again where you used it), or \`pnpm remove typescript\` if the project had none; do not use \`git checkout\` on those files, which would also undo the other uncommitted changes the upgrade made to them.`,
    );
  throw new ScriptStop(
    'This script reads code with TypeScript, and found no `typescript` package in the project or beside the script. Prisma lists `typescript` as an optional peer dependency, so the project may not have it: install it in the project, for example as a development dependency, then run the script again.',
  );
}

function stopMessage(error: unknown): string {
  if (error instanceof ScriptStop) return `${error.message}\nThe script changed no file.`;
  const detail = error instanceof Error ? (error.stack ?? error.message) : String(error);
  return `The script failed on an unexpected error, before it changed any file. This is a fault in the script; report it to Prisma with this output:\n${detail}`;
}

const SKIPPED_DIRECTORIES = new Set(['node_modules', 'dist', 'build']);
const SOURCE_FILE = /\.(ts|mts|cts|tsx|js|mjs|cjs|jsx)$/;

/** A test of whether git ignores a file or folder under `root`. Outside a git repository it ignores nothing, and so it does when git ignores `root` itself, which the user then named on purpose. */
function gitIgnores(root: string): (path: string) => boolean {
  const listed = spawnSync(
    'git',
    ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'],
    { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 30 },
  );
  if (listed.status !== 0) return () => false;
  const ignored = new Set(
    listed.stdout
      .split('\0')
      .filter((path) => path !== '')
      .map((path) => path.replace(/\/$/, '')),
  );
  if (ignored.has('.')) return () => false;
  const bases = [root, realpathSync(root)];
  return (path) => bases.some((base) => ignored.has(relative(base, path).split(sep).join('/')));
}

function* sourceFiles(dir: string, ignored: (path: string) => boolean): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (ignored(path)) continue;
    if (entry.isDirectory()) {
      if (SKIPPED_DIRECTORIES.has(entry.name) || entry.name.startsWith('.')) continue;
      yield* sourceFiles(path, ignored);
    } else if (entry.isFile() && SOURCE_FILE.test(entry.name)) {
      yield path;
    }
  }
}

function main(): void {
  const root = resolve(process.argv[2] ?? process.cwd());
  const changes: Array<readonly [string, string]> = [];
  const leftovers: string[] = [];
  try {
    const ts = loadTypeScript(root);
    const database = databaseOf(root);
    for (const file of sourceFiles(root, gitIgnores(root))) {
      const source = readFileSync(file, 'utf8');
      const { source: rewritten, left } = rewriteWith(ts, file, source, database);
      for (const entry of left) leftovers.push(`${relative(root, file)}: ${entry}`);
      if (rewritten !== source) changes.push([file, rewritten]);
    }
  } catch (error) {
    console.error(stopMessage(error));
    process.exitCode = 1;
    return;
  }
  let written = 0;
  try {
    for (const [file, rewritten] of changes) {
      writeFileSync(file, rewritten);
      written++;
      console.log(relative(root, file));
    }
  } catch (error) {
    console.error(
      [
        error instanceof Error ? error.message : String(error),
        `The write to ${relative(root, changes[written]?.[0] ?? root)} failed, so that file may be partly written.`,
        'The script changed the files listed above, and none of these:',
        ...changes.slice(written + 1).map(([file]) => `  ${relative(root, file)}`),
        'Fix the cause and run the script again, or restore the changed files from version control.',
      ].join('\n'),
    );
    process.exitCode = 1;
    return;
  }
  if (leftovers.length === 0) return;
  console.log('Not changed: the guide says what to do with each of these.');
  for (const entry of leftovers) console.log(`  ${entry}`);
}

// Node names the module by its real path, so a script reached through a symbolic link compares that.
if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
)
  main();
