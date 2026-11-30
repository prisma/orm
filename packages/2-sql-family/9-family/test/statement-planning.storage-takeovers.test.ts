import { asNamespaceId } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { planStatements } from '../src/core/migrations/statement-planning';
import {
  ALL_CLASSES,
  contractOf,
  fakeTarget,
  planned,
  renameField,
  renameModel,
} from './statement-fixtures';

const app = asNamespaceId('app');

function plan(
  origin: ReturnType<typeof contractOf>,
  destination: ReturnType<typeof contractOf>,
  target: ReturnType<typeof fakeTarget>,
  statements: Parameters<typeof planStatements>[0]['statements'] = [],
) {
  return planStatements({
    policy: ALL_CLASSES,
    statements,
    fromContract: origin,
    contract: destination,
    target,
  });
}

describe('planStatements, a new field stored in the column of a field the change removes', () => {
  const origin = contractOf({ User: { table: 'users', fields: { id: 'id', nick: 'n' } } });
  const destination = contractOf({ User: { table: 'users', fields: { id: 'id', alias: 'n' } } });

  it('moves the column out of the way, so the diff drops it and adds the new field a column of its own', () => {
    const result = plan(
      origin,
      destination,
      fakeTarget(['app.users'], { 'app.users': ['id', 'n'] }),
    );
    expect(planned(result)).toEqual({
      calls: ['column app.users.n -> prisma_deleted_n'],
      tableRenames: [],
      columnRenames: [],
      alreadyRenamedTables: [],
      plannedStatements: [],
    });
    expect(
      result.ok &&
        result.value.origins.originColumn(
          { namespaceId: 'app', table: 'users' },
          'prisma_deleted_n',
        ),
    ).toBe('n');
  });

  it('plans nothing for it when a rename statement pairs the two fields', () => {
    const statement = renameField('User', 'nick', 'alias');
    expect(
      planned(
        plan(origin, destination, fakeTarget(['app.users'], { 'app.users': ['id', 'n'] }), [
          statement,
        ]),
      ),
    ).toEqual({
      calls: [],
      tableRenames: [],
      columnRenames: [],
      alreadyRenamedTables: [],
      plannedStatements: [{ statement, operations: { kind: 'planned', operationIndexes: [] } }],
    });
  });

  it('picks a name the table does not use in either contract', () => {
    expect(
      planned(
        plan(
          contractOf({
            User: { table: 'users', fields: { id: 'id', nick: 'n', old: 'prisma_deleted_n' } },
          }),
          contractOf({
            User: { table: 'users', fields: { id: 'id', alias: 'n', old: 'prisma_deleted_n' } },
          }),
          fakeTarget(['app.users'], { 'app.users': ['id', 'n', 'prisma_deleted_n'] }),
        ),
      ).calls,
    ).toEqual(['column app.users.n -> prisma_deleted_n_']);
  });

  it('plans nothing for a column the database does not have', () => {
    expect(
      planned(plan(origin, destination, fakeTarget(['app.users'], { 'app.users': ['id'] }))).calls,
    ).toEqual([]);
  });

  it('plans nothing when the destination stores no new field in the column', () => {
    expect(
      planned(
        plan(
          origin,
          contractOf({ User: { table: 'users', fields: { id: 'id' } } }),
          fakeTarget(['app.users'], { 'app.users': ['id', 'n'] }),
        ),
      ).calls,
    ).toEqual([]);
  });
});

describe('StorageRenames.modelTakeovers', () => {
  function takeovers(
    origin: ReturnType<typeof contractOf>,
    destination: ReturnType<typeof contractOf>,
    statements: Parameters<typeof planStatements>[0]['statements'] = [],
  ) {
    const result = plan(origin, destination, fakeTarget(['app.accounts']), statements);
    if (!result.ok) throw new Error(result.failure.summary);
    return result.value.storageRenames?.modelTakeovers();
  }

  it('lists a removed model whose table the destination keeps for a new model', () => {
    expect(
      takeovers(
        contractOf({ Account: { table: 'accounts', fields: { id: 'id' } } }),
        contractOf({ Person: { table: 'accounts', fields: { id: 'id' } } }),
      ),
    ).toEqual([
      { model: { namespaceId: app, model: 'Account' }, namespaceId: 'app', table: 'accounts' },
    ]);
  });

  it('lists none when a rename statement pairs the two models', () => {
    expect(
      takeovers(
        contractOf({ Account: { table: 'accounts', fields: { id: 'id' } } }),
        contractOf({ Person: { table: 'accounts', fields: { id: 'id' } } }),
        [renameModel('Account', 'Person')],
      ),
    ).toEqual([]);
  });

  it('lists none when the destination stores no model in the table', () => {
    expect(
      takeovers(
        contractOf({ Account: { table: 'accounts', fields: { id: 'id' } } }),
        contractOf({ Person: { table: 'people', fields: { id: 'id' } } }),
      ),
    ).toEqual([]);
  });

  it('lists none when a model that keeps its name is stored in the table too', () => {
    expect(
      takeovers(
        contractOf({
          Task: { table: 'accounts', fields: { id: 'id', type: 'type' } },
          Bug: { table: 'accounts', base: 'Task', fields: { id: 'id' } },
        }),
        contractOf({
          Task: { table: 'accounts', fields: { id: 'id', type: 'type' } },
          Defect: { table: 'accounts', base: 'Task', fields: { id: 'id' } },
        }),
      ),
    ).toEqual([]);
  });
});
