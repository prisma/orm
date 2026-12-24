import type {
  ContractField,
  ContractModel,
  ExecutionMutationDefault,
} from '@internal/contract/types';
import type { ForeignKeyAuthoringInput } from '@internal/sql-contract/family-wiring';
import { ifDefined } from '@internal/utils/defined';
import {
  type FieldNode,
  isValueObjectMember,
  type ModelNode,
  type ValueObjectFieldNode,
} from './contract-definition';
import { contractError } from './contract-errors';
import { describeColumn } from './describe-column';
import { buildDomainField, valueObjectReference } from './domain-fields';
import { isViewModelNode, modelNamespaceId } from './model-references';
import { lowerRelations } from './model-relations';
import { type NameSite, writeNamedEntry } from './named-entries';
import { type ForeignKeyResolutionContext, resolveForeignKey } from './resolve-foreign-key';
import type { ColumnDescription, ModelStorage } from './storage-description';
import { type ColumnTypeQualifier, resolveColumnDescriptor } from './target-authoring-hooks';

export interface ModelDescriptionContext extends ForeignKeyResolutionContext {
  readonly qualifyColumnType: ColumnTypeQualifier | undefined;
}

type ModelField = FieldNode | ValueObjectFieldNode;

/** The domain a model implies: the domain model, with its field-to-column bridge and relations, and the execution defaults of its fields. */
export interface ModelDomain {
  readonly namespaceId: string;
  readonly modelName: string;
  readonly model: ContractModel;
  readonly executionDefaults: readonly ExecutionMutationDefault[];
}

/** A model converted on its own: the storage it implies and its domain. */
export interface ModelDescription {
  readonly storage: ModelStorage;
  readonly domain: ModelDomain;
}

/** What a model's fields give its domain: the domain fields, the column each is held in, and the field of each column. */
export interface FieldsDescription {
  readonly domainFields: Record<string, ContractField>;
  readonly storageFields: Record<string, { readonly column: string }>;
  readonly columnToField: ReadonlyMap<string, string>;
}

export function describeFields(
  modelName: string,
  fields: readonly ModelField[],
  namespaceId: string,
  context: Pick<ModelDescriptionContext, 'defaultNamespaceId' | 'qualifyColumnType'>,
): FieldsDescription {
  const domainFields: Record<string, ContractField> = {};
  const storageFields: Record<string, { readonly column: string }> = {};
  const fieldSite: NameSite = { kind: 'field', modelName };
  for (const field of fields) {
    writeNamedEntry(storageFields, field.fieldName, { column: field.columnName }, fieldSite);
    writeNamedEntry(
      domainFields,
      field.fieldName,
      buildDomainField(
        isValueObjectMember(field)
          ? field
          : {
              ...field,
              descriptor: resolveColumnDescriptor(
                field.descriptor,
                namespaceId,
                context.qualifyColumnType,
              ),
            },
        context.defaultNamespaceId,
      ),
      fieldSite,
    );
  }
  return {
    domainFields,
    storageFields,
    columnToField: new Map(
      Object.entries(storageFields).map(([field, { column }]) => [column, field]),
    ),
  };
}

function resolvedForeignKeys(
  model: ModelNode,
  context: ForeignKeyResolutionContext,
): readonly ForeignKeyAuthoringInput[] {
  return (model.foreignKeys ?? []).map((fk) =>
    resolveForeignKey(
      fk,
      {
        namespaceId: modelNamespaceId(model, context.defaultNamespaceId),
        tableName: model.tableName,
        owner: { kind: 'model', modelName: model.modelName },
      },
      context,
    ),
  );
}

/** For a single-table variant, the foreign keys of the model that owns its table: a definition may list a key on the variant's columns there. */
function foreignKeysOfTableOwner(
  model: ModelNode,
  context: ForeignKeyResolutionContext,
): readonly ForeignKeyAuthoringInput[] {
  if (model.sharesBaseTable !== true) return [];
  const namespaceId = modelNamespaceId(model, context.defaultNamespaceId);
  for (const candidate of context.modelsByCoordinate.values()) {
    if (
      !isViewModelNode(candidate) &&
      candidate.sharesBaseTable !== true &&
      candidate.tableName === model.tableName &&
      modelNamespaceId(candidate, context.defaultNamespaceId) === namespaceId
    ) {
      return resolvedForeignKeys(candidate, context);
    }
  }
  return [];
}

