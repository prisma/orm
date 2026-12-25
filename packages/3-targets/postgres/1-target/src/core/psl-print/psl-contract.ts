import {
  type Contract,
  type ContractEnum,
  type ExecutionMutationDefault,
  effectiveControlPolicy,
} from '@internal/contract/types';
import type { SqlPslBuildContext } from '@internal/family-sql/control';
import type { InferredTypeConstructors } from '@internal/family-sql/psl-build';
import { inferredTypeConstructors } from '@internal/family-sql/psl-build';
import type {
  PslDocumentAst,
  PslExtensionBlock,
  PslField,
  PslModel,
  PslNamespace,
} from '@internal/framework-components/psl-ast';
import {
  makePslNamespace,
  makePslNamespaceEntries,
  UNSPECIFIED_PSL_NAMESPACE_ID,
} from '@internal/framework-components/psl-ast';
import {
  type ResolvedColumnValueObject,
  requiredInVariantsByColumn,
  resolveColumnValueObject,
} from '@internal/sql-contract/check-expressions';
import type { ForeignKey, SqlStorage } from '@internal/sql-contract/types';
import { invariant } from '@internal/utils/assertions';
import { DEFAULT_NAMESPACE_ID } from '../namespace-ids';
import { PostgresNativeEnum } from '../postgres-native-enum';
import { SYNTHETIC_SPAN } from '../psl-build/psl-literals';
import {
  discriminatorValueSetOf,
  type IndexedModel,
  indexContractModels,
  isStoredInTable,
  type ModelWithTable,
  type ModelWithView,
  modelCoordinate,
  modelStorageOf,
  modelsByCoordinate,
  sourceOf,
  type VariantInfo,
  variantInfo,
} from './contract-model-index';
import { buildCompositeTypes } from './domain-types';
import {
  buildDomainEnumBlocks,
  buildNativeEnumBlocksForNamespace,
  type NativeEnumEmission,
} from './enum-blocks';
import { buildExtensionBlocks } from './extension-blocks';
import { buildModelAttributes, buildViewModelAttributes, derivedChecks } from './model-attributes';
import {
  refuseContractMeta,
  refuseDuplicateModelNames,
  refuseEnumAndNativeEnumSharingName,
  refuseEnumsOutsideDefaultNamespace,
  refuseModelOwner,
  refuseRegisteredDatabaseTypes,
  refuseRlsWithoutModel,
  refuseUnderivedChecks,
  refuseUnderivedRoots,
  refuseUnderivedValueSets,
  refuseUnderivedVariantLink,
  refuseUnmodelledTablesAndColumns,
  refuseUnprintedEntryKinds,
  refuseUntravelledForeignKeys,
  refuseUnwritableMappedName,
  refuseUnwritableName,
  refuseUnwrittenNamespaces,
} from './refusals';
import {
  buildRelationFields,
  collectRelations,
  foreignKeyFor,
  type ModelRelation,
  relationsByModel,
  resolvePinnedRelations,
} from './relation-fields';
import { buildPolicyBlocks, buildRoleBlocks, rlsEnabledTables } from './row-level-security';
import { buildScalarFields, executionDefaultsByColumn } from './scalar-fields';

/** What building every model needs from the whole contract, computed once. */
interface ContractModels {
  readonly contract: Contract<SqlStorage>;
  readonly context: SqlPslBuildContext;
  readonly inferredConstructors: InferredTypeConstructors;
  readonly models: readonly IndexedModel[];
  readonly byCoordinate: ReadonlyMap<string, IndexedModel>;
  /** How each model stored in a table relates to a base; a model read from a view has none. */
  readonly variants: ReadonlyMap<IndexedModel, VariantInfo | undefined>;
  readonly relationsByModel: ReadonlyMap<string, readonly ModelRelation[]>;
  readonly pinned: ReadonlySet<string>;
  readonly executionDefaults: ReadonlyMap<string, ExecutionMutationDefault>;
  readonly defaultDomainEnums: Readonly<Record<string, ContractEnum>>;
  readonly domainEnumValues: ReadonlyMap<string, readonly unknown[]>;
}

/** The native enums of one namespace, keyed as the contract keys them. */
function nativeEnumsOf(
  namespaceId: string,
  entries: SqlStorage['namespaces'][string]['entries'],
): ReadonlyMap<string, PostgresNativeEnum> {
  const nativeEnums = new Map<string, PostgresNativeEnum>();
  for (const [name, entity] of Object.entries(entries['native_enum'] ?? {})) {
    invariant(
      PostgresNativeEnum.is(entity),
      `"native_enum" entry "${name}" in namespace "${namespaceId}" is not a native enum`,
    );
    nativeEnums.set(name, entity);
  }
  return nativeEnums;
}

