import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';

export function sqlTestStorageWithTables(tables: Record<string, unknown>) {
  return {
    namespaces: {
      [UNBOUND_NAMESPACE_ID]: {
        id: UNBOUND_NAMESPACE_ID,
        tables,
      },
    },
  };
}