/**
 * Converts one model into the storage it implies and its domain model. Other models are read only to resolve the references this one makes to them.
 */
export function describeModel(
  model: ModelNode,
  context: ModelDescriptionContext,
): ModelDescription {
  const namespaceId = modelNamespaceId(model, context.defaultNamespaceId);
  const { tableName } = model;

  const { domainFields, storageFields, columnToField } = describeFields(
    model.modelName,
    model.fields,
    namespaceId,
    context,
  );
  const executionDefaults = model.fields.flatMap((field): ExecutionMutationDefault[] => {
    const executionDefault = executionDefaultOf(field);
    return executionDefault === undefined
      ? []
      : [
          {
            ref: { namespace: namespaceId, entry: tableName, field: field.columnName },
            ...ifDefined('onCreate', executionDefault.onCreate),
            ...ifDefined('onUpdate', executionDefault.onUpdate),
          },
        ];
  });

  const foreignKeys = resolvedForeignKeys(model, context);
  const storage = describeModelStorage(model, namespaceId, foreignKeys, context.defaultNamespaceId);

  return {
    storage,
    domain: {
      namespaceId,
      modelName: model.modelName,
      model: {
        storage: { table: tableName, namespaceId, fields: storageFields },
        fields: domainFields,
        relations: lowerRelations(
          model,
          columnToField,
          [...foreignKeys, ...foreignKeysOfTableOwner(model, context)],
          context,
        ),
        ...ifDefined('discriminator', model.discriminator),
        ...ifDefined('variants', model.variants),
        ...ifDefined('base', model.base),
      },
      executionDefaults,
    },
  };
}

/**
 * Single-table-inheritance variants share their base model's table: the variant's columns must already be on that table, and it has no table of its own. That leaves an authored check nowhere to attach, so it is refused here as a backstop; the PSL surface refuses it earlier, at interpretation, with a diagnostic that names the base model.
 */
function describeModelStorage(
  model: ModelNode,
  namespaceId: string,
  foreignKeys: readonly ForeignKeyAuthoringInput[],
  defaultNamespaceId: string,
): ModelStorage {
  const { tableName } = model;
  const columns = model.fields.map((field) =>
    describeFieldColumn(model.modelName, field, defaultNamespaceId),
  );
  if (model.sharesBaseTable) {
    if (model.checks && model.checks.length > 0) {
      throw contractError(
        'CONTRACT.CHECK_ON_STI_VARIANT',
        `Model "${model.modelName}" declares a check constraint but shares its base model's storage table (single-table inheritance) and has no table of its own to declare it on. Declare the check on the base model instead.`,
        { meta: { tableName, modelName: model.modelName } },
      );
    }
    return {
      kind: 'baseTable',
      modelName: model.modelName,
      namespaceId,
      tableName,
      columns,
      uniques: model.uniques ?? [],
      indexes: model.indexes ?? [],
      foreignKeys,
    };
  }
  return {
    kind: 'ownTable',
    modelName: model.modelName,
    table: {
      namespaceId,
      tableName,
      columns,
      control: model.control,
      id: model.id,
      uniques: model.uniques ?? [],
      indexes: model.indexes ?? [],
      checks: model.checks ?? [],
      foreignKeys,
    },
  };
}

export function describeFieldColumn(
  modelName: string,
  field: ModelField,
  defaultNamespaceId: string,
): ColumnDescription {
  const site = { kind: 'field', modelName, fieldName: field.fieldName } as const;
  if (isValueObjectMember(field)) {
    return {
      ...describeColumn(
        {
          columnName: field.columnName,
          descriptor: field.descriptor,
          nullable: field.nullable,
          ...ifDefined('default', field.default),
        },
        site,
      ),
      valueObject: {
        reference: valueObjectReference(field.valueObjectName, defaultNamespaceId),
        many: field.many === true ? { elementNullable: field.elementNullable === true } : false,
      },
    };
  }
  return describeColumn(field, site);
}

function executionDefaultOf(field: ModelField): ModelField['executionDefaults'] | undefined {
  return field.executionDefaults?.onCreate || field.executionDefaults?.onUpdate
    ? field.executionDefaults
    : undefined;
}