/** The value object each column of a table holds, over the fields of every model the table stores. Nullability comes from the column, as in the build: a variant that shares its base table has a nullable column. */
function columnValueObjectsOf(
  contract: Contract<SqlStorage>,
  entries: readonly ModelWithTable[],
  codecLookup: SqlPslBuildContext['codecLookup'],
): ReadonlyMap<string, ResolvedColumnValueObject> {
  const columnValueObjects = new Map<string, ResolvedColumnValueObject>();
  for (const entry of entries) {
    for (const [fieldName, field] of Object.entries(entry.model.fields)) {
      const columnName = entry.storage.fields[fieldName]?.column;
      const column = columnName === undefined ? undefined : entry.table.columns[columnName];
      if (field.type.kind !== 'valueObject' || columnName === undefined || column === undefined) {
        continue;
      }
      columnValueObjects.set(
        columnName,
        resolveColumnValueObject(
          contract.storage,
          {
            reference: field.type,
            nullable: column.nullable,
            many: field.many ?? false,
          },
          codecLookup,
        ),
      );
    }
  }
  return columnValueObjects;
}

/** The value sets the PSL source derives for a namespace from the enum blocks written for it and from its discriminators. */
function derivedValueSetsOf(
  namespaceId: string,
  enums: NativeEnumEmission,
  defaultDomainEnums: Readonly<Record<string, ContractEnum>>,
  namespaceModels: readonly IndexedModel[],
): ReadonlyMap<string, readonly unknown[]> {
  const derived = new Map<string, readonly unknown[]>(enums.derivedValueSets);
  for (const entry of namespaceModels) {
    const valueSet = discriminatorValueSetOf(entry);
    if (valueSet !== undefined) derived.set(valueSet.name, valueSet.values);
  }
  if (namespaceId !== DEFAULT_NAMESPACE_ID) return derived;
  for (const [name, domainEnum] of Object.entries(defaultDomainEnums)) {
    if (derived.has(name)) refuseEnumAndNativeEnumSharingName(namespaceId, name);
    derived.set(
      name,
      domainEnum.members.map((member) => member.value),
    );
  }
  return derived;
}

/** The columns that store the required fields of a model. */
function requiredColumnsOf(entry: ModelWithTable): readonly string[] {
  return Object.entries(entry.model.fields).flatMap(([name, field]) => {
    const column = entry.storage.fields[name]?.column;
    return field.nullable || column === undefined ? [] : [column];
  });
}

/** The fields of one model: its scalar and value object fields, then its relations. */
function buildFields(
  all: ContractModels,
  entry: IndexedModel,
  variant: VariantInfo | undefined,
  enums: NativeEnumEmission,
  travelledForeignKeys: Set<ForeignKey>,
): readonly PslField[] {
  return [
    ...buildScalarFields({
      entry,
      variant,
      enums,
      domainEnums: all.contract.domain.namespaces[entry.namespaceId]?.enum ?? {},
      inferredConstructors: all.inferredConstructors,
      context: all.context,
      executionDefaults: all.executionDefaults,
      defaultDomainEnumNames: new Set(Object.keys(all.defaultDomainEnums)),
    }),
    ...buildRelationFields({
      entry,
      variant,
      relations: all.relationsByModel.get(modelCoordinate(entry.namespaceId, entry.name)) ?? [],
      relationsByModel: all.relationsByModel,
      modelsByCoordinate: all.byCoordinate,
      pinned: all.pinned,
      travelledForeignKeys,
    }),
  ];
}

function buildViewModel(
  all: ContractModels,
  entry: ModelWithView,
  enums: NativeEnumEmission,
): PslModel {
  refuseUnwritableName('model', entry.name);
  refuseModelOwner(entry);
  return {
    kind: 'model',
    name: entry.name,
    fields: buildFields(all, entry, undefined, enums, new Set()),
    attributes: buildViewModelAttributes(entry),
    span: SYNTHETIC_SPAN,
  };
}

