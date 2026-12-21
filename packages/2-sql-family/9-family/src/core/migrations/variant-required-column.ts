import { asNamespaceId, type ContractWithDomain } from '@internal/contract/types';
import type { FieldCoordinate } from '@internal/framework-components/control';
import { isSqlModelStorage } from './model-storage';
import type { VariantRows } from './required-column';

/**
 * A column of a base table that variants sharing the table store a required field in: the rows it
 * is required in, and the fields that require it.
 */
export interface VariantRequiredColumn {
  readonly rows: VariantRows;
  readonly fields: readonly FieldCoordinate[];
}

/**
 * The variants of a base stored in `table` of storage namespace `namespaceId` that share the table
 * and store a required field in `column`, or undefined when none does.
 */
export function variantRequiredColumn(
  contract: ContractWithDomain,
  namespaceId: string,
  table: string,
  column: string,
): VariantRequiredColumn | undefined {
  const { namespaces } = contract.domain;
  for (const domainNamespace of Object.values(namespaces)) {
    for (const base of Object.values(domainNamespace.models)) {
      const { discriminator, variants, storage } = base;
      if (discriminator === undefined || variants === undefined) continue;
      if (!isSqlModelStorage(storage)) continue;
      if (storage.namespaceId !== namespaceId || storage.table !== table) continue;
      const discriminatorColumn = storage.fields[discriminator.field]?.column;
      if (discriminatorColumn === undefined) continue;
      const requiring = Object.entries(variants).flatMap(([value, reference]) => {
        const variant = namespaces[reference.namespace]?.models[reference.model];
        if (variant === undefined || !isSqlModelStorage(variant.storage)) return [];
        if (variant.storage.namespaceId !== namespaceId || variant.storage.table !== table) {
          return [];
        }
        return Object.entries(variant.storage.fields).flatMap(([field, stored]) =>
          stored.column === column && variant.fields[field]?.nullable === false
            ? [
                {
                  value,
                  field: {
                    namespaceId: asNamespaceId(reference.namespace),
                    model: reference.model,
                    field,
                  },
                },
              ]
            : [],
        );
      });
      if (requiring.length === 0) continue;
      return {
        rows: {
          discriminator: discriminatorColumn,
          values: [...new Set(requiring.map(({ value }) => value))].sort(),
        },
        fields: requiring.map(({ field }) => field),
      };
    }
  }
  return undefined;
}
