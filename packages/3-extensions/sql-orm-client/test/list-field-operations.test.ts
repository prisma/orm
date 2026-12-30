import { createSqlOperationRegistry } from '@internal/sql-operations/test';
import { createFunctions } from '@internal/sql-relational-core/functions';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import { createCollectionTables } from '../src/collection-tables';
import { createModelAccessor } from '../src/model-accessor';
import type { Contract } from './fixtures/soft-delete/generated/contract';
import contractJson from './fixtures/soft-delete/generated/contract.json' with { type: 'json' };
import { buildTestContextFromContract } from './helpers';

const contract = new PostgresContractSerializer().deserializeContract<Contract>(contractJson);
const base = buildTestContextFromContract(contract);

describe('fns.<name> on an ORM list field', () => {
  it('calls the operation for list fields, not the one for the element codec', () => {
    const registry = createSqlOperationRegistry();
    registry.register(
      'size',
      { self: { codecId: 'pg/text@1' }, impl: () => 'element' as never },
      'postgres',
    );
    registry.register('size', { self: { many: true }, impl: () => 'list' as never }, 'acme');
    const queryOperations = registry.settle(base.codecDescriptors.values(), 'postgres');
    const context = { ...base, queryOperations };
    const tag = createModelAccessor(
      context,
      'public',
      'Tag',
      createCollectionTables(contract, 'public', 'Tag'),
    ) as unknown as Record<string, unknown>;
    const size = Reflect.get(
      createFunctions(queryOperations, { inferCodec: () => 'pg/text@1' }, 'pg/bool@1'),
      'size',
    ) as (first: unknown) => unknown;

    expect([size(tag['labels']), size(tag['name'])]).toEqual(['list', 'element']);
  });
});
