import type { Contract } from '@internal/contract/types';
import { crossRef } from '@internal/contract/types';
import { assembleDataTypes } from '@internal/framework-components/codec';
import type { SqlStorage } from '@internal/sql-contract/types';
import {
  buildSqlContractFromDefinition,
  type ModelNode,
} from '@internal/sql-contract-ts/contract-builder';
import { assemblePostgresCodecRegistryWithBuiltins } from '@internal/target-postgres/codecs';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { statedCapabilities, withCapabilities } from '../helpers';

const int4 = { codecId: 'pg/int4@1' } as const;
const text = { codecId: 'pg/text@1' } as const;
const teamId = { fieldName: 'teamId', columnName: 'team_id', descriptor: int4, nullable: true };

const models: readonly ModelNode[] = [
  {
    modelName: 'Team',
    tableName: 'teams',
    namespaceId: 'public',
    fields: [{ fieldName: 'id', columnName: 'id', descriptor: int4, nullable: false }],
    id: { columns: ['id'] },
  },
  {
    modelName: 'Member',
    tableName: 'members',
    namespaceId: 'public',
    fields: [
      { fieldName: 'id', columnName: 'id', descriptor: int4, nullable: false },
      { fieldName: 'name', columnName: 'name', descriptor: text, nullable: false },
      { fieldName: 'kind', columnName: 'kind', descriptor: text, nullable: false },
      teamId,
    ],
    id: { columns: ['id'] },
    discriminator: { field: 'kind' },
    variants: { staff: crossRef('Staff', 'public'), guest: crossRef('Guest', 'public') },
  },
  {
    modelName: 'Staff',
    tableName: 'members',
    namespaceId: 'public',
    sharesBaseTable: true,
    base: crossRef('Member', 'public'),
    fields: [teamId],
    relations: [
      {
        fieldName: 'team',
        toModel: 'Team',
        toTable: 'teams',
        cardinality: 'N:1',
        nullable: true,
        on: {
          parentTable: 'members',
          parentColumns: ['team_id'],
          childTable: 'teams',
          childColumns: ['id'],
        },
      },
    ],
  },
  {
    modelName: 'Guest',
    tableName: 'members',
    namespaceId: 'public',
    sharesBaseTable: true,
    base: crossRef('Member', 'public'),
    fields: [],
  },
];

/** `Member`, whose variants are all stored in its own table; `Staff` has a relation of its own. */
export function sharedTableVariantsContract(): Contract<SqlStorage> {
  const dataTypeLookup = assembleDataTypes([postgresPack]).lookup;
  const contract = buildSqlContractFromDefinition(
    { warnings: undefined, target: postgresPack, createNamespace: postgresCreateNamespace, models },
    assemblePostgresCodecRegistryWithBuiltins([], dataTypeLookup),
    dataTypeLookup,
  );
  return withCapabilities(contract, statedCapabilities.returning);
}