/** One model of a namespace that is stored in a table, with its fields and attributes. */
function buildTableModel(
  all: ContractModels,
  entry: ModelWithTable,
  enums: NativeEnumEmission,
  rlsTables: ReadonlySet<string>,
): PslModel {
  const { models, variants, relationsByModel, byCoordinate } = all;
  refuseUnwritableName('model', entry.name);
  refuseModelOwner(entry);
  const variant = variants.get(entry);
  if (variant !== undefined && !variant.singleTable) refuseUnderivedVariantLink(entry, variant);
  const singleTableVariants = models
    .filter(isStoredInTable)
    .filter(
      (other) =>
        other !== entry &&
        variants.get(other)?.singleTable === true &&
        variants.get(other)?.base === entry,
    );
  const travelledForeignKeys = new Set<ForeignKey>();
  const fields = buildFields(all, entry, variant, enums, travelledForeignKeys);
  if (variant?.singleTable !== true) {
    for (const other of singleTableVariants) {
      for (const relation of relationsByModel.get(modelCoordinate(entry.namespaceId, other.name)) ??
        []) {
        const target = byCoordinate.get(relation.targetCoordinate);
        const fk = target === undefined ? undefined : foreignKeyFor(relation, target);
        if (fk !== undefined) travelledForeignKeys.add(fk);
      }
    }
  }
  refuseUntravelledForeignKeys(entry, variant, travelledForeignKeys);
  const discriminatorValueSet = discriminatorValueSetOf(entry);
  const discriminatorColumn =
    entry.model.discriminator === undefined
      ? undefined
      : entry.storage.fields[entry.model.discriminator.field]?.column;
  const checks = derivedChecks({
    table: entry.table,
    tableName: entry.sourceName,
    managed:
      effectiveControlPolicy(entry.table.control, all.contract.defaultControlPolicy) === 'managed',
    memberValueSets:
      discriminatorValueSet === undefined
        ? all.domainEnumValues
        : new Map([
            ...all.domainEnumValues,
            [discriminatorValueSet.name, discriminatorValueSet.values],
          ]),
    columnValueObjects: columnValueObjectsOf(
      all.contract,
      [entry, ...singleTableVariants],
      all.context.codecLookup,
    ),
    requiredInVariants:
      discriminatorColumn === undefined
        ? new Map()
        : requiredInVariantsByColumn(
            discriminatorColumn,
            singleTableVariants.flatMap((other) => {
              const info = variants.get(other);
              return info === undefined
                ? []
                : [{ value: info.value, requiredColumns: requiredColumnsOf(other) }];
            }),
          ),
  });
  if (variant?.singleTable !== true) refuseUnderivedChecks(entry, checks);
  return {
    kind: 'model',
    name: entry.name,
    fields,
    attributes: buildModelAttributes({
      entry,
      variant,
      singleTableVariants,
      derivedChecksByName: checks,
      rlsEnabled: rlsTables.has(entry.sourceName),
    }),
    span: SYNTHETIC_SPAN,
  };
}

/**
 * The namespace block of one storage namespace: its models, value objects, extensions, enum blocks,
 * roles and policies. `undefined` when the namespace holds none of them.
 */
function buildNamespace(
  all: ContractModels,
  namespaceId: string,
  namespace: SqlStorage['namespaces'][string],
): PslNamespace | undefined {
  const { contract, models, variants } = all;
  const valueSets = new Map(
    Object.entries(namespace.entries.valueSet ?? {}).map(([name, valueSet]) => [
      name,
      valueSet.values,
    ]),
  );
  const enums = buildNativeEnumBlocksForNamespace({
    namespaceId,
    nativeEnums: nativeEnumsOf(namespaceId, namespace.entries),
    valueSets,
    columns: models
      .filter((entry) => entry.namespaceId === namespaceId)
      .flatMap((entry) => Object.values(entry.columns)),
  });
  refuseUnderivedValueSets({
    namespaceId,
    actual: valueSets,
    derived: derivedValueSetsOf(
      namespaceId,
      enums,
      all.defaultDomainEnums,
      models.filter((entry) => entry.namespaceId === namespaceId),
    ),
  });

  const compositeTypes = buildCompositeTypes({
    contract,
    namespaceId,
    inferredConstructors: all.inferredConstructors,
    context: all.context,
    enumBlockNames: enums.blockNamesByTypeName,
    domainEnums: all.defaultDomainEnums,
  });
  const rlsTables = rlsEnabledTables(namespaceId, namespace.entries['rls']);
  const namespaceModels = models
    .filter((entry) => entry.namespaceId === namespaceId)
    .map((entry) =>
      isStoredInTable(entry)
        ? buildTableModel(all, entry, enums, rlsTables)
        : buildViewModel(all, entry, enums),
    );
  const modelNameForTable = (tableName: string): string | undefined =>
    models.find(
      (entry) =>
        entry.namespaceId === namespaceId &&
        isStoredInTable(entry) &&
        entry.sourceName === tableName &&
        variants.get(entry)?.singleTable !== true,
    )?.name;
  for (const tableName of rlsTables) {
    if (modelNameForTable(tableName) === undefined) refuseRlsWithoutModel(namespaceId, tableName);
  }
  const blocks: readonly PslExtensionBlock[] = [
    ...buildExtensionBlocks(namespaceId, namespace.entries['extension']),
    ...enums.blocks,
    ...buildRoleBlocks(namespaceId, namespace.entries['role']),
    ...buildPolicyBlocks({
      namespaceId,
      entries: namespace.entries['policy'],
      modelNameForTable,
      rlsTables,
    }),
  ];
  if (namespaceModels.length === 0 && blocks.length === 0 && compositeTypes.length === 0) {
    return undefined;
  }
  refuseUnwritableName('namespace', namespaceId);
  return makePslNamespace({
    kind: 'namespace',
    name: namespaceId,
    entries: makePslNamespaceEntries(namespaceModels, compositeTypes, blocks),
    span: SYNTHETIC_SPAN,
  });
}

