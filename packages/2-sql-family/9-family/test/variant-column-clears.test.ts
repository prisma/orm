import {
  asNamespaceId,
  type Contract,
  type ContractModelBase,
  profileHash,
  type StorageHashBase,
} from '@internal/contract/types';
import { SqlStorage, StorageTable } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../1-core/contract/test/test-support';
import { planVariantColumnClears } from '../src/core/migrations/variant-column-clears';

const app = asNamespaceId('app');
const text = { kind: 'scalar', codecId: 'test/text@1' } as const;
const textColumn = { dataType: 'test/text', codecId: 'test/text@1', nullable: true };

interface VariantSpec {
  /** Each field, with the column of `tasks` it is stored in. */
  readonly fields: Readonly<Record<string, string>>;
  readonly table?: string;
}

/** `Task` in table `tasks`, discriminated by `type`, with `Bug` and `Chore`. */
function tasks(bug: VariantSpec | undefined, chore: VariantSpec): Contract<SqlStorage> {
  const variant = (spec: VariantSpec): ContractModelBase => ({
    fields: Object.fromEntries(
      Object.keys(spec.fields).map((field) => [field, { nullable: true, type: text }]),
    ),
    relations: {},
    base: { namespace: app, model: 'Task' },
    storage: {
      table: spec.table ?? 'tasks',
      namespaceId: 'app',
      fields: Object.fromEntries(
        Object.entries(spec.fields).map(([field, column]) => [field, { column }]),
      ),
    },
  });
  const shared = [bug, chore].flatMap((spec) =>
    spec === undefined || spec.table !== undefined ? [] : Object.values(spec.fields),
  );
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
              tasks: new StorageTable({
                columns: {
                  id: { ...textColumn, nullable: false },
                  type: { ...textColumn, nullable: false },
                  ...Object.fromEntries(shared.map((column) => [column, textColumn])),
                },
                primaryKey: { columns: ['id'] },
                uniques: [],
                indexes: [],
                foreignKeys: [],
              }),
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
                ...(bug === undefined ? {} : { bug: { namespace: app, model: 'Bug' } }),
                chore: { namespace: app, model: 'Chore' },
              },
              storage: {
                table: 'tasks',
                namespaceId: 'app',
                fields: { id: { column: 'id' }, type: { column: 'type' } },
              },
            },
            ...(bug === undefined ? {} : { Bug: variant(bug) }),
            Chore: variant(chore),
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

const chore = { fields: { note: 'note' } };
const origin = tasks({ fields: { note: 'note' } }, chore);

function clears(contract: Contract<SqlStorage>) {
  return planVariantColumnClears({ statements: [], fromContract: origin, contract });
}

describe('planVariantColumnClears', () => {
  it("clears a variant's field from a column another variant keeps", () => {
    expect(clears(tasks({ fields: { remark: 'remark' } }, chore))).toEqual([
      {
        field: { namespaceId: app, model: 'Bug', field: 'note' },
        namespaceId: 'app',
        table: 'tasks',
        column: 'note',
        rows: { discriminatorColumn: 'type', values: ['bug'] },
        keepDataAdvice:
          'Column "note" of "tasks" also stores field "Chore.note", so it stays, and a rename of "Bug.note" cannot move it either: `--rename Bug.note:<new name>` is refused for that reason. Moving the values of one field out of a column it shares with others is a data migration, which a plan does not write. To keep the data with `prisma migration plan`, write this change as a hand-written migration instead: run `prisma migration new`; then, in the operations of the migration.ts it writes, rewrite the values of field "Bug.note" in column "note" into the column that now stores them yourself, with the other operations of the change; then run that migration.ts to emit its ops.json.',
      },
    ]);
  });

  it('clears nothing when the variant keeps a field in the column, or the column goes', () => {
    expect(
      [
        tasks({ fields: { memo: 'note' } }, chore),
        tasks({ fields: { note: 'note' } }, chore),
        tasks({ fields: {} }, { fields: {} }),
      ].map(clears),
    ).toEqual([[], [], []]);
  });

  it('clears nothing from a column the base stores a field in, since the variant rows still hold that field', () => {
    const withTitle = (contract: Contract<SqlStorage>): Contract<SqlStorage> => {
      const task = contract.domain.namespaces[app]?.models['Task'];
      if (task === undefined || !('fields' in task.storage)) throw new Error('no Task');
      return {
        ...contract,
        domain: {
          namespaces: {
            [app]: {
              models: {
                ...contract.domain.namespaces[app]?.models,
                Task: {
                  ...task,
                  storage: {
                    ...task.storage,
                    fields: { ...task.storage.fields, title: { column: 'note' } },
                  },
                },
              },
            },
          },
        },
      };
    };
    expect(
      planVariantColumnClears({
        statements: [],
        fromContract: withTitle(origin),
        contract: withTitle(tasks({ fields: { remark: 'remark' } }, chore)),
      }),
    ).toEqual([]);
  });

  it('clears nothing for a variant that moves to a table of its own, or that is removed', () => {
    expect(
      [tasks({ fields: { note: 'note' }, table: 'bugs' }, chore), tasks(undefined, chore)].map(
        clears,
      ),
    ).toEqual([[], []]);
  });
});
