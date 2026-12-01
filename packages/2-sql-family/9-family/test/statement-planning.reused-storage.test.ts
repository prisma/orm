import { asNamespaceId } from '@internal/contract/types';
import { createDataTypeLookup } from '@internal/framework-components/codec';
import type {
  MigrationOperationClass,
  OpFactoryCall,
} from '@internal/framework-components/control';
import { describe, expect, it } from 'vitest';
import {
  type ColumnDependents,
  planStatements,
  type StatementOwnership,
} from '../src/core/migrations/statement-planning';
import type { ReusedTable } from '../src/core/migrations/storage-renames';
import { planStoredRewrites } from '../src/core/migrations/stored-rewrites';
import { testCodecLookup } from './enum-entity-fixtures';
import {
  ALL_CLASSES,
  contractOf,
  fakeTarget,
  type ModelSpec,
  planned,
  rejection,
  renameField,
  renameModel,
} from './statement-fixtures';

const app = asNamespaceId('app');

function plan(
  origin: ReturnType<typeof contractOf>,
  destination: ReturnType<typeof contractOf>,
  target: ReturnType<typeof fakeTarget>,
  statements: Parameters<typeof planStatements>[0]['statements'] = [],
  policy: Parameters<typeof planStatements>[0]['policy'] = ALL_CLASSES,
) {
  return planStatements({
    policy,
    statements,
    fromContract: origin,
    contract: destination,
    target,
  });
}

