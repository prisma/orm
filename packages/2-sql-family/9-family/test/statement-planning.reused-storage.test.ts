import { asNamespaceId } from '@internal/contract/types';
import { createDataTypeLookup } from '@internal/framework-components/codec';
import type {
  MigrationOperationClass,
  OpFactoryCall,
} from '@internal/framework-components/control';
import type { ReferentialAction } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { capitalized } from '../src/core/migrations/plan-text';
import {
  type ColumnDependents,
  type ForeignKeyChecksOffByHand,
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
  renameNamespace,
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
      summary:
        'Cannot drop column "users"."n": this command allows only "additive" and "widening" changes',
      why: 'Your contract removes field "User.nick" and adds field "User.alias", stored in the same column, "n". Deleting the values of "User.nick" means dropping the column and adding it again, which is a "destructive" change. To keep the values of column "n" for "User.alias", pass `--rename User.nick:User.alias`, which needs no "destructive" change. To let them go, make the change with a command that allows "destructive" changes, such as `db update` or `migration plan`.',
    });
  });
});

describe('planStatements, a new field stored in a key column of a field the change removes', () => {
  const route = (change: string) =>
    `To give "User.userId" its own values, pass that rename, then, in each database you run it against, ${change}.`;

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
      why: `Your contract removes field "User.id" and adds field "User.userId", stored in the same column, "id". Deleting the values of "User.id" would drop the column and add it again empty. "id" is the primary key of table "users", so column "id" cannot be dropped. To keep the values for "User.userId", pass \`--rename User.id:User.userId\`. ${route('change the values in column "id" yourself')}`,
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
      summary: 'Cannot drop column "users"."id": column "author_id" of table "posts" refers to it',
      why: `Your contract removes field "User.id" and adds field "User.userId", stored in the same column, "id". Deleting the values of "User.id" would drop the column and add it again empty. Column "author_id" of table "posts" refers to column "id", so column "id" cannot be dropped. To keep the values for "User.userId", pass \`--rename User.id:User.userId\`. ${route('make these changes yourself, in this order: drop the foreign key of column "author_id" of table "posts", give column "id" its new values, set column "author_id" of table "posts" to the new value of the row it referred to, and add that foreign key again. While that foreign key is in place, it stops either value change')}`,
    });
  });

  it('refuses the drop of a primary key column a foreign key of another table references, naming the referring column', () => {
    expect(
      rejection(
        plan(
          contractOf({
            User: { table: 'users', fields: { id: 'id' }, primaryKey: ['id'] },
            Post: {
              table: 'posts',
              fields: { authorId: 'author_id' },
              foreignKeys: [{ columns: ['author_id'], table: 'users', references: ['id'] }],
            },
          }),
          contractOf({
            User: { table: 'users', fields: { userId: 'id' }, primaryKey: ['id'] },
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
      summary:
        'Cannot drop column "users"."id": it is the primary key of table "users", and column "author_id" of table "posts" refers to it',
      why: `Your contract removes field "User.id" and adds field "User.userId", stored in the same column, "id". Deleting the values of "User.id" would drop the column and add it again empty. "id" is the primary key of table "users", and column "author_id" of table "posts" refers to it, so column "id" cannot be dropped. To keep the values for "User.userId", pass \`--rename User.id:User.userId\`. ${route('make these changes yourself, in this order: drop the foreign key of column "author_id" of table "posts", give column "id" its new values, set column "author_id" of table "posts" to the new value of the row it referred to, and add that foreign key again. While that foreign key is in place, it stops either value change')}`,
    });
  });

  const POSTS = 'column "author_id" of table "posts"';
  const COMMENTS = 'column "author_id" of table "comments"';
  const BOTH = `${POSTS} and ${COMMENTS}`;
  const CHECKS: ForeignKeyChecksOffByHand = {
    off: 'CHECKS OFF',
    on: 'CHECKS ON',
    check: 'CHECK ROWS',
    caveat: 'Checks start off.',
  };
  const OFF = 'turn foreign key checks off with `CHECKS OFF`';
  const ON =
    'turn them on again with `CHECKS ON`, and run `CHECK ROWS`, which lists every row that refers to no row';
  it.each([
    {
      name: 'a cascading key',
      keys: { posts: 'cascade' },
      checks: undefined,
      change: `give column "id" its new values yourself; the foreign key of ${POSTS} cascades the new values to that column`,
    },
    {
      name: 'a key set to set null',
      keys: { posts: 'setNull' },
      checks: undefined,
      change: `make these changes yourself, in this order: drop the foreign key of ${POSTS}, give column "id" its new values, set ${POSTS} to the new value of the row it referred to, and add that foreign key again. Left in place, that foreign key would overwrite the references when column "id" changes`,
    },
    {
      name: 'a key set to restrict',
      keys: { posts: 'restrict' },
      checks: undefined,
      change: `make these changes yourself, in this order: drop the foreign key of ${POSTS}, give column "id" its new values, set ${POSTS} to the new value of the row it referred to, and add that foreign key again. While that foreign key is in place, it stops either value change`,
    },
    {
      name: 'two blocking keys whose columns share a name',
      keys: { posts: undefined, comments: 'restrict' },
      checks: undefined,
      change: `make these changes yourself, in this order: drop the foreign keys of ${BOTH}, give column "id" its new values, set ${BOTH} to the new value of the row each referred to, and add those foreign keys again. While those foreign keys are in place, they stop either value change`,
    },
    {
      name: 'a key set to set null beside a blocking key',
      keys: { posts: 'setNull', comments: 'restrict' },
      checks: undefined,
      change: `make these changes yourself, in this order: drop the foreign keys of ${BOTH}, give column "id" its new values, set ${BOTH} to the new value of the row each referred to, and add those foreign keys again. Left in place, those foreign keys would stop the changes or overwrite the references when column "id" changes`,
    },
    {
      name: 'a cascading key beside a blocking key',
      keys: { posts: 'cascade', comments: undefined },
      checks: undefined,
      change: `make these changes yourself, in this order: drop the foreign key of ${COMMENTS}, give column "id" its new values, set ${COMMENTS} to the new value of the row it referred to, and add that foreign key again. While that foreign key is in place, it stops either value change. The foreign key of ${POSTS} cascades the new values to that column`,
    },
    {
      name: 'a cascading key, on a target that turns foreign key checks off',
      keys: { posts: 'cascade' },
      checks: CHECKS,
      change: `with foreign key checks on (\`CHECKS ON\`), give column "id" its new values yourself; the foreign key of ${POSTS} cascades the new values to that column. Checks start off`,
    },
    {
      name: 'a blocking key, on a target that turns foreign key checks off',
      keys: { posts: undefined },
      checks: CHECKS,
      change: `make these changes yourself, in this order: ${OFF}, give column "id" its new values, set ${POSTS} to the new value of the row it referred to, ${ON}. With foreign key checks on, that foreign key stops either value change. Checks start off`,
    },
    {
      name: 'a blocking key, on a target that turns foreign key checks off and has no statement that finds rows referring to no row, nor a caveat',
      keys: { posts: undefined },
      checks: { ...CHECKS, check: undefined, caveat: undefined },
      change: `make these changes yourself, in this order: ${OFF}, give column "id" its new values, set ${POSTS} to the new value of the row it referred to, and turn them on again with \`CHECKS ON\`. With foreign key checks on, that foreign key stops either value change`,
    },
    {
      name: 'a key set to set null beside a blocking key, on a target that turns foreign key checks off',
      keys: { posts: 'setNull', comments: 'restrict' },
      checks: CHECKS,
      change: `make these changes yourself, in this order: ${OFF}, give column "id" its new values, set ${BOTH} to the new value of the row each referred to, ${ON}. With foreign key checks on, those foreign keys would stop the changes or overwrite the references when column "id" changes. Checks start off`,
    },
    {
      name: 'a cascading key beside a blocking key, on a target that turns foreign key checks off',
      keys: { posts: 'cascade', comments: undefined },
      checks: CHECKS,
      change: `make these changes yourself, in this order: ${OFF}, give column "id" its new values, set ${BOTH} to the new value of the row each referred to, ${ON}. With foreign key checks on, the foreign key of ${COMMENTS} stops either value change. With foreign key checks off, the foreign key of ${POSTS} cascades nothing, so its column is set too. Checks start off`,
    },
  ] as const)('gives the by-hand change for $name', ({ keys, checks, change }) => {
    const referring = (table: string, onUpdate: ReferentialAction | undefined) => ({
      table,
      fields: { authorId: 'author_id' },
      foreignKeys: [
        {
          columns: ['author_id'],
          table: 'users',
          references: ['id'],
          ...(onUpdate === undefined ? {} : { onUpdate }),
        },
      ],
    });
    const others = {
      Post: referring('posts', keys.posts),
      ...('comments' in keys ? { Comment: referring('comments', keys.comments) } : {}),
    };
    const referringColumns =
      'comments' in keys ? `${capitalized(BOTH)} refer` : `${capitalized(POSTS)} refers`;
    expect(
      rejection(
        plan(
          contractOf({ User: { table: 'users', fields: { id: 'id' } }, ...others }),
          contractOf({ User: { table: 'users', fields: { userId: 'id' } }, ...others }),
          {
            ...fakeTarget(['app.users', 'app.posts', 'app.comments'], {
              'app.users': ['id'],
              'app.posts': ['author_id'],
              'app.comments': ['author_id'],
            }),
            foreignKeyChecksOffByHand: checks,
          },
        ),
      ).why,
    ).toBe(
      `Your contract removes field "User.id" and adds field "User.userId", stored in the same column, "id". Deleting the values of "User.id" would drop the column and add it again empty. ${referringColumns} to column "id", so column "id" cannot be dropped. To keep the values for "User.userId", pass \`--rename User.id:User.userId\`. ${route(change)}`,
    );
  });

  it('leaves out of the by-hand change a foreign key the contract removes', () => {
    const post = (
      foreignKeys: readonly { columns: string[]; table: string; references: string[] }[],
    ) => ({
      table: 'posts',
      fields: { authorId: 'author_id' },
      foreignKeys,
    });
    expect(
      rejection(
        plan(
          contractOf({
            User: { table: 'users', fields: { id: 'id' } },
            Post: post([{ columns: ['author_id'], table: 'users', references: ['id'] }]),
          }),
          contractOf({ User: { table: 'users', fields: { userId: 'id' } }, Post: post([]) }),
          fakeTarget(['app.users', 'app.posts'], {
            'app.users': ['id'],
            'app.posts': ['author_id'],
          }),
        ),
      ).why,
    ).toBe(
      `Your contract removes field "User.id" and adds field "User.userId", stored in the same column, "id". Deleting the values of "User.id" would drop the column and add it again empty. Column "author_id" of table "posts" refers to column "id", so column "id" cannot be dropped. To keep the values for "User.userId", pass \`--rename User.id:User.userId\`. ${route('change the values in column "id" yourself')}`,
    );
  });

  it('names the referring table and column in the by-hand change by their names once the change has renamed them', () => {
    const post = (table: string, column: string) => ({
      table,
      fields: { authorId: column },
      foreignKeys: [{ columns: [column], table: 'users', references: ['id'] }],
    });
    const ARTICLES = 'column "writer_id" of table "articles"';
    expect(
      rejection(
        plan(
          contractOf({
            User: { table: 'users', fields: { id: 'id' } },
            Post: post('posts', 'author_id'),
          }),
          contractOf({
            User: { table: 'users', fields: { userId: 'id' } },
            Post: post('articles', 'writer_id'),
          }),
          fakeTarget(['app.users', 'app.posts'], {
            'app.users': ['id'],
            'app.posts': ['author_id'],
          }),
        ),
      ).why,
    ).toBe(
      `Your contract removes field "User.id" and adds field "User.userId", stored in the same column, "id". Deleting the values of "User.id" would drop the column and add it again empty. Column "author_id" of table "posts" refers to column "id", so column "id" cannot be dropped. To keep the values for "User.userId", pass \`--rename User.id:User.userId\`. ${route(`make these changes yourself, in this order: drop the foreign key of ${ARTICLES}, give column "id" its new values, set ${ARTICLES} to the new value of the row it referred to, and add that foreign key again. While that foreign key is in place, it stops either value change`)}`,
    );
  });

  it('names a referring table in a renamed namespace in the by-hand change by its namespace once renamed', () => {
    const post = (namespace: string) => ({
      table: 'posts',
      namespace,
      fields: { authorId: 'author_id' },
      foreignKeys: [
        { columns: ['author_id'], namespace: 'app', table: 'users', references: ['id'] },
      ],
    });
    const JOURNAL = 'column "author_id" of table "journal.posts"';
    expect(
      rejection(
        plan(
          contractOf({ User: { table: 'users', fields: { id: 'id' } }, Post: post('blog') }),
          contractOf({ User: { table: 'users', fields: { userId: 'id' } }, Post: post('journal') }),
          fakeTarget(['app.users', 'blog.posts'], {
            'app.users': ['id'],
            'blog.posts': ['author_id'],
          }),
          [renameNamespace('blog', 'journal')],
        ),
      ).why,
    ).toBe(
      `Your contract removes field "app.User.id" and adds field "app.User.userId", stored in the same column, "id". Deleting the values of "app.User.id" would drop the column and add it again empty. Column "author_id" of table "blog.posts" refers to column "id", so column "id" cannot be dropped. To keep the values for "app.User.userId", pass \`--rename app.User.id:app.User.userId\`. To give "app.User.userId" its own values, pass that rename, then, in each database you run it against, make these changes yourself, in this order: drop the foreign key of ${JOURNAL}, give column "id" its new values, set ${JOURNAL} to the new value of the row it referred to, and add that foreign key again. While that foreign key is in place, it stops either value change.`,
    );
  });

  it('finds the foreign key for the by-hand change when the change renames the table of the column it references', () => {
    const post = (table: string) => ({
      table: 'posts',
      fields: { authorId: 'author_id' },
      foreignKeys: [{ columns: ['author_id'], table, references: ['id'] }],
    });
    expect(
      rejection(
        plan(
          contractOf({ User: { table: 'users', fields: { id: 'id' } }, Post: post('users') }),
          contractOf({
            User: { table: 'accounts', fields: { userId: 'id' } },
            Post: post('accounts'),
          }),
          fakeTarget(['app.users', 'app.posts'], {
            'app.users': ['id'],
            'app.posts': ['author_id'],
          }),
        ),
      ).why,
    ).toBe(
      `Your contract removes field "User.id" and adds field "User.userId", stored in the same column, "id". Deleting the values of "User.id" would drop the column and add it again empty. Column "author_id" of table "posts" refers to column "id", so column "id" cannot be dropped. To keep the values for "User.userId", pass \`--rename User.id:User.userId\`. ${route(`make these changes yourself, in this order: drop the foreign key of ${POSTS}, give column "id" its new values, set ${POSTS} to the new value of the row it referred to, and add that foreign key again. While that foreign key is in place, it stops either value change`)}`,
    );
  });

  it('finds the foreign key for the by-hand change when the change renames the namespace of the column it references', () => {
    const user = (namespace: string, field: string) => ({
      table: 'users',
      namespace,
      fields: { [field]: 'id' },
    });
    const post = (namespace: string) => ({
      table: 'posts',
      namespace: 'blog',
      fields: { authorId: 'author_id' },
      foreignKeys: [{ columns: ['author_id'], namespace, table: 'users', references: ['id'] }],
    });
    const BLOG = 'column "author_id" of table "blog.posts"';
    expect(
      rejection(
        plan(
          contractOf({ User: user('app', 'id'), Post: post('app') }),
          contractOf({ User: user('main', 'userId'), Post: post('main') }),
          fakeTarget(['app.users', 'blog.posts'], {
            'app.users': ['id'],
            'blog.posts': ['author_id'],
          }),
          [renameNamespace('app', 'main')],
        ),
      ).why,
    ).toBe(
      `Your contract removes field "app.User.id" and adds field "main.User.userId", stored in the same column, "id". Deleting the values of "app.User.id" would drop the column and add it again empty. Column "author_id" of table "blog.posts" refers to column "id", so column "id" cannot be dropped. To keep the values for "main.User.userId", pass \`--rename app.User.id:main.User.userId\`. To give "main.User.userId" its own values, pass that rename, then, in each database you run it against, make these changes yourself, in this order: drop the foreign key of ${BLOG}, give column "id" its new values, set ${BLOG} to the new value of the row it referred to, and add that foreign key again. While that foreign key is in place, it stops either value change.`,
    );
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
        'Cannot drop column "users"."id": column "author_id" of table "blog.posts" refers to it',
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
    'To keep the values of column "n" for "User.alias", pass `--rename User.nick:User.alias`. To give "User.alias" its own values, pass that rename, then, in each database you run it against, change the values of column "n" yourself.';
  const lead =
    'Your contract removes field "User.nick" and adds field "User.alias", stored in the same column, "n". Deleting the values of "User.nick" would drop column "n".';

  it.each([
    [
      'on a table the contract observes',
      { table: 'audit', control: 'observed' as const, fields: { id: 'id' } },
      [auditPolicy],
      true,
      undefined,
      'row-level security policy "audit_read" on table "audit" uses it, and table "audit" is set to @@control(observed)',
      'Dropping column "n" means dropping row-level security policy "audit_read" on table "audit" first, and your contract does not create it again.',
    ],
    [
      'on a table no contract declares',
      undefined,
      [auditPolicy],
      true,
      undefined,
      'row-level security policy "audit_read" on table "audit" uses it, and the contract does not declare table "audit"',
      'Dropping column "n" means dropping row-level security policy "audit_read" on table "audit" first, and your contract does not create it again.',
    ],
    [
      'on a table another contract space declares',
      undefined,
      [auditPolicy],
      true,
      otherSpace(true),
      'row-level security policy "audit_read" on table "audit" uses it, and an extension declares table "audit"',
      'Dropping column "n" means dropping row-level security policy "audit_read" on table "audit" first, and your contract does not create it again.',
    ],
    [
      'in another namespace',
      undefined,
      [{ ...auditPolicy, table: { namespaceId: 'ext', table: 'audit' } }],
      true,
      undefined,
      'row-level security policy "audit_read" on table "ext.audit" uses it, and the contract does not declare table "ext.audit"',
      'Dropping column "n" means dropping row-level security policy "audit_read" on table "ext.audit" first, and your contract does not create it again.',
    ],
    [
      'that belongs to no table',
      undefined,
      [{ object: 'view "app.user_names"', name: 'app.user_names', effect: 'blocking' as const }],
      true,
      undefined,
      'view "app.user_names" uses it and would stop the drop',
      'View "app.user_names" uses column "n", so dropping the column would fail. Drop or change "app.user_names" first.',
    ],
    [
      'that belongs to no table, beside one of a table no contract declares',
      undefined,
      [
        auditPolicy,
        {
          object: 'table constraint "posts_author_n_fkey on app.posts"',
          name: 'posts_author_n_fkey',
          effect: 'blocking' as const,
        },
      ],
      true,
      undefined,
      'row-level security policy "audit_read" on table "audit" uses it, and the contract does not declare table "audit"; table constraint "posts_author_n_fkey on app.posts" uses it and would stop the drop',
      'Dropping column "n" means dropping row-level security policy "audit_read" on table "audit" first, and your contract does not create it again. Table constraint "posts_author_n_fkey on app.posts" uses column "n", so dropping the column would fail. Drop or change "posts_author_n_fkey" first.',
    ],
  ])(
    'refuses the drop when an object %s uses the column, and plans the rename it offers',
    (_, audit, objects, complete, ownership, reason, consequence) => {
      expect(rejection(planWith(audit, { objects, complete }, ownership))).toMatchObject({
        summary: `Cannot drop column "users"."n": ${reason}`,
        why: `${lead} ${consequence} ${routes}`,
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
    const blocking = {
      object: 'view "user_names"',
      name: 'user_names',
      effect: 'blocking' as const,
    };
    expect(
      rejection(planWith(undefined, { objects: [trigger], complete: true }, undefined)),
    ).toMatchObject({
      summary:
        'Cannot drop column "users"."n": trigger "users_audit" on table "users" would be dropped with it, and your contract does not create it again',
      why: `${lead} Dropping column "n" also drops trigger "users_audit" on table "users", and your contract does not create it again. ${routes}`,
    });
    expect(
      rejection(planWith(undefined, { objects: [trigger, blocking], complete: true }, undefined)),
    ).toMatchObject({
      summary:
        'Cannot drop column "users"."n": trigger "users_audit" on table "users" would be dropped with it, and your contract does not create it again; view "user_names" uses it and would stop the drop',
      why: `${lead} Dropping column "n" also drops trigger "users_audit" on table "users", and your contract does not create it again. View "user_names" uses column "n", so dropping the column would fail. Drop or change "user_names" first. ${routes}`,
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
      name: 'user_emails',
      effect: 'blocking' as const,
      reason: 'names table "users", which SQLite rebuilds to drop the column',
    };
    expect(
      rejection(planWith(undefined, { objects: [view], complete: true }, undefined)),
    ).toMatchObject({
      summary:
        'Cannot drop column "users"."n": view "user_emails" names table "users", which SQLite rebuilds to drop the column, so "user_emails" would stop the drop',
      why: `${lead} View "user_emails" names table "users", which SQLite rebuilds to drop the column, so dropping the column would fail. Drop or change "user_emails" first. ${routes}`,
    });
  });

  it('refuses the drop when dropping the column leaves an object broken, and plans the rename it offers', () => {
    const trigger = {
      object: 'trigger "logs_touch"',
      name: 'logs_touch',
      effect: 'broken' as const,
    };
    expect(
      rejection(planWith(undefined, { objects: [trigger], complete: true }, undefined)),
    ).toMatchObject({
      summary:
        'Cannot drop column "users"."n": trigger "logs_touch" uses it, and would no longer work after the drop',
      why: `${lead} Dropping column "n" would succeed and leave trigger "logs_touch" not working. ${routes}`,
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
      summary: 'Cannot drop column "users"."n": extension "ext" may add objects that use it',
      why: `Your contract removes field "User.nick" and adds field "User.alias", stored in the same column, "n". migration plan cannot see the objects extension "ext" adds to the database, so it cannot tell whether dropping column "n" breaks them. Run \`db update --delete User.nick\` against a database instead, where they can be seen. ${routes}`,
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
        'Cannot delete the rows of model "Account": this command allows only "additive" and "widening" changes',
      why: 'Your contract removes model "Account" and adds model "Person", stored in the same table, "accounts". The rows of "Account" are still there. Deleting those rows is a "destructive" change. To keep them as rows of "Person", pass `--rename Account:Person`, which needs no "destructive" change. To let them go, make the change with a command that allows "destructive" changes, such as `db update` or `migration plan`.',
      refusedOperationClass: 'destructive',
      location: { namespaceId: 'app', entityKind: 'table', entityName: 'accounts' },
    });
  });
});
