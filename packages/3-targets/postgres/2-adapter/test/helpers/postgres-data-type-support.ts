import type { DataTypeSupport } from '@internal/framework-components/authoring';
import { createDataTypeLookup } from '@internal/framework-components/codec';
import { sqlExpressionRegistration } from '@internal/sql-contract/family-wiring';
import { postgresDataTypes } from '@internal/target-postgres/data-types';
import { postgresDataTypeEntries } from '@internal/target-postgres/test';

/** The data types a Postgres stack registers: the SQL family's `sql/expression` first, then the target's. */
export const postgresDataTypeSupport: DataTypeSupport = {
  entries: {
    ...sqlExpressionRegistration.authoring.dataTypes,
    ...postgresDataTypeEntries(),
  },
  lookup: createDataTypeLookup([...sqlExpressionRegistration.dataTypes, ...postgresDataTypes]),
  dataTypeOfCodec: () => undefined,
};
