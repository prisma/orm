import { structuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { createIndex, fillField } from '../src/core/migrations/migration-factories';
import {
  deserializeMongoOp,
  deserializeMongoOps,
} from '../src/core/migrations/mongo-ops-serializer';

const index: Record<string, unknown> & { readonly id: string } = JSON.parse(
  JSON.stringify(createIndex('users', [{ field: 'email', direction: 1 }], { unique: true })),
);
const fill = JSON.parse(
  JSON.stringify(fillField({ collection: 'users', field: 'status', value: 'active' })),
);

function withUnknownIndexKey(op: Record<string, unknown>) {
  const copy = structuredClone(op) as {
    execute: [{ command: { keys: [Record<string, unknown>] } }];
  };
  copy.execute[0].command.keys[0]['zzz'] = 1;
  return copy;
}

const location = {
  space: 'app',
  migrations: [
    { dirName: '20260101T0000_first', operationCount: 1 },
    { dirName: '20260102T0000_second', operationCount: 1 },
  ],
};

describe('a refused Mongo operation names where it is', () => {
  it('names the migration, the operation and the path of the key from the operation', () => {
    expect(() => deserializeMongoOps([fill, withUnknownIndexKey(index)], location)).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.INVALID_OPERATION_ENTRY',
        why: `In migration "20260102T0000_second" of space "app": Operation 0 ("${index.id}") is not in a format this release of Prisma reads: at execute[0].command: Invalid createIndex command: keys[0].zzz must be removed.`,
        nextActions: [
          {
            kind: 'edit-file',
            label:
              "If the migration's migration.ts builds this operation, change it so the operation holds only the fields the format defines, and emit the migration again.",
          },
          {
            kind: 'user-choice',
            label: 'If ops.json was edited by hand, restore it from version control.',
          },
          {
            kind: 'user-choice',
            label:
              'Otherwise Prisma wrote an operation it cannot read, which is a bug in Prisma: please report it with the operation.',
          },
        ],
        meta: expect.objectContaining({
          index: 0,
          operationId: index.id,
          dirName: '20260102T0000_second',
          spaceId: 'app',
          path: 'execute[0].command',
        }),
      }),
    );
  });

  it('counts operations from the start of the list when it is given no migrations', () => {
    expect(() => deserializeMongoOps([fill, withUnknownIndexKey(index)])).toThrow(
      expect.objectContaining({
        why: expect.stringMatching(/^Operation 1 \(".*"\) is not in a format/),
      }),
    );
  });

  it('keeps the next actions of the refusal it adds a place to', () => {
    const nextActions = [
      { kind: 'user-choice', label: 'Remove the key' },
      { kind: 'run-command', label: 'Then emit the migration again', command: 'node migration.ts' },
    ] as const;
    class RefusedCommand {
      get kind(): string {
        throw structuredError('MIGRATION.INVALID_OPERATION_ENTRY', 'The command is refused', {
          nextActions,
        });
      }
    }
    const refused = {
      id: 'op',
      label: 'an operation',
      operationClass: 'additive',
      precheck: [],
      execute: [
        {
          description: 'a step',
          command: new RefusedCommand(),
        },
      ],
      postcheck: [],
    };

    expect(() => deserializeMongoOp(refused)).toThrow(
      expect.objectContaining({
        message: 'The command is refused',
        nextActions,
        meta: { at: ['execute[0]', 'command'] },
      }),
    );
  });
});
