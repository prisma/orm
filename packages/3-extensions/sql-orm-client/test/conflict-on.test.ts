import { ColumnRef, InsertAst } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { createCollectionFor, createReturningCollectionFor } from './collection-fixtures';
import type { MockRuntime } from './helpers';

function lastInsertAst(runtime: MockRuntime): InsertAst {
  const ast = (runtime.executions.at(-1)?.plan as { ast: unknown } | undefined)?.ast;
  if (!(ast instanceof InsertAst)) throw new Error('the last execution is not an insert');
  return ast;
}

const role = { userId: 1, roleId: 'r1', level: 1 };
const roleRow = { user_id: 1, role_id: 'r1', level: 1 };
const ada = { id: 1, name: 'Ada', email: 'ada@example.com' };

function notAKey(action: string, model: string, conflictOn: readonly string[], keys: string) {
  return expect.objectContaining({
    code: 'ORM.ARGUMENT_INVALID',
    message: `conflictOn of ${action} on model "${model}" names (${conflictOn.join(', ')}), which is not the primary key or a unique key of the model. Name the fields of exactly one of its keys: ${keys}.`,
  });
}

describe('conflictOn', () => {
  it('upsert() uses the key columns in the order given, whichever order that is', async () => {
    const { collection, runtime } = createReturningCollectionFor('UserRole');
    runtime.setNextResults([[roleRow]]);

    await collection.upsert({
      create: role,
      update: { level: 2 },
      conflictOn: ['roleId', 'userId'],
    });

    expect(lastInsertAst(runtime).onConflict?.columns).toEqual([
      ColumnRef.of('user_roles', 'role_id'),
      ColumnRef.of('user_roles', 'user_id'),
    ]);
  });

  it('upsert() refuses a list that is not one key, naming the keys of the model, and runs nothing', async () => {
    const { collection, runtime } = createReturningCollectionFor('UserRole');

    await expect(
      collection.upsert({ create: role, update: {}, conflictOn: ['userId'] as never }),
    ).rejects.toThrow(notAKey('upsert()', 'UserRole', ['userId'], "['userId', 'roleId']"));
    expect(runtime.executions).toEqual([]);
  });

  it('upsert() refuses the object form, which named values it never read', async () => {
    const { collection } = createReturningCollectionFor('User');

    await expect(
      collection.upsert({
        create: ada,
        update: {},
        conflictOn: { email: 'ada@example.com' } as never,
      }),
    ).rejects.toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message:
          "upsert() on model \"User\" takes conflictOn as a list of the field names of one unique key, such as ['email'], not an object. The keys of the model: ['id'], ['email'].",
      }),
    );
  });

  it('createAll() uses the key columns of the list', async () => {
    const { collection, runtime } = createReturningCollectionFor('UserRole');
    runtime.setNextResults([[roleRow]]);

    await collection
      .createAll([role], { onConflict: 'skip', conflictOn: ['userId', 'roleId'] })
      .toArray();

    expect(lastInsertAst(runtime).onConflict?.columns).toEqual([
      ColumnRef.of('user_roles', 'user_id'),
      ColumnRef.of('user_roles', 'role_id'),
    ]);
  });

  it('createAll() refuses a field that is not a key, and runs nothing', () => {
    const { collection, runtime } = createReturningCollectionFor('User');

    expect(() =>
      collection.createAll([ada], { onConflict: 'skip', conflictOn: ['name'] as never }),
    ).toThrow(notAKey('createAll()', 'User', ['name'], "['id'], ['email']"));
    expect(runtime.executions).toEqual([]);
  });

  it('createAndCount() refuses two keys named at once', async () => {
    const { collection, runtime } = createCollectionFor('User');

    await expect(
      collection.createAndCount([ada], {
        onConflict: 'skip',
        conflictOn: ['id', 'email'] as never,
      }),
    ).rejects.toThrow(notAKey('createAndCount()', 'User', ['id', 'email'], "['id'], ['email']"));
    expect(runtime.executions).toEqual([]);
  });
});