describe('planStatements, a new field stored in the column of a field the change removes', () => {
  const origin = contractOf({ User: { table: 'users', fields: { id: 'id', nick: 'n' } } });
  const destination = contractOf({ User: { table: 'users', fields: { id: 'id', alias: 'n' } } });

  it('drops the column, so the diff adds the new field a column of its own', () => {
    const result = plan(
      origin,
      destination,
      fakeTarget(['app.users'], { 'app.users': ['id', 'n'] }),
    );
    expect(planned(result)).toEqual({
      calls: ['drop app.users.n'],
      tableRenames: [],
      columnRenames: [],
      alreadyRenamedTables: [],
      plannedStatements: [],
    });
    expect(
      result.ok && result.value.origins.originColumn({ namespaceId: 'app', table: 'users' }, 'n'),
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

  it.each([
    [
      'from the base model to a variant',
      { Task: { note: 'note' }, Bug: {} },
      { Task: {}, Bug: { note: 'note' } },
    ],
    [
      'from a variant to the base model',
      { Task: {}, Bug: { note: 'note' } },
      { Task: { note: 'note' }, Bug: {} },
    ],
    [
      'between two variants',
      { Task: {}, Bug: { note: 'note' }, Epic: {} },
      { Task: {}, Bug: {}, Epic: { note: 'note' } },
    ],
  ])('keeps the column of a field moved %s of the same table', (_, from, to) => {
    const tasks = (fields: Record<string, Record<string, string>>) =>
      contractOf(
        Object.fromEntries(
          Object.entries(fields).map(([name, own]) => [
            name,
            name === 'Task'
              ? { table: 'tasks', fields: { id: 'id', type: 'type', ...own } }
              : { table: 'tasks', base: 'Task', fields: { id: 'id', ...own } },
          ]),
        ),
      );
    expect(
      planned(
        plan(
          tasks(from),
          tasks(to),
          fakeTarget(['app.tasks'], { 'app.tasks': ['id', 'type', 'note'] }),
        ),
      ).calls,
    ).toEqual([]);
  });

  it('refuses the drop when the command does not plan destructive operations', () => {
    expect(
      rejection(
        plan(origin, destination, fakeTarget(['app.users'], { 'app.users': ['id', 'n'] }), [], {
          allowedOperationClasses: ['additive', 'widening'],
        }),
      ),
    ).toMatchObject({
      summary: 'Cannot drop column "users"."n": the plan does not allow "destructive" operations',
      why: 'The contract removes field "app.User.nick" and stores a new field in its column "n", and dropping the column produces a "destructive" operation, which this command does not plan: it plans only "additive", "widening" operations. To keep the values of the column under the new field, pass --rename User.nick:User.alias, which needs no "destructive" operation. To let them go, make the change with a command that allows "destructive" operations, such as db update or migration plan.',
    });
  });
});

describe('planStatements, a new field stored in a key column of a field the change removes', () => {
  const route = (change: string) =>
    `To give the new field values of its own instead, pass that rename, then, in each database, ${change}.`;

  it('refuses the drop of a primary key column, and names the rename that keeps its values', () => {
    expect(
      rejection(
        plan(
          contractOf({ User: { table: 'users', fields: { id: 'id' }, primaryKey: ['id'] } }),
          contractOf({ User: { table: 'users', fields: { userId: 'id' }, primaryKey: ['id'] } }),
          fakeTarget(['app.users'], { 'app.users': ['id'] }),
        ),
      ),
    ).toMatchObject({
      summary: 'Cannot drop column "users"."id": it is the primary key of table "users"',
      why: `The contract removes field "User.id" and stores new field "User.userId" in its column "id", so answering with --delete would drop the column and add it again for the new field. The rows already in the table would then have no value in their primary key. To keep the values of the column under the new field, pass --rename User.id:User.userId. ${route('change the values of the column yourself')}`,
      location: { namespaceId: 'app', entityKind: 'table', entityName: 'users', column: 'id' },
    });
  });

  it('refuses the drop of a column a foreign key of another table references', () => {
    expect(
      rejection(
        plan(
          contractOf({
            User: { table: 'users', fields: { id: 'id' } },
            Post: {
              table: 'posts',
              fields: { authorId: 'author_id' },
              foreignKeys: [{ columns: ['author_id'], table: 'users', references: ['id'] }],
            },
          }),
          contractOf({
            User: { table: 'users', fields: { userId: 'id' } },
            Post: {
              table: 'posts',
              fields: { authorId: 'author_id' },
              foreignKeys: [{ columns: ['author_id'], table: 'users', references: ['id'] }],
            },
          }),
          fakeTarget(['app.users', 'app.posts'], {
            'app.users': ['id'],
            'app.posts': ['author_id'],
          }),
        ),
      ),
    ).toMatchObject({
      summary: 'Cannot drop column "users"."id": the foreign key of table "posts" references it',
      why: `The contract removes field "User.id" and stores new field "User.userId" in its column "id", so answering with --delete would drop the column and add it again for the new field. The rows of table "posts" would then refer to values that are gone. To keep the values of the column under the new field, pass --rename User.id:User.userId. ${route('change the values yourself: those of the column, and those of the columns of table "posts" that refer to them')}`,
    });
  });

  it('finds a foreign key of a table in another namespace that references the column', () => {
    expect(
      rejection(
        plan(
          contractOf({
            User: { table: 'users', fields: { id: 'id' } },
            Post: {
              table: 'posts',
              namespace: 'blog',
              fields: { authorId: 'author_id' },
              foreignKeys: [
                { columns: ['author_id'], namespace: 'app', table: 'users', references: ['id'] },
              ],
            },
          }),
          contractOf({
            User: { table: 'users', fields: { userId: 'id' } },
            Post: {
              table: 'posts',
              namespace: 'blog',
              fields: { authorId: 'author_id' },
              foreignKeys: [
                { columns: ['author_id'], namespace: 'app', table: 'users', references: ['id'] },
              ],
            },
          }),
          fakeTarget(['app.users', 'blog.posts'], {
            'app.users': ['id'],
            'blog.posts': ['author_id'],
          }),
        ),
      ),
    ).toMatchObject({
      summary:
        'Cannot drop column "users"."id": the foreign key of table "blog.posts" references it',
    });
  });

  it('plans nothing for the column when a rename statement pairs the two fields', () => {
    expect(
      planned(
        plan(
          contractOf({ User: { table: 'users', fields: { id: 'id' }, primaryKey: ['id'] } }),
          contractOf({ User: { table: 'users', fields: { userId: 'id' }, primaryKey: ['id'] } }),
          fakeTarget(['app.users'], { 'app.users': ['id'] }),
          [renameField('User', 'id', 'userId')],
        ),
      ).calls,
    ).toEqual([]);
  });
});

describe('planStatements, a new field stored in a column that objects of the database use', () => {
  const users = { table: 'users', fields: { id: 'id', nick: 'n' } };
  const origin = (audit: ModelSpec | undefined) =>
    contractOf({ User: users, ...(audit === undefined ? {} : { Audit: audit }) });
  const destination = (audit: ModelSpec | undefined) =>
    contractOf({
      User: { table: 'users', fields: { id: 'id', alias: 'n' } },
      ...(audit === undefined ? {} : { Audit: audit }),
    });
  const auditPolicy = {
    object: 'row-level security policy "audit_read"',
    effect: 'dropped' as const,
    table: { namespaceId: 'app', table: 'audit' },
  };
  const otherSpace = (declaresAudit: boolean): StatementOwnership => ({
    spaceId: 'main',
    oracle: {
      declaresEntity: ({ entityName }) => declaresAudit && entityName === 'audit',
      namespaceDeclaringSpaces: () => ['main', 'ext'],
    },
  });
  const planWith = (
    audit: ModelSpec | undefined,
    dependents: ColumnDependents,
    ownership: StatementOwnership | undefined,
    statements: Parameters<typeof planStatements>[0]['statements'] = [],
  ) =>
    planStatements({
      policy: ALL_CLASSES,
      statements,
      fromContract: origin(audit),
      contract: destination(audit),
      target: {
        ...fakeTarget(['app.users', 'app.audit'], { 'app.users': ['id', 'n'] }),
        columnDependents: () => dependents,
      },
      ...(ownership === undefined ? {} : { ownership }),
    });
  const routes =
    'To keep the values of the column under the new field, pass --rename User.nick:User.alias. To give the new field values of its own instead, pass that rename, then change the values of the column yourself in each database.';

  it.each([
    [
      'on a table the contract observes',
      { table: 'audit', control: 'observed' as const, fields: { id: 'id' } },
      [auditPolicy],
      true,
      undefined,
      'row-level security policy "audit_read" of table "audit" uses it, and table "audit" is set to @@control(observed)',
      'row-level security policy "audit_read" gone first. This plan would not create row-level security policy "audit_read" again.',
    ],
    [
      'on a table no contract declares',
      undefined,
      [auditPolicy],
      true,
      undefined,
      'row-level security policy "audit_read" of table "audit" uses it, and the contract does not declare table "audit"',
      'row-level security policy "audit_read" gone first. This plan would not create row-level security policy "audit_read" again.',
    ],
    [
      'on a table another contract space declares',
      undefined,
      [auditPolicy],
      true,
      otherSpace(true),
      'row-level security policy "audit_read" of table "audit" uses it, and another contract space declares table "audit"',
      'row-level security policy "audit_read" gone first. This plan would not create row-level security policy "audit_read" again.',
    ],
    [
      'in another namespace',
      undefined,
      [{ ...auditPolicy, table: { namespaceId: 'ext', table: 'audit' } }],
      true,
      undefined,
      'row-level security policy "audit_read" of table "ext.audit" uses it, and the contract does not declare table "ext.audit"',
      'row-level security policy "audit_read" gone first. This plan would not create row-level security policy "audit_read" again.',
    ],
    [
      'that belongs to no table',
      undefined,
      [{ object: 'view "app.user_names"', effect: 'blocking' as const }],
      true,
      undefined,
      'view "app.user_names" uses it, which this plan does not drop first',
      'view "app.user_names" gone first. This plan does not drop view "app.user_names", so dropping the column would fail.',
    ],
    [
      'that belongs to no table, beside one of a table no contract declares',
      undefined,
      [
        auditPolicy,
        {
          object: 'table constraint "posts_author_n_fkey on app.posts"',
          effect: 'blocking' as const,
        },
      ],
      true,
      undefined,
      'row-level security policy "audit_read" of table "audit" uses it, and the contract does not declare table "audit"; table constraint "posts_author_n_fkey on app.posts" uses it, which this plan does not drop first',
      'row-level security policy "audit_read" and table constraint "posts_author_n_fkey on app.posts" gone first. This plan would not create row-level security policy "audit_read" again. This plan does not drop table constraint "posts_author_n_fkey on app.posts", so dropping the column would fail.',
    ],
  ])(
    'refuses the drop when an object %s uses the column, and plans the rename it offers',
    (_, audit, objects, complete, ownership, reason, consequence) => {
      expect(rejection(planWith(audit, { objects, complete }, ownership))).toMatchObject({
        summary: `Cannot drop column "users"."n": ${reason}`,
        why: `The contract removes field "User.nick" and stores a new field in its column "n", so answering with --delete would drop the column, which needs ${consequence} ${routes}`,
      });
      expect(
        planned(
          planWith(audit, { objects, complete }, ownership, [renameField('User', 'nick', 'alias')]),
        ).calls,
      ).toEqual([]);
    },
  );

  it('refuses the drop when dropping the column loses an object nothing creates again, and plans the rename it offers', () => {
    const trigger = {
      object: 'trigger "users_audit"',
      effect: 'lost' as const,
      table: { namespaceId: 'app', table: 'users' },
    };
    const blocking = { object: 'view "user_names"', effect: 'blocking' as const };
    expect(
      rejection(planWith(undefined, { objects: [trigger], complete: true }, undefined)),
    ).toMatchObject({
      summary:
        'Cannot drop column "users"."n": trigger "users_audit" of table "users" would be dropped with it, and nothing creates it again',
      why: `The contract removes field "User.nick" and stores a new field in its column "n", so answering with --delete would drop the column. This plan would not create trigger "users_audit" again. ${routes}`,
    });
    expect(
      rejection(planWith(undefined, { objects: [trigger, blocking], complete: true }, undefined)),
    ).toMatchObject({
      summary:
        'Cannot drop column "users"."n": trigger "users_audit" of table "users" would be dropped with it, and nothing creates it again; view "user_names" uses it, which this plan does not drop first',
      why: `The contract removes field "User.nick" and stores a new field in its column "n", so answering with --delete would drop the column, which needs view "user_names" gone first. This plan would not create trigger "users_audit" again. This plan does not drop view "user_names", so dropping the column would fail. ${routes}`,
    });
    expect(
      planned(
        planWith(undefined, { objects: [trigger], complete: true }, undefined, [
          renameField('User', 'nick', 'alias'),
        ]),
      ).calls,
    ).toEqual([]);
  });

  it('refuses the drop when an object that does not use the column blocks it, with the reason the target gives', () => {
    const view = {
      object: 'view "user_emails"',
      effect: 'blocking' as const,
      reason: 'names table "users", which SQLite rebuilds to drop the column',
    };
    expect(
      rejection(planWith(undefined, { objects: [view], complete: true }, undefined)),
    ).toMatchObject({
      summary:
        'Cannot drop column "users"."n": view "user_emails" names table "users", which SQLite rebuilds to drop the column; this plan does not drop it first',
      why: `The contract removes field "User.nick" and stores a new field in its column "n", so answering with --delete would drop the column, which needs view "user_emails" gone first. This plan does not drop view "user_emails", so dropping the column would fail. ${routes}`,
    });
  });

  it('refuses the drop when dropping the column leaves an object broken, and plans the rename it offers', () => {
    const trigger = { object: 'trigger "logs_touch"', effect: 'broken' as const };
    expect(
      rejection(planWith(undefined, { objects: [trigger], complete: true }, undefined)),
    ).toMatchObject({
      summary:
        'Cannot drop column "users"."n": trigger "logs_touch" uses it, and would no longer work after the drop',
      why: `The contract removes field "User.nick" and stores a new field in its column "n", so answering with --delete would drop the column. Dropping the column would succeed and leave trigger "logs_touch" not working. ${routes}`,
    });
    expect(
      planned(
        planWith(undefined, { objects: [trigger], complete: true }, undefined, [
          renameField('User', 'nick', 'alias'),
        ]),
      ).calls,
    ).toEqual([]);
  });

  it('drops the column with an object of a managed table, which the diff creates again', () => {
    expect(
      planned(
        planWith(
          { table: 'audit', fields: { id: 'id' } },
          { objects: [auditPolicy], complete: true },
          undefined,
        ),
      ).calls,
    ).toEqual(['drop app.users.n']);
  });

  it("refuses the drop when the schema may not show another contract space's objects, and plans the rename it offers", () => {
    const dependents = { objects: [], complete: false };
    expect(rejection(planWith(undefined, dependents, otherSpace(false)))).toMatchObject({
      summary:
        'Cannot drop column "users"."n": contract space "ext" may declare objects that use it',
      why: `The contract removes field "User.nick" and stores a new field in its column "n", so answering with --delete would drop the column. This plan is made from the contracts, which do not show the objects contract space "ext" declares; if one of them uses the column, dropping the column fails in each database. ${routes} To let the values go, run db update --delete User.nick against each database instead, which reads the objects that use the column from the database.`,
    });
    expect(
      planned(
        planWith(undefined, dependents, otherSpace(false), [renameField('User', 'nick', 'alias')]),
      ).calls,
    ).toEqual([]);
  });

  it('drops the column when the schema may not show every object but no other contract space exists', () => {
    expect(planned(planWith(undefined, { objects: [], complete: false }, undefined)).calls).toEqual(
      ['drop app.users.n'],
    );
  });
});

describe('StorageRenames.reusedTables', () => {
  function reused(
    origin: ReturnType<typeof contractOf>,
    destination: ReturnType<typeof contractOf>,
    statements: Parameters<typeof planStatements>[0]['statements'] = [],
  ) {
    const result = plan(origin, destination, fakeTarget(['app.accounts']), statements);
    if (!result.ok) throw new Error(result.failure.summary);
    return result.value.storageRenames?.reusedTables();
  }

  it('lists a removed model whose table the destination keeps for a new model', () => {
    expect(
      reused(
        contractOf({ Account: { table: 'accounts', fields: { id: 'id' } } }),
        contractOf({ Person: { table: 'accounts', fields: { id: 'id' } } }),
      ),
    ).toEqual([
      { model: { namespaceId: app, model: 'Account' }, namespaceId: 'app', table: 'accounts' },
    ]);
  });

  it('lists none when a rename statement pairs the two models', () => {
    expect(
      reused(
        contractOf({ Account: { table: 'accounts', fields: { id: 'id' } } }),
        contractOf({ Person: { table: 'accounts', fields: { id: 'id' } } }),
        [renameModel('Account', 'Person')],
      ),
    ).toEqual([]);
  });

  it('lists none when the destination stores no model in the table', () => {
    expect(
      reused(
        contractOf({ Account: { table: 'accounts', fields: { id: 'id' } } }),
        contractOf({ Person: { table: 'people', fields: { id: 'id' } } }),
      ),
    ).toEqual([]);
  });

  it('lists none when a model that keeps its name is stored in the table too', () => {
    expect(
      reused(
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

  it('lists a removed variant stored in a table of its own, before a removed root model', () => {
    expect(
      reused(
        contractOf({
          Task: { table: 'tasks', fields: { id: 'id', type: 'type' } },
          Bug: { table: 'bugs', base: 'Task', fields: { id: 'id', severity: 'severity' } },
        }),
        contractOf({
          Job: { table: 'tasks', fields: { id: 'id', type: 'type' } },
          Defect: { table: 'bugs', fields: { id: 'id', severity: 'severity' } },
        }),
      ),
    ).toEqual([
      { model: { namespaceId: app, model: 'Bug' }, namespaceId: 'app', table: 'bugs' },
      { model: { namespaceId: app, model: 'Task' }, namespaceId: 'app', table: 'tasks' },
    ]);
  });
});

describe('planStoredRewrites, a removed model whose table a new model keeps', () => {
  const origin = contractOf({ Account: { table: 'accounts', fields: { id: 'id' } } });
  const destination = contractOf({ Person: { table: 'accounts', fields: { id: 'id' } } });

  function rewrites(
    allowedOperationClasses: readonly MigrationOperationClass[],
    tables: readonly string[] = ['app.accounts'],
  ) {
    const target = fakeTarget(tables);
    const statements = plan(origin, destination, target);
    if (!statements.ok) throw new Error(statements.failure.summary);
    return planStoredRewrites({
      statements: [],
      fromContract: origin,
      contract: destination,
      tables: target.tables(),
      types: { codecLookup: testCodecLookup, dataTypeLookup: createDataTypeLookup([]) },
      policy: { allowedOperationClasses },
      storageRenames: statements.value.storageRenames,
      calls: {
        storedKeyCalls: () => new Map(),
        storedKeyFillCalls: () => new Map(),
        storedValueCalls: () => new Map(),
        variantRowCalls: () => new Map(),
        reusedTableCall: (table: ReusedTable) =>
          ({
            factoryName: 'deleteEveryRow',
            operationClass: 'destructive',
            label: `Delete every row of "${table.table}"`,
          }) as unknown as OpFactoryCall,
        storedValueClasses: {
          isRemoval: (_call): _call is OpFactoryCall => false,
          replacementOf: (removal) => removal,
        },
      },
    });
  }

  it('deletes every row of the table, apart from the other stored rewrites, for the removed model', () => {
    const result = rewrites(['additive', 'widening', 'destructive']).assertOk();
    expect([
      result.calls,
      result.reusedTableCalls.map(({ label }) => label),
      [...result.rowDeletions.values()],
    ]).toEqual([[], ['Delete every row of "accounts"'], [{ namespaceId: app, model: 'Account' }]]);
  });

  it('plans nothing for a table the database does not have', () => {
    expect(
      rewrites(['additive', 'widening', 'destructive'], ['app.people']).assertOk().reusedTableCalls,
    ).toEqual([]);
  });

  it('refuses the deletion when the command does not plan destructive operations', () => {
    expect(rewrites(['additive', 'widening']).assertNotOk()).toEqual({
      kind: 'unsupportedOperation',
      summary:
        'Cannot delete the rows of model "app.Account": the plan does not allow "destructive" operations',
      why: 'The contract removes model "app.Account" and stores new model "app.Person" in its table "accounts", so the plan first deletes the rows of model "app.Account", which is a "destructive" operation, and this command plans only "additive", "widening" operations. To keep those rows under the new model, pass --rename Account:Person, which needs no "destructive" operation. To let them go, make the change with a command that allows "destructive" operations, such as db update or migration plan.',
      refusedOperationClass: 'destructive',
      location: { namespaceId: 'app', entityKind: 'table', entityName: 'accounts' },
    });
  });
});
