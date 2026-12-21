import { asNamespaceId, type ContractWithDomain } from '@internal/contract/types';
import type { MigrationSubject } from '@internal/framework-components/control';
import { isSqlModelStorage } from './model-storage';

/**
 * The field of `contract` that stores `column` of `table`, or undefined when no field stores it or
 * tables of two storage namespaces share the table's name. Several models can store a column of a
 * table their variants share: the base's field is named, or, given the discriminator value of the
 * rows in question, the field of the variant stored under it.
 */
export function fieldOfColumn(
  contract: ContractWithDomain,
  table: string,
  column: string,
  variantValue?: string,
): MigrationSubject | undefined {
  const fields = Object.entries(contract.domain.namespaces).flatMap(([namespaceId, namespace]) =>
    Object.entries(namespace.models).flatMap(([model, definition]) => {
      const { storage } = definition;
      if (!isSqlModelStorage(storage) || storage.table !== table) return [];
      const field = Object.entries(storage.fields).find(([, stored]) => stored.column === column);
      if (field === undefined) return [];
      const base =
        definition.base === undefined
          ? undefined
          : contract.domain.namespaces[definition.base.namespace]?.models[definition.base.model];
      const reference = variantValue === undefined ? undefined : base?.variants?.[variantValue];
      return [
        {
          storageNamespace: storage.namespaceId,
          isRoot: definition.base === undefined,
          isVariantOfValue: reference?.model === model && reference.namespace === namespaceId,
          subject: {
            kind: 'field' as const,
            namespaceId: asNamespaceId(namespaceId),
            model,
            field: field[0],
          },
        },
      ];
    }),
  );
  if (new Set(fields.map(({ storageNamespace }) => storageNamespace)).size !== 1) return undefined;
  return (
    fields.find(({ isVariantOfValue }) => isVariantOfValue) ??
    fields.find(({ isRoot }) => isRoot) ??
    fields[0]
  )?.subject;
}
