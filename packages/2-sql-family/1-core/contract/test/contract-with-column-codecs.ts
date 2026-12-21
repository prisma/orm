import type { Contract, ContractModel, StorageBase } from '@internal/contract/types';
import { createContract as createAnyContract } from '@repo/test-utils';
import type { SqlModelStorage, SqlStorage, StorageTable } from '../src/types';

/**
 * `createContract` for tests whose models come from `model()` in `src/factories.ts`, which gives a field no codec of its own: each scalar field gets the codec and type parameters of the column it maps, as an emitted contract has.
 */
export function createContract<TStorage extends StorageBase = StorageBase>(
  overrides: Parameters<typeof createAnyContract<TStorage>>[0] = {},
): Contract<TStorage> {
  const contract = createAnyContract<TStorage>(overrides);
  const sqlContract = contract as unknown as Contract<SqlStorage>;
  const namespaces = Object.fromEntries(
    Object.entries(contract.domain.namespaces).map(([namespaceId, namespace]) => [
      namespaceId,
      {
        ...namespace,
        models: Object.fromEntries(
          Object.entries(namespace.models).map(([name, model]) => [
            name,
            withColumnCodecs(sqlContract, model),
          ]),
        ),
      },
    ]),
  );
  return { ...contract, domain: { ...contract.domain, namespaces } };
}

function withColumnCodecs(contract: Contract<SqlStorage>, model: ContractModel): ContractModel {
  const storage = model.storage as SqlModelStorage;
  const table = contract.storage.namespaces[storage.namespaceId]?.entries.table?.[storage.table] as
    | StorageTable
    | undefined;
  const fields = Object.fromEntries(
    Object.entries(model.fields).map(([name, field]) => {
      const columnName = storage.fields[name]?.column;
      const column = columnName === undefined ? undefined : table?.columns[columnName];
      if (column === undefined || field.type.kind !== 'scalar') return [name, field];
      return [
        name,
        {
          ...field,
          type: {
            kind: 'scalar',
            codecId: column.codecId,
            ...(column.typeParams !== undefined ? { typeParams: column.typeParams } : {}),
          },
        },
      ];
    }),
  );
  return { ...model, fields };
}
