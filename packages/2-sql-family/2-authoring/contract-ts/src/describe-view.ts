import { type StorageColumn, StorageView } from '@internal/sql-contract/types';
import type { ViewFieldNode, ViewNode, ViewValueObjectFieldNode } from './contract-definition';
import { contractError } from './contract-errors';
import {
  describeFieldColumn,
  describeFields,
  type ModelDescriptionContext,
  type ModelDomain,
} from './describe-model';
import { type ColumnLoweringContext, lowerColumn } from './lower-column';
import { modelNamespaceId } from './model-references';
import { lowerRelations } from './model-relations';
import { writeNamedEntry } from './named-entries';

/** Everything a view may state. A property left out of these lists is refused, so a new one is refused until someone adds it here. */
const viewProperties: Readonly<Record<keyof ViewNode, true>> = {
  modelName: true,
  viewName: true,
  namespaceId: true,
  fields: true,
  uniqueKeys: true,
  relations: true,
  control: true,
};
const viewFieldProperties: Readonly<
  Record<keyof ViewFieldNode | keyof ViewValueObjectFieldNode, true>
> = {
  fieldName: true,
  columnName: true,
  descriptor: true,
  nullable: true,
  many: true,
  elementNullable: true,
  enumTypeHandle: true,
  valueObjectName: true,
};

function propertyNotIn(
  allowed: Readonly<Record<string, true>>,
  stated: object,
): string | undefined {
  return Object.entries(stated).find(
    ([key, value]) => value !== undefined && !Object.hasOwn(allowed, key),
  )?.[0];
}

function refuseOnView(view: ViewNode, subject: string, property: string, why: string): never {
  throw contractError(
    'CONTRACT.ARGUMENT_INVALID',
    `${subject} states "${property}", but model "${view.modelName}" is read from view "${view.viewName}". ${why}`,
    {
      meta: {
        modelName: view.modelName,
        view: view.viewName,
        property,
        reason: 'not-allowed-on-view',
      },
    },
  );
}

function assertOnlyWhatAViewMayState(view: ViewNode): void {
  const property = propertyNotIn(viewProperties, view);
  if (property !== undefined) {
    refuseOnView(
      view,
      `Model "${view.modelName}"`,
      property,
      property === 'id'
        ? 'A view has no primary key; name the columns that identify a row in uniqueKeys.'
        : 'A view states nothing Prisma would create, enforce or write.',
    );
  }
  for (const field of view.fields) {
    const fieldProperty = propertyNotIn(viewFieldProperties, field);
    if (fieldProperty === undefined) continue;
    refuseOnView(
      view,
      `Field "${view.modelName}.${field.fieldName}"`,
      fieldProperty,
      'A view states nothing Prisma would create, enforce or write.',
    );
  }
  if (view.control !== undefined && view.control !== 'external' && view.control !== 'observed') {
    throw contractError(
      'CONTRACT.ARGUMENT_INVALID',
      `Model "${view.modelName}" gives view "${view.viewName}" the control policy "${view.control}". Prisma never creates or changes a view, so its policy is "external" or "observed".`,
      {
        meta: {
          modelName: view.modelName,
          view: view.viewName,
          control: view.control,
          reason: 'control-not-allowed-on-view',
        },
      },
    );
  }
}

export interface ViewDescription {
  readonly namespaceId: string;
  readonly viewName: string;
  readonly view: StorageView;
  readonly domain: ModelDomain;
}

/** Converts a model read from a view into the view's storage entry and its domain model. */
export function describeView(
  view: ViewNode,
  context: ModelDescriptionContext,
  columnContext: ColumnLoweringContext,
): ViewDescription {
  assertOnlyWhatAViewMayState(view);
  const { modelName, viewName } = view;
  const namespaceId = modelNamespaceId(view, context.defaultNamespaceId);
  const { domainFields, storageFields, columnToField } = describeFields(
    modelName,
    view.fields,
    namespaceId,
    context,
  );

  const columns: Record<string, StorageColumn> = {};
  for (const field of view.fields) {
    const { column } = lowerColumn(
      describeFieldColumn(modelName, field, context.defaultNamespaceId),
      { namespaceId, tableName: viewName, derivesChecks: false },
      columnContext,
    );
    if (Object.hasOwn(columns, field.columnName)) {
      throw contractError(
        'CONTRACT.NAME_DUPLICATE',
        `Field "${modelName}.${field.fieldName}" maps column "${field.columnName}" of view "${viewName}", which another field of the model already maps.`,
        { meta: { kind: 'column', name: field.columnName, view: viewName, namespaceId } },
      );
    }
    writeNamedEntry(columns, field.columnName, column, { kind: 'viewColumn', viewName });
  }

  return {
    namespaceId,
    viewName,
    view: new StorageView({
      columns,
      control: view.control ?? 'external',
      ...(view.uniqueKeys === undefined ? {} : { uniqueKeys: view.uniqueKeys }),
    }),
    domain: {
      namespaceId,
      modelName,
      model: {
        storage: { view: viewName, namespaceId, fields: storageFields },
        fields: domainFields,
        relations: lowerRelations(view, columnToField, [], context),
      },
      executionDefaults: [],
    },
  };
}
