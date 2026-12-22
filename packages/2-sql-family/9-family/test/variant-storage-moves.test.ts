import {
  asNamespaceId,
  type Contract,
  type ContractModelBase,
  profileHash,
  type StorageHashBase,
} from '@internal/contract/types';
import type { ResolvedModelRenameStatement } from '@internal/framework-components/control';
import { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../1-core/contract/test/test-support';
import {
  planVariantStorageMoves,
  variantStorageMoveCheckText,
  variantStorageMoveNotice,
} from '../src/core/migrations/variant-storage-moves';

const app = asNamespaceId('app');
const text = { kind: 'scalar', codecId: 'test/text@1' } as const;
const textColumn = { dataType: 'test/text', codecId: 'test/text@1', nullable: false };

/** `Task` in table `base`, discriminated by `type`, with `Bug` and `Chore`; `Bug` is in table `bugs` when `bugTable`, else in `base`. `bug` names the model of value `bug`. */
function tasks(bugTable: boolean, bug = 'Bug', base = 'tasks'): Contract<SqlStorage> {
  const variant = (table: string): ContractModelBase => ({
    fields: {},
    relations: {},
    base: { namespace: app, model: 'Task' },
    storage: { table, namespaceId: 'app', fields: {} },
  });
  return {
    target: 'postgres',
    targetFamily: 'sql',
    profileHash: profileHash('test'),
    storage: new SqlStorage({
      storageHash: 'test' as StorageHashBase<string>,
      namespaces: {
        app: createTestSqlNamespace({
          id: 'app',
          entries: {
            table: {
              [base]: new StorageTable({
                columns: { id: textColumn, type: textColumn },
                primaryKey: { columns: ['id'] },
                uniques: [],
                indexes: [],
                foreignKeys: [],
              }),
              ...(bugTable
                ? {
                    bugs: new StorageTable({
                      columns: { id: textColumn },
                      primaryKey: { columns: ['id'] },
                      uniques: [],
                      indexes: [],
                      foreignKeys: [],
                    }),
                  }
                : {}),
            },
          },
        }),
      },
    }),
    domain: {
      namespaces: {
        app: {
          models: {
            Task: {
              fields: {
                id: { nullable: false, type: text },
                type: { nullable: false, type: text },
              },
              relations: {},
              discriminator: { field: 'type' },
              variants: {
                bug: { namespace: app, model: bug },
                chore: { namespace: app, model: 'Chore' },
              },
              storage: {
                table: base,
                namespaceId: 'app',
                fields: { id: { column: 'id' }, type: { column: 'type' } },
              },
            },
            [bug]: variant(bugTable ? 'bugs' : base),
            Chore: variant(base),
          },
        },
      },
    },
    roots: {},
    requiredCapabilities: [],
    extensions: {},
    meta: {},
  };
}

const bug = { namespaceId: app, model: 'Bug' };
const bugRows = { discriminatorColumn: 'type', values: ['bug'] };

describe('planVariantStorageMoves', () => {
  it('finds a variant that gains a table of its own, with the rows of its base table it checks', () => {
    const [move, ...rest] = planVariantStorageMoves({
      statements: [],
      fromContract: tasks(false),
      contract: tasks(true),
    });
    expect(rest).toEqual([]);
    expect(move).toMatchObject({ model: bug, namespaceId: 'app', table: 'tasks', rows: bugRows });
    expect(move === undefined ? undefined : variantStorageMoveNotice(move)).toEqual({
      kind: 'MIGRATION.VARIANT_ROWS_NOT_MOVED',
      summary:
        'Variant "Bug" moves from table "tasks" to a table of its own, "bugs", and the migration does not move the values of its rows. It starts with a check that stops it before it changes anything while "tasks" holds a row whose "type" is \'bug\'.',
      why: 'To keep those rows, write the move by hand in the migration that holds this check. With `prisma db update` there is none yet: write it with `prisma migration plan`, or start an empty one with `prisma migration new`, and apply it with `prisma db migrate`. In it, add a data transform that copies the values of each Bug row from "tasks" into table "bugs" by "id". It must run after the step that creates "bugs" and before the steps that drop the columns of Bug from "tasks", so move those steps after it. MySQL has no data transform yet: there, write the copy as a `rawSql` step, and record beside it that raw SQL was chosen. Then delete the operation `requireNoVariantRows.tasks.bug`, which holds this check, and run node on migration.ts to write ops.json again.',
    });
  });

  it('finds a variant that loses its own table', () => {
    const [move] = planVariantStorageMoves({
      statements: [],
      fromContract: tasks(true),
      contract: tasks(false),
    });
    expect(move).toMatchObject({ model: bug, table: 'tasks', rows: bugRows });
    expect(move === undefined ? '' : variantStorageMoveCheckText(move)).toContain(
      'Variant "Bug" moves from its own table "bugs" into table "tasks"',
    );
    expect(move === undefined ? '' : variantStorageMoveCheckText(move)).toContain(
      'add a data transform that copies the values of each Bug row from table "bugs" into "tasks" by "id". It must run after the steps that add the columns of Bug to "tasks" and before the step that drops "bugs" and any check over those columns, so move those steps after it.',
    );
  });

  it('pairs a renamed variant through its rename statement', () => {
    const rename: ResolvedModelRenameStatement = {
      kind: 'rename',
      entity: 'model',
      from: bug,
      to: { namespaceId: app, model: 'Defect' },
    };
    expect(
      planVariantStorageMoves({
        statements: [rename],
        fromContract: tasks(false),
        contract: tasks(true, 'Defect'),
      }).map(({ model }) => model),
    ).toEqual([bug]);
  });

  it('finds nothing when no variant changes where it is stored, when the base changes its table too, when the destination no longer manages the base table, or with no origin contract', () => {
    expect(
      [
        { fromContract: tasks(false), contract: tasks(false) },
        { fromContract: tasks(true), contract: tasks(true) },
        { fromContract: null, contract: tasks(true) },
        { fromContract: tasks(false), contract: tasks(true, 'Defect') },
        { fromContract: tasks(true), contract: tasks(false, 'Bug', 'work') },
        {
          fromContract: tasks(false),
          contract: { ...tasks(true), defaultControlPolicy: 'external' as const },
        },
      ].map((contracts) => planVariantStorageMoves({ statements: [], ...contracts })),
    ).toEqual([[], [], [], [], [], []]);
  });
});
