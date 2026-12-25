import postgresAdapter from '@internal/adapter-postgres/runtime';
import { Collection } from '@internal/sql-orm-client';
import { createExecutionContext, createSqlExecutionStack } from '@internal/sql-runtime';
import postgresTarget, { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import type { Contract } from './fixtures/polymorphism-shared-table/generated/contract';
import contractJson from './fixtures/polymorphism-shared-table/generated/contract.json' with {
  type: 'json',
};
import { timeouts, withPushedContractRuntime } from './integration-helpers';

const contract = new PostgresContractSerializer().deserializeContract<Contract>(contractJson);
const context = createExecutionContext({
  contract,
  stack: createSqlExecutionStack({ target: postgresTarget, adapter: postgresAdapter }),
});

describe('integration/polymorphism-shared-table', () => {
  it(
    "updateFirst() by primary key stores the variant's own relation beside a scalar field, when every variant shares the base table",
    async () => {
      await withPushedContractRuntime(contract, async (runtime) => {
        await runtime.query('insert into teams (id) values (2)');
        await runtime.query("insert into members (id, name, kind) values (1, 'Ada', 'staff')");
        const staff = new Collection({ runtime, context }, 'Member', { namespaceId: 'public' })
          .variant('staff')
          .where({ id: 1 })
          .select('id', 'name', 'teamId');

        const returned = await staff.updateFirst({
          name: 'Grace',
          team: (team) => team.connect({ id: 2 }),
        });

        expect({
          returned,
          stored: await runtime.query('select id, name, team_id from members'),
        }).toEqual({
          returned: { id: 1, name: 'Grace', teamId: 2 },
          stored: [{ id: 1, name: 'Grace', team_id: 2 }],
        });
      });
    },
    timeouts.spinUpPpgDev,
  );
});
