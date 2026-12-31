import { ColumnRef, InsertAst } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import {
  resolveConflictTargetWhere,
  resolveInsertConflictColumns,
} from '../src/collection-contract';
import { createCollectionTables } from '../src/collection-tables';
import { insertAst, upsertAst } from '../src/mutation-statements';
import { createCollectionFor, createReturningCollectionFor } from './collection-fixtures';
import softDeleteJson from './fixtures/soft-delete/generated/contract.json' with { type: 'json' };
import { deserializeTestContract, type MockRuntime } from './helpers';
import { generatedContext } from './statement-graph/generated-keys-contract';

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
    message: `conflictOn of ${action} on model "${model}" names (${conflictOn.join(', ')}), which is not the primary key, a unique constraint or a unique index of the model. Name the fields of exactly one of its keys: ${keys}.`,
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

  it('refuses a list whose elements are not field names, even ones that print as a key', () => {
    const contract = deserializeTestContract(softDeleteJson);
    const resolve = (conflictOn: unknown) =>
      resolveInsertConflictColumns(contract, 'public', 'Seat', 'upsert()', conflictOn, 'update');
    const refusal = (element: string) =>
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: `upsert() on model "Seat" takes conflictOn as a list of the field names of one unique key, such as ['email'], but element 0 is ${element}. The keys of the model: ['id'], ['row', 'number'], ['venue'].`,
        meta: { action: 'upsert()', model: 'Seat', problem: 'conflict-on-not-a-list', index: 0 },
      });

    expect(() => resolve([['id']])).toThrow(refusal('an object'));
    expect(() => resolve([{ toString: () => 'id' }])).toThrow(refusal('an object'));
    expect(() => resolve([1])).toThrow(refusal('a number'));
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

  it('accepts a declared unique index over plain columns and a partial one, and refuses an expression one and a plain index', () => {
    const contract = deserializeTestContract(softDeleteJson);
    const resolve = (conflictOn: readonly string[]) =>
      resolveInsertConflictColumns(contract, 'public', 'Seat', 'createAll()', conflictOn, 'skip');
    const keys = "['id'], ['row', 'number'], ['venue']";

    expect(resolve(['number', 'row'])).toEqual(['number', 'row']);
    expect(resolve(['venue'])).toEqual(['venue']);
    expect(resolveConflictTargetWhere(contract, 'public', 'seats', ['venue'])).toBe('venue > 0');
    expect(
      resolveConflictTargetWhere(contract, 'public', 'seats', ['row', 'number']),
    ).toBeUndefined();
    expect(() => resolve(['code'])).toThrow(notAKey('createAll()', 'Seat', ['code'], keys));
    expect(() => resolve(['label'])).toThrow(notAKey('createAll()', 'Seat', ['label'], keys));
  });

  it('writes a partial unique index predicate into insert and upsert conflict targets', () => {
    const { contract } = generatedContext;
    const { root } = createCollectionTables(contract, 'public', 'PartlyCodedCounter');
    const skip = insertAst(contract, root, [{ slug: 'a', code: 'x' }], { columns: ['code'] });
    const upsert = upsertAst(contract, root, { slug: 'a', code: 'x' }, ['code'], undefined);

    expect(skip.onConflict?.where).toBe("(code <> '')");
    expect(upsert.onConflict?.where).toBe("(code <> '')");
  });

  it('refuses a key field named twice, which the type lets through', () => {
    const contract = deserializeTestContract(softDeleteJson);

    expect(() =>
      resolveInsertConflictColumns(
        contract,
        'public',
        'Seat',
        'upsert()',
        ['row', 'row'],
        'update',
      ),
    ).toThrow(notAKey('upsert()', 'Seat', ['row', 'row'], "['id'], ['row', 'number'], ['venue']"));
  });
});
