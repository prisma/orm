import {
  buildExecutionSection,
  computeProfileHash,
  computeStorageHash,
} from '@internal/contract/hashing';
import { compareCodeUnits } from '@internal/contract/hashing-utils';
import {
  type Contract,
  type ContractEnum,
  type ContractModel,
  type ContractValueObject,
  type CrossReference,
  coreHash,
  crossRef,
  type ExecutionMutationDefault,
  effectiveControlPolicy,
  type StorageBase,
  type StorageHashBase,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import { encodeEnumTypeMembers } from '@internal/contract-authoring';
import {
  type AuthoringWarning,
  flushAuthoringWarnings,
} from '@internal/framework-components/authoring';
import type {
  CodecLookupWithDescriptors,
  DataTypeLookup,
  TypeLookups,
} from '@internal/framework-components/codec';
import {
  discriminatorValueSet,
  requiredInVariantsByColumn,
} from '@internal/sql-contract/check-expressions';
import { sqlDataTypeOfCodec } from '@internal/sql-contract/data-type';
import {
  type CheckExpressionRenderer,
  type IndexTypeRegistry,
  indexTypeRegistryOf,
} from '@internal/sql-contract/family-wiring';
import { validateIndexTypes } from '@internal/sql-contract/index-type-validation';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import {
  CheckConstraint,
  type SqlNamespaceInput,
  SqlStorage,
  type SqlStorageInput,
  type SqlTableOrViewModelStorage,
  type StorageTableInput,
  type StorageTypeInstance,
  type StorageValueSetInput,
  type StorageView,
  toStorageTypeInstance,
} from '@internal/sql-contract/types';
import {
  isOptionalOverRequiredColumns,
  missingBaseKeyLink,
  relationHasForeignKey,
  validateStorageSemantics,
} from '@internal/sql-contract/validators';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import type { ContractDefinition, ModelNode } from './contract-definition';
import { contractError } from './contract-errors';
import { describeModel, type ModelDescription } from './describe-model';
import { describeTableNode } from './describe-table-node';
import { describeView, type ViewDescription } from './describe-view';
import { buildValueObjectMember } from './domain-fields';
import { lowerRenderedChecks } from './lower-column';
import { inCanonicalOrder, lowerTable, type TableLoweringContext } from './lower-table';
import { mergeTables } from './merge-tables';
import { modelLookupsOf, modelNamespaceId } from './model-references';
import {
  ensureNamedEntries,
  type NameSite,
  namedEntriesFrom,
  namespaceNameSite,
  readNamedEntry,
  writeNamedEntry,
} from './named-entries';
import { inNamespace, namespaceIdOrDefault } from './namespace-id';
import {
  assertNoManagedEntityKinds,
  type CollectedColumnEntities,
  collectEntityTypeDescriptorsByDiscriminator,
  deriveEntityValueSets,
  mergeColumnAndAttachedEntities,
  mergeNamespaceValueSets,
} from './pack-entities';
import { refuseTypesKey } from './refuse-types-key';
import { tableKey } from './storage-description';
import {
  resolveCheckExpressionRenderer,
  resolveColumnTypeQualifier,
} from './target-authoring-hooks';
import { requiredUnmappedColumnWarnings } from './unmapped-column-warnings';
import { modelsWithoutRestatedBaseFields } from './variant-refusals';

function assertStorageSemantics(
  contract: Contract<SqlStorage>,
  indexTypeRegistry: IndexTypeRegistry,
  codecLookup: CodecLookupWithDescriptors,
): void {
  const semanticErrors = validateStorageSemantics(contract.storage);
  if (semanticErrors.length > 0) {
    throw contractError(
      'CONTRACT.VALIDATION_FAILED',
      `Contract semantic validation failed: ${semanticErrors.join('; ')}`,
      { meta: { errors: semanticErrors } },
    );
  }
  validateIndexTypes(
    contract,
    indexTypeRegistry,
    (codecId) => codecLookup.descriptorFor(codecId)?.traits,
  );
}

function columnKey(namespaceId: string, tableName: string, columnName: string): string {
  return JSON.stringify([namespaceId, tableName, columnName]);
}

/** The columns single-table variants map, by namespace, table and column: on the base's table they are the variants' fields, not the base's. */
function columnsSingleTableVariantsMap(definition: ContractDefinition): ReadonlySet<string> {
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  return new Set(
    definition.models
      .filter((model) => model.sharesBaseTable === true)
      .flatMap((model) =>
        model.fields.map((field) =>
          columnKey(modelNamespaceId(model, defaultNamespaceId), model.tableName, field.columnName),
        ),
      ),
  );
}

/** A model's description with the named fields left out of its domain; its table keeps their columns. */
function withoutDomainFields(
  description: ModelDescription,
  fieldNames: readonly string[],
): ModelDescription {
  if (fieldNames.length === 0) return description;
  const { model } = description.domain;
  const storage = blindCast<
    { readonly fields: Readonly<Record<string, unknown>> },
    'describeModel writes SQL model storage, which maps each field to its column'
  >(model.storage);
  const without = <Entry>(entries: Readonly<Record<string, Entry>>) =>
    Object.fromEntries(Object.entries(entries).filter(([name]) => !fieldNames.includes(name)));
  return {
    ...description,
    domain: {
      ...description.domain,
      model: {
        ...model,
        fields: without(model.fields),
        storage: { ...model.storage, fields: without(storage.fields) },
      },
    },
  };
}

/** A variant's description without the execution defaults of the base key fields its table holds to join on: their values come from the base's row, so the base's defaults fill them. */
function withoutJoinKeyExecutionDefaults(
  description: ModelDescription,
  model: ContractDefinition['models'][number],
  joinKeyFields: readonly string[],
): ModelDescription {
  if (joinKeyFields.length === 0) return description;
  const joinKeyColumns = new Set(
    model.fields
      .filter((field) => joinKeyFields.includes(field.fieldName))
      .map((field) => field.columnName),
  );
  return {
    ...description,
    domain: {
      ...description.domain,
      executionDefaults: description.domain.executionDefaults.filter(
        (executionDefault) =>
          executionDefault.ref.entry !== model.tableName ||
          !joinKeyColumns.has(executionDefault.ref.field),
      ),
    },
  };
}

function collectStorageNamespaceCoordinateIds(definition: ContractDefinition): Set<string> {
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  const declared = [
    ...(definition.namespaces ?? []),
    ...definition.models.map((model) => model.namespaceId),
    ...(definition.views ?? []).map((view) => view.namespaceId),
    ...(definition.tables ?? []).map((table) => table.namespaceId),
    ...Object.keys(definition.attachedEntities ?? {}),
  ];
  return new Set([
    defaultNamespaceId,
    ...declared.map((id) => namespaceIdOrDefault(id, defaultNamespaceId)),
  ]);
}

function ensureUnboundNamespaceSlot(
  namespaces: SqlStorageInput['namespaces'],
  createNamespace: ContractDefinition['createNamespace'],
): SqlStorageInput['namespaces'] {
  if (Object.hasOwn(namespaces, UNBOUND_NAMESPACE_ID)) {
    return namespaces;
  }
  const unboundInput: SqlNamespaceInput = {
    id: UNBOUND_NAMESPACE_ID,
    entries: { table: {} },
  };
  const unbound = createNamespace(unboundInput);
  return {
    [UNBOUND_NAMESPACE_ID]: unbound,
    ...namespaces,
  };
}

function declaredTableKeys(definition: ContractDefinition): ReadonlySet<string> {
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  return new Set([
    ...definition.models.map((model) =>
      tableKey(modelNamespaceId(model, defaultNamespaceId), model.tableName),
    ),
    ...(definition.tables ?? []).map((table) =>
      tableKey(namespaceIdOrDefault(table.namespaceId, defaultNamespaceId), table.tableName),
    ),
  ]);
}

/**
 * Builds the contract in two stages. First each model is converted on its own into the table it describes and its domain model, and each table node into the table it describes. Then the tables are merged, each is lowered, and the contract is assembled.
 */
/** The value objects of a definition as storage entities, all in the default namespace; `undefined` when it has none. */
function valueObjectsFromDefinition(
  definition: ContractDefinition,
  defaultNamespaceId: string,
): Record<string, ContractValueObject> | undefined {
  if (definition.valueObjects === undefined || definition.valueObjects.length === 0) {
    return undefined;
  }
  return namedEntriesFrom(
    definition.valueObjects.map((valueObject) => [
      valueObject.name,
      {
        fields: namedEntriesFrom(
          valueObject.fields.map((field) => [
            field.fieldName,
            buildValueObjectMember(field, defaultNamespaceId),
          ]),
          { kind: 'valueObjectField', valueObjectName: valueObject.name },
        ),
      },
    ]),
    { kind: 'valueObject' },
  );
}

/** The value objects and value sets storage will hold, in the shape storage readers take. */
function storageOf(
  defaultNamespaceId: string,
  valueObjects: Record<string, ContractValueObject> | undefined,
  storageValueSetsByNs: Readonly<Record<string, Record<string, StorageValueSetInput>>>,
): Pick<StorageBase, 'namespaces'> {
  const namespaceIds = new Set([defaultNamespaceId, ...Object.keys(storageValueSetsByNs)]);
  return {
    namespaces: namedEntriesFrom(
      [...namespaceIds].map((id) => [
        id,
        {
          id,
          entries: {
            valueSet: readNamedEntry(storageValueSetsByNs, id) ?? {},
            ...(id === defaultNamespaceId ? { valueObject: valueObjects ?? {} } : {}),
          },
        },
      ]),
      namespaceNameSite,
    ),
  };
}

/**
 * Writes the value set of each discriminator, keyed `<Base>.<field>` in the base table's namespace and holding the variants' values as the column stores them, sorted, and points the discriminator column at it (ADR 309). A column an enum types keeps the enum's value set. An enum with the same name in the same namespace is refused, since the two value sets would share one entry.
 */
function writeDiscriminatorValueSets(
  definition: ContractDefinition,
  tablesByNamespace: Record<string, Record<string, StorageTableInput>>,
  storageValueSetsByNs: Record<string, Record<string, StorageValueSetInput>>,
  checkRendererFor: (table: StorageTableInput) => CheckExpressionRenderer | undefined,
): void {
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  for (const model of definition.models) {
    const { discriminator, variants } = model;
    if (discriminator === undefined || variants === undefined) continue;
    const namespaceId = modelNamespaceId(model, defaultNamespaceId);
    const namespaceTables = readNamedEntry(tablesByNamespace, namespaceId);
    const table =
      namespaceTables === undefined ? undefined : readNamedEntry(namespaceTables, model.tableName);
    const columnName = model.fields.find(
      (field) => field.fieldName === discriminator.field,
    )?.columnName;
    const column =
      columnName === undefined || table === undefined
        ? undefined
        : readNamedEntry(table.columns, columnName);
    if (
      namespaceTables === undefined ||
      table === undefined ||
      columnName === undefined ||
      column === undefined
    ) {
      continue;
    }
    if (column.valueSet !== undefined) continue;
    const { name: valueSetName, values } = discriminatorValueSet(
      model.modelName,
      discriminator.field,
      Object.keys(variants),
    );
    const namespaceValueSets = ensureNamedEntries(storageValueSetsByNs, namespaceId, {
      kind: 'namespace',
      modelName: model.modelName,
      tableName: undefined,
      entityKind: undefined,
      entityName: undefined,
    });
    if (Object.hasOwn(namespaceValueSets, valueSetName)) {
      throw contractError(
        'CONTRACT.ENUM_INVALID',
        `enumType("${valueSetName}"): has the name of the value set that the discriminator field "${discriminator.field}" of model "${model.modelName}" writes. Rename the enum.`,
        {
          meta: {
            enumName: valueSetName,
            model: model.modelName,
            field: discriminator.field,
            reason: 'discriminator-value-set-name',
          },
        },
      );
    }
    writeNamedEntry(
      namespaceValueSets,
      valueSetName,
      { kind: 'valueSet', values },
      { kind: 'valueSet', namespaceId },
    );
    const render = checkRendererFor(table);
    const derivedChecks =
      render === undefined
        ? []
        : lowerRenderedChecks(
            model.tableName,
            render({
              tableName: model.tableName,
              columnName,
              many: false,
              memberValues: values,
              valueObject: undefined,
              requiredInVariants: undefined,
            }),
          );
    const columns = { ...table.columns };
    writeNamedEntry(
      columns,
      columnName,
      {
        ...column,
        valueSet: {
          plane: 'storage',
          entityKind: 'valueSet',
          namespaceId,
          entityName: valueSetName,
        },
      },
      { kind: 'column', tableName: model.tableName },
    );
    writeNamedEntry(
      namespaceTables,
      model.tableName,
      {
        ...table,
        ...(derivedChecks.length > 0
          ? {
              checks: inCanonicalOrder([
                ...(table.checks ?? []).map((check) => CheckConstraint.from(check)),
                ...derivedChecks,
              ]),
            }
          : {}),
        columns,
      },
      { kind: 'table', namespaceId },
    );
  }
}

/**
 * A variant that shares its base's table stores its fields in columns the other variants leave NULL, so a required field's column is nullable. On a table whose target renders checks, this writes one check per such column that requires it in the rows of the variants whose field is required (amendment to ADR 309).
 */
function writeVariantRequiredChecks(
  definition: ContractDefinition,
  tablesByNamespace: Record<string, Record<string, StorageTableInput>>,
  checkRendererFor: (table: StorageTableInput) => CheckExpressionRenderer | undefined,
): void {
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  const modelAt = (reference: CrossReference) =>
    definition.models.find(
      (model) =>
        model.modelName === reference.model &&
        modelNamespaceId(model, defaultNamespaceId) === reference.namespace,
    );
  for (const base of definition.models) {
    const { discriminator, variants } = base;
    if (discriminator === undefined || variants === undefined) continue;
    const namespaceId = modelNamespaceId(base, defaultNamespaceId);
    const namespaceTables = readNamedEntry(tablesByNamespace, namespaceId);
    const table =
      namespaceTables === undefined ? undefined : readNamedEntry(namespaceTables, base.tableName);
    const discriminatorColumn = base.fields.find(
      (field) => field.fieldName === discriminator.field,
    )?.columnName;
    const render = table === undefined ? undefined : checkRendererFor(table);
    if (
      namespaceTables === undefined ||
      table === undefined ||
      discriminatorColumn === undefined ||
      render === undefined
    ) {
      continue;
    }
    const requiredInVariants = requiredInVariantsByColumn(
      discriminatorColumn,
      Object.entries(variants).flatMap(([value, reference]) => {
        const variant = modelAt(reference);
        return variant?.sharesBaseTable === true
          ? [
              {
                value,
                requiredColumns: variant.fields
                  .filter((field) => !field.nullable)
                  .map((field) => field.columnName),
              },
            ]
          : [];
      }),
    );
    if (requiredInVariants.size === 0) continue;
    const derivedChecks = [...requiredInVariants].flatMap(([columnName, required]) =>
      lowerRenderedChecks(
        base.tableName,
        render({
          tableName: base.tableName,
          columnName,
          many: false,
          memberValues: undefined,
          valueObject: undefined,
          requiredInVariants: required,
        }),
      ),
    );
    writeNamedEntry(
      namespaceTables,
      base.tableName,
      {
        ...table,
        checks: inCanonicalOrder([
          ...(table.checks ?? []).map((check) => CheckConstraint.from(check)),
          ...derivedChecks,
        ]),
      },
      { kind: 'table', namespaceId },
    );
  }
}

/**
 * Refuses a variant with a table of its own that is not joined to its base's table: one without the base's key columns as its primary key, or without a foreign key on them to the base's key. The PSL source adds both; a definition built by hand declares them.
 */
function assertVariantTablesJoinTheirBase(
  definition: ContractDefinition,
  tablesByNamespace: Record<string, Record<string, StorageTableInput>>,
): void {
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  const tableOf = (model: ModelNode) => {
    const tables = readNamedEntry(tablesByNamespace, modelNamespaceId(model, defaultNamespaceId));
    return tables === undefined ? undefined : readNamedEntry(tables, model.tableName);
  };
  for (const variant of definition.models) {
    const { base: baseRef } = variant;
    if (baseRef === undefined || variant.sharesBaseTable === true) continue;
    const base = definition.models.find(
      (candidate) =>
        candidate.modelName === baseRef.model &&
        modelNamespaceId(candidate, defaultNamespaceId) === baseRef.namespace,
    );
    const table = tableOf(variant);
    const keyColumns = base === undefined ? undefined : tableOf(base)?.primaryKey?.columns;
    if (base === undefined || table === undefined || keyColumns === undefined) continue;
    const missing = missingBaseKeyLink(table, {
      namespaceId: baseRef.namespace,
      tableName: base.tableName,
      keyColumns,
    });
    if (missing === undefined) continue;
    const columns = keyColumns.map((column) => `"${column}"`).join(', ');
    const [lacks, fix] =
      missing === 'primaryKey'
        ? [
            'its primary key is not that key',
            `Give it the primary key ${columns}, and a foreign key on it to table "${base.tableName}"`,
          ]
        : [
            'it has no foreign key to that key',
            `Give it a foreign key on ${columns} to the same columns of table "${base.tableName}"`,
          ];
    throw contractError(
      'CONTRACT.VARIANT_TABLE_NEEDS_BASE_KEY',
      `Model "${variant.modelName}" has table "${variant.tableName}" of its own, joined to its base model "${base.modelName}" by the primary key of "${base.modelName}", but ${lacks}. ${fix}, or store "${variant.modelName}" in the table of "${base.modelName}".`,
      {
        meta: {
          modelName: variant.modelName,
          baseModelName: base.modelName,
          namespaceId: modelNamespaceId(variant, defaultNamespaceId),
        },
      },
    );
  }
}

/** The views of each namespace. Refuses two models read from one view, and a view with the name of a table of its namespace. */
function viewsByNamespaceOf(
  views: readonly ViewDescription[],
  tablesByNamespace: Readonly<Record<string, Readonly<Record<string, StorageTableInput>>>>,
): Record<string, Record<string, StorageView>> {
  const viewsByNamespace: Record<string, Record<string, StorageView>> = {};
  for (const { namespaceId, viewName, view, domain } of views) {
    const inThisNamespace = ensureNamedEntries(viewsByNamespace, namespaceId, {
      kind: 'namespace',
      modelName: domain.modelName,
      tableName: undefined,
      entityKind: undefined,
      entityName: undefined,
    });
    const taken = Object.hasOwn(inThisNamespace, viewName)
      ? 'view'
      : Object.hasOwn(readNamedEntry(tablesByNamespace, namespaceId) ?? {}, viewName)
        ? 'table'
        : undefined;
    if (taken !== undefined) {
      throw contractError(
        'CONTRACT.NAME_DUPLICATE',
        `Model "${domain.modelName}" is read from view "${viewName}"${inNamespace(namespaceId)}, which another ${taken} already has as its name. The tables and views of a namespace have different names.`,
        { meta: { kind: 'view', name: viewName, namespaceId } },
      );
    }
    writeNamedEntry(inThisNamespace, viewName, view, { kind: 'view', namespaceId });
  }
  return viewsByNamespace;
}

/** Refuses an optional relation over required fields that has a foreign key, since the key guarantees the related row. */
function assertOptionalRelationsHaveNoForeignKey(contract: Contract<SqlStorage>): void {
  for (const namespace of Object.values(contract.domain.namespaces)) {
    for (const [modelName, model] of Object.entries(namespace.models)) {
      const storage = blindCast<
        SqlTableOrViewModelStorage,
        'the build writes the storage of a table or a view into every model'
      >(model.storage);
      for (const [relationName, relation] of Object.entries(model.relations)) {
        if (
          !isOptionalOverRequiredColumns(contract, storage, relation) ||
          !relationHasForeignKey(contract, storage, relation)
        ) {
          continue;
        }
        throw contractError(
          'CONTRACT.RELATION_INVALID',
          `Relation "${modelName}.${relationName}" is optional but every local field it joins on is required, and its foreign key guarantees the related row. Make the relation required, make a field it joins on optional, or remove the foreign key.`,
          { meta: { modelName, relationName, reason: 'to-one-nullability-mismatch' } },
        );
      }
    }
  }
}

export function buildSqlContractFromDefinition(
  definition: ContractDefinition,
  codecLookup: CodecLookupWithDescriptors,
  dataTypeLookup: DataTypeLookup,
): Contract<SqlStorage> {
  refuseTypesKey(definition, 'buildSqlContractFromDefinition');
  const lookups: TypeLookups<CodecLookupWithDescriptors> = { codecLookup, dataTypeLookup };
  const target = definition.target.targetId;
  const defaultNamespaceId = definition.target.defaultNamespaceId;
  const indexTypeRegistry = indexTypeRegistryOf(
    definition.target,
    Object.values(definition.extensions ?? {}),
  );
  const qualifyColumnType = resolveColumnTypeQualifier(definition.target);
  const databaseTypes = definition.databaseTypes ?? {};
  const targetFamily = 'sql';

  // Build per-namespace registries for `enumType()` handles.
  // All authored enums target the contract's default namespace.
  const domainEnumsByNs: Record<string, Record<string, ContractEnum>> = {};
  const storageValueSetsByNs: Record<string, Record<string, StorageValueSetInput>> = {};
  for (const [enumName, handle] of Object.entries(definition.enums ?? {})) {
    if (enumName !== handle.enumName) {
      throw contractError(
        'CONTRACT.ENUM_INVALID',
        `enum declaration key "${enumName}" must match enumType name "${handle.enumName}". Aliases are not supported.`,
        {
          meta: {
            enumName: handle.enumName,
            declarationKey: enumName,
            reason: 'key-name-mismatch',
          },
        },
      );
    }
    const enumSite: NameSite = { kind: 'enum', namespaceId: defaultNamespaceId };
    const storedMembers = encodeEnumTypeMembers(handle, codecLookup, 'the column');
    writeNamedEntry(
      ensureNamedEntries(domainEnumsByNs, defaultNamespaceId, namespaceNameSite),
      enumName,
      { codecId: handle.codecId, members: storedMembers },
      enumSite,
    );
    writeNamedEntry(
      ensureNamedEntries(storageValueSetsByNs, defaultNamespaceId, namespaceNameSite),
      enumName,
      { kind: 'valueSet', values: storedMembers.map((member) => member.value) },
      enumSite,
    );
  }

  const models = modelsWithoutRestatedBaseFields(definition);
  const modelDescriptionContext = {
    ...modelLookupsOf(definition),
    declaredTables: declaredTableKeys(definition),
    foreignKeyDefaults: definition.foreignKeyDefaults,
    qualifyColumnType,
  };
  const sharedColumns = columnsSingleTableVariantsMap(definition);
  const components = models.map(({ model, joinKeyFields }) => {
    const variantFields = model.fields
      .filter((field) =>
        sharedColumns.has(
          columnKey(modelNamespaceId(model, defaultNamespaceId), model.tableName, field.columnName),
        ),
      )
      .map((field) => field.fieldName);
    const described = withoutJoinKeyExecutionDefaults(
      describeModel(model, modelDescriptionContext),
      model,
      joinKeyFields,
    );
    return withoutDomainFields(described, [
      ...joinKeyFields,
      ...(model.sharesBaseTable === true ? [] : variantFields),
    ]);
  });
  const tableNodes = (definition.tables ?? []).map((table) =>
    describeTableNode(table, modelDescriptionContext),
  );

  // Warnings collect across the whole build (seeded with the definition
  // producer's) and flush once, threshold-batched by code.
  const authoringWarnings: AuthoringWarning[] = [...(definition.warnings ?? [])];
  const collectedColumnEntities: CollectedColumnEntities = {};
  const valueObjects = valueObjectsFromDefinition(definition, defaultNamespaceId);
  const renderCheckExpressions = resolveCheckExpressionRenderer(definition.target);
  const tableLoweringContext: TableLoweringContext = {
    lookups,
    defaultNamespaceId,
    qualifyColumnType,
    renderCheckExpressions,
    storage: storageOf(defaultNamespaceId, valueObjects, storageValueSetsByNs),
    collectedColumnEntities,
    defaultControlPolicy: definition.defaultControlPolicy,
    indexTypeRegistry,
    warnings: authoringWarnings,
  };
  const tablesByNamespace: Record<string, Record<string, StorageTableInput>> = {};
  const modelStorages = components.map((c) => c.storage);
  const tables = mergeTables(modelStorages, tableNodes);
  authoringWarnings.push(...requiredUnmappedColumnWarnings(modelStorages, tables));
  for (const table of tables) {
    writeNamedEntry(
      ensureNamedEntries(tablesByNamespace, table.namespaceId, {
        kind: 'namespace',
        modelName: undefined,
        tableName: table.tableName,
        entityKind: undefined,
        entityName: undefined,
      }),
      table.tableName,
      lowerTable(table, tableLoweringContext),
      { kind: 'table', namespaceId: table.namespaceId },
    );
  }
  assertVariantTablesJoinTheirBase(definition, tablesByNamespace);
  const views = (definition.views ?? []).map((view) =>
    describeView(view, modelDescriptionContext, tableLoweringContext),
  );
  const viewsByNamespace = viewsByNamespaceOf(views, tablesByNamespace);
  const managedCheckRenderer = (table: StorageTableInput) =>
    renderCheckExpressions !== undefined &&
    effectiveControlPolicy(table.control, definition.defaultControlPolicy) === 'managed'
      ? renderCheckExpressions
      : undefined;
  writeDiscriminatorValueSets(
    definition,
    tablesByNamespace,
    storageValueSetsByNs,
    managedCheckRenderer,
  );
  writeVariantRequiredChecks(definition, tablesByNamespace, managedCheckRenderer);

  const executionDefaults: ExecutionMutationDefault[] = components.flatMap(
    (c) => c.domain.executionDefaults,
  );
  const modelsByNamespace: Record<string, Record<string, ContractModel>> = {};
  for (const { domain } of [...components, ...views]) {
    writeNamedEntry(
      ensureNamedEntries(modelsByNamespace, domain.namespaceId, {
        kind: 'namespace',
        modelName: domain.modelName,
        tableName: undefined,
        entityKind: undefined,
        entityName: undefined,
      }),
      domain.modelName,
      domain.model,
      { kind: 'model', namespaceId: domain.namespaceId },
    );
  }
  const roots = buildRoots(components, views);

  // Normalise raw codec-triple inputs to the `kind: 'codec-instance'`
  // discriminator shape before hashing so the storageHash matches the
  // persisted JSON envelope produced from the SqlStorage class instance
  // (which always carries the discriminator). Each entry stores the data type
  // its codec represents.
  const documentTypes: Record<string, StorageTypeInstance> = namedEntriesFrom(
    Object.entries(databaseTypes).map(([name, entry]) => [
      name,
      toStorageTypeInstance({
        codecId: entry.codecId,
        dataType: sqlDataTypeOfCodec(entry.codecId, lookups).id,
        typeParams: entry.typeParams,
      }),
    ]),
    { kind: 'databaseType' },
  );
  const namespaceCoordinateIds = collectStorageNamespaceCoordinateIds(definition);

  const { createNamespace } = definition;
  const entityTypesByDiscriminator = collectEntityTypeDescriptorsByDiscriminator(definition);
  const namespaces: SqlStorageInput['namespaces'] = namedEntriesFrom(
    [...namespaceCoordinateIds].sort().map((id) => {
      const entitiesForNs = mergeColumnAndAttachedEntities(
        id,
        definition.attachedEntities === undefined
          ? undefined
          : readNamedEntry(definition.attachedEntities, id),
        readNamedEntry(collectedColumnEntities, id),
      );
      assertNoManagedEntityKinds(id, entitiesForNs);

      const enumValueSetEntries = readNamedEntry(storageValueSetsByNs, id);
      const packValueSetEntries = deriveEntityValueSets(
        id,
        entitiesForNs,
        entityTypesByDiscriminator,
      );
      const valueSetEntries =
        enumValueSetEntries !== undefined || packValueSetEntries !== undefined
          ? mergeNamespaceValueSets(id, enumValueSetEntries, packValueSetEntries)
          : undefined;

      const nsInput: SqlNamespaceInput = {
        id,
        entries: {
          table: readNamedEntry(tablesByNamespace, id) ?? {},
          ...ifDefined('view', readNamedEntry(viewsByNamespace, id)),
          ...entitiesForNs,
          ...(valueSetEntries !== undefined && Object.keys(valueSetEntries).length > 0
            ? { valueSet: valueSetEntries }
            : {}),
          ...(id === defaultNamespaceId && valueObjects !== undefined
            ? { valueObject: valueObjects }
            : {}),
        },
      };
      return [id, createNamespace(nsInput)];
    }),
    namespaceNameSite,
  );
  const storageWithoutHash = {
    ...(Object.keys(documentTypes).length > 0 ? { types: documentTypes } : {}),
    namespaces:
      defaultNamespaceId === UNBOUND_NAMESPACE_ID
        ? ensureUnboundNamespaceSlot(namespaces, createNamespace)
        : namespaces,
  };
  const storageHash: StorageHashBase<string> = definition.storageHash
    ? coreHash(definition.storageHash)
    : computeStorageHash({
        storage: blindCast<
          Record<string, unknown>,
          'the storage envelope is a plain object of namespaces; hashing reads it as a record'
        >(storageWithoutHash),
        normalizeStorage: normalizeSqlStorage,
      });
  const storage = new SqlStorage({ ...storageWithoutHash, storageHash });

  const extensionNamespaces = definition.extensions
    ? Object.values(definition.extensions).map((pack) => pack.id)
    : undefined;

  const extensions: Record<string, unknown> = namedEntriesFrom(
    Object.entries(definition.extensions ?? {}),
    { kind: 'extensionAlias' },
  );
  if (extensionNamespaces) {
    for (const namespace of extensionNamespaces) {
      if (!Object.hasOwn(extensions, namespace)) {
        extensions[namespace] = {};
      }
    }
  }

  const requiredCapabilities = [...new Set(definition.requiredCapabilities ?? [])].sort(
    compareCodeUnits,
  );
  const profileHash = computeProfileHash({
    requiredCapabilities,
  });

  const executionWithHash = buildExecutionSection({
    defaults: executionDefaults,
  });

  const domainNamespaceIds = new Set(Object.keys(modelsByNamespace));
  if (domainNamespaceIds.size === 0) {
    domainNamespaceIds.add(defaultNamespaceId);
  }
  for (const nsId of Object.keys(domainEnumsByNs)) {
    domainNamespaceIds.add(nsId);
  }
  const domainNamespaces = namedEntriesFrom(
    [...domainNamespaceIds].sort().map((namespaceId) => {
      const modelsInNs = readNamedEntry(modelsByNamespace, namespaceId) ?? {};
      const enumsInNs = readNamedEntry(domainEnumsByNs, namespaceId);
      const namespaceSlice = {
        models: modelsInNs,
        ...(enumsInNs !== undefined && Object.keys(enumsInNs).length > 0
          ? { enum: enumsInNs }
          : {}),
      };
      return [namespaceId, namespaceSlice];
    }),
    namespaceNameSite,
  );

  const contract: Contract<SqlStorage> = {
    target,
    targetFamily,
    ...ifDefined('defaultControlPolicy', definition.defaultControlPolicy),
    domain: { namespaces: domainNamespaces },
    roots,
    storage,
    ...(executionWithHash ? { execution: executionWithHash } : {}),
    extensions,
    requiredCapabilities,
    profileHash,
    meta: {},
  };

  assertOptionalRelationsHaveNoForeignKey(contract);
  assertStorageSemantics(contract, indexTypeRegistry, codecLookup);
  flushAuthoringWarnings(authoringWarnings);

  return contract;
}

/**
 * Aggregate roots, one per model that owns a table or is read from a view, keyed by the bare name of the table or view. When two models in different namespaces map to the same bare name, the bare key would collide, so those entries fall back to a namespace-qualified key. Single-namespace contracts never collide and keep their bare keys.
 */
function buildRoots(
  components: readonly ModelDescription[],
  views: readonly ViewDescription[],
): Record<string, CrossReference> {
  const tableEntries = components.flatMap(({ storage, domain }) =>
    storage.kind === 'ownTable'
      ? [
          {
            tableName: storage.table.tableName,
            modelName: domain.modelName,
            namespaceId: domain.namespaceId,
            ref: crossRef(domain.modelName, domain.namespaceId),
          },
        ]
      : [],
  );
  const rootEntries = [
    ...tableEntries,
    ...views.map(({ viewName, domain }) => ({
      tableName: viewName,
      modelName: domain.modelName,
      namespaceId: domain.namespaceId,
      ref: crossRef(domain.modelName, domain.namespaceId),
    })),
  ];
  const rootTableNameCounts = new Map<string, number>();
  for (const entry of rootEntries) {
    rootTableNameCounts.set(entry.tableName, (rootTableNameCounts.get(entry.tableName) ?? 0) + 1);
  }
  const roots: Record<string, CrossReference> = {};
  for (const entry of rootEntries) {
    const key =
      (rootTableNameCounts.get(entry.tableName) ?? 0) > 1
        ? `${entry.namespaceId}.${entry.tableName}`
        : entry.tableName;
    writeNamedEntry(roots, key, entry.ref, { kind: 'table', namespaceId: entry.namespaceId });
  }
  return roots;
}