function refuseUnwritableSourceNames(contract: Contract<SqlStorage>): void {
  for (const domainNamespace of Object.values(contract.domain.namespaces)) {
    for (const model of Object.values(domainNamespace.models)) {
      const { kind, name } = sourceOf(modelStorageOf(model));
      refuseUnwritableMappedName(kind, name);
    }
  }
}

/**
 * Builds the Prisma 8 PSL document a Postgres contract was, or would have been, authored as: every
 * model with its columns, keys, indexes and relations, every value object and every native enum, in the namespace block that carries it.
 *
 * Read back by the PSL contract source with the same stack, the document yields the contract it was
 * built from. Anything the language cannot carry is refused by name. `contract` must be one the
 * Postgres contract serializer accepted: its structure is asserted, not checked again.
 */
export function buildPostgresPslContract(
  contract: Contract<SqlStorage>,
  context: SqlPslBuildContext,
): PslDocumentAst {
  for (const [namespaceId, { entries }] of Object.entries(contract.storage.namespaces)) {
    refuseUnprintedEntryKinds(namespaceId, entries);
  }
  refuseUnwritableSourceNames(contract);
  const models = indexContractModels(contract);
  refuseDuplicateModelNames(models);
  const byCoordinate = modelsByCoordinate(models);
  const storedInTables = models.filter(isStoredInTable);
  const relations = collectRelations(models);
  const byModel = relationsByModel(relations);
  const defaultDomainEnums = contract.domain.namespaces[DEFAULT_NAMESPACE_ID]?.enum ?? {};
  const all: ContractModels = {
    contract,
    context,
    inferredConstructors: inferredTypeConstructors({
      authoringTypes: context.authoringContributions.type,
      codecLookup: context.codecLookup,
      dataTypeLookup: context.dataTypes.lookup,
    }),
    models,
    byCoordinate,
    variants: new Map(
      storedInTables.map((entry) => [
        entry,
        variantInfo(entry, modelsByCoordinate(storedInTables)),
      ]),
    ),
    relationsByModel: byModel,
    pinned: resolvePinnedRelations(relations, byModel, byCoordinate),
    executionDefaults: executionDefaultsByColumn(contract),
    defaultDomainEnums,
    domainEnumValues: new Map(
      Object.entries(defaultDomainEnums).map(([name, domainEnum]) => [
        name,
        domainEnum.members.map((member) => member.value),
      ]),
    ),
  };

  const namespaces: PslNamespace[] = [];
  refuseEnumsOutsideDefaultNamespace(contract);
  const topLevelEnums = buildDomainEnumBlocks(defaultDomainEnums, context);
  if (topLevelEnums.length > 0) {
    namespaces.push(
      makePslNamespace({
        kind: 'namespace',
        name: UNSPECIFIED_PSL_NAMESPACE_ID,
        entries: makePslNamespaceEntries([], [], topLevelEnums),
        span: SYNTHETIC_SPAN,
      }),
    );
  }
  const writtenStorageNamespaces = new Set<string>();
  for (const [namespaceId, namespace] of Object.entries(contract.storage.namespaces)) {
    const built = buildNamespace(all, namespaceId, namespace);
    if (built === undefined) continue;
    writtenStorageNamespaces.add(namespaceId);
    namespaces.push(built);
  }

  refuseUnmodelledTablesAndColumns(contract, models, all.variants);
  refuseUnwrittenNamespaces({ contract, models, writtenStorageNamespaces });
  refuseContractMeta(contract);
  refuseUnderivedRoots(contract, models, all.variants);
  refuseRegisteredDatabaseTypes(contract);

  return {
    kind: 'document',
    sourceId: '<contract>',
    namespaces,
    span: SYNTHETIC_SPAN,
  };
}
