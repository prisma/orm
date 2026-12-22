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
  /** The value of `type` in the variant's rows; `bug` by default. */
  readonly value?: string;
}

/** `Task` in table `tasks`, discriminated by `type`, with `Bug` and `Chore`. */
function tasks(
  bug: VariantSpec | undefined,
  chore: VariantSpec,
  base: Readonly<Record<string, string>> = {},
): Contract<SqlStorage> {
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
                ...Object.fromEntries(
                  Object.keys(base).map((field) => [field, { nullable: true, type: text }]),
                ),
              },
              relations: {},
              discriminator: { field: 'type' },
              variants: {
                ...(bug === undefined
                  ? {}
                  : { [bug.value ?? 'bug']: { namespace: app, model: 'Bug' } }),
                chore: { namespace: app, model: 'Chore' },
              },
              storage: {
                table: 'tasks',
                namespaceId: 'app',
                fields: {
                  id: { column: 'id' },
                  type: { column: 'type' },
                  ...Object.fromEntries(
                    Object.entries(base).map(([field, column]) => [field, { column }]),
                  ),
                },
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

  it("clears the variant's rows by the value they hold after the plan converts it", () => {
    expect(
      clears(tasks({ fields: { remark: 'remark' }, value: 'defect' }, chore)).map(
        ({ rows }) => rows,
      ),
    ).toEqual([{ discriminatorColumn: 'type', values: ['defect'] }]);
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
    expect(
      planVariantColumnClears({
        statements: [],
        fromContract: tasks({ fields: { note: 'note' } }, chore, { title: 'note' }),
        contract: tasks({ fields: { remark: 'remark' } }, chore, { title: 'note' }),
      }),
    ).toEqual([]);
  });

  it('clears a variant that moves to a table of its own from the columns other variants keep, after the copy', () => {
    expect(
      clears(tasks({ fields: { note: 'note' }, table: 'bugs' }, chore)).map(
        ({ column, rows, keepDataAdvice }) => ({ column, rows, keepDataAdvice }),
      ),
    ).toEqual([
      {
        column: 'note',
        rows: { discriminatorColumn: 'type', values: ['bug'] },
        keepDataAdvice:
          'Variant "Bug" moves to a table of its own, "bugs", and the check at the start of the migration stops it while "tasks" holds a row of "Bug". A hand-written copy of those rows into "bugs" runs before this step, which then clears the copied values from column "note" of "tasks".',
      },
    ]);
  });

  it('clears nothing for a variant that moves to a table of its own from columns only it used, or for a removed variant', () => {
    expect(
      [
        tasks({ fields: { note: 'note', severity: 'severity' }, table: 'bugs' }, chore),
        tasks(undefined, chore),
      ].map((contract) =>
        planVariantColumnClears({
          statements: [],
          fromContract: tasks({ fields: { note: 'note', severity: 'severity' } }, chore),
          contract,
        }).map(({ column }) => column),
      ),
    ).toEqual([['note'], []]);
  });
});
