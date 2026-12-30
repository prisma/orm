import { describe, expect, it } from 'vitest';
import { createIndex, fillField } from '../src/core/migrations/migration-factories';
import { deserializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';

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
        fix: expect.stringContaining('restore it from version control'),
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

  it('says to upgrade when a newer release wrote the migration', () => {
    expect(() => deserializeMongoOps([{ ...fill, laterField: true }], location)).toThrow(
      expect.objectContaining({
        why: expect.stringContaining('laterField must be removed'),
        fix: expect.stringContaining(
          'If a newer release of Prisma wrote this migration, upgrade Prisma',
        ),
        nextActions: [
          {
            kind: 'user-choice',
            label: expect.stringContaining('restore it from version control'),
          },
          { kind: 'user-choice', label: expect.stringContaining('upgrade Prisma') },
          {
            kind: 'edit-file',
            label: expect.stringMatching(
              /^If no database has applied this migration.*the fields the format defines/,
            ),
          },
          {
            kind: 'run-command',
            label:
              'After you corrected migration.ts, which is right only if no database has applied the migration, run the file, which writes ops.json again',
            command: 'node <migration folder>/migration.ts',
          },
          {
            kind: 'user-choice',
            label: expect.stringMatching(
              /^If a database has applied the migration, leave its files as they are/,
            ),
          },
          {
            kind: 'open-url',
            label: 'If a database has applied the migration, follow the steps for going around it',
            url: 'https://www.prisma.io/docs/orm/reference/error-reference#going-around-a-mongodb-migration-that-a-database-has-applied',
          },
          { kind: 'user-choice', label: expect.stringContaining('report it') },
        ],
      }),
    );
  });

  it('names no migration.ts for a migration that an extension ships', () => {
    let caught: unknown;
    try {
      deserializeMongoOps([{ ...fill, laterField: true }], { ...location, space: 'audit' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      fix: expect.stringMatching(
        /leave its files as they are, and ask the author of the extension for a release with a migration that goes around this one/,
      ),
      nextActions: [
        { label: expect.stringContaining('restore it from version control') },
        { label: expect.stringContaining('upgrade Prisma') },
        {
          label: expect.stringMatching(
            /^This migration belongs to an extension, so leave its files as they are, and ask the author/,
          ),
        },
        {
          label:
            'Once the extension has a release that goes around this migration, install that release',
        },
        {
          label:
            'Once a release that goes around this migration is installed, write its new migration into your project, with the --config of this command if it had one',
          command: '{bin} contract emit',
        },
        { label: expect.stringMatching(/^Once the new migration .* run the command again/) },
      ],
    });
    expect(JSON.stringify(caught)).not.toContain('migration.ts');
  });

  it("does not take Prisma's own collections for an extension", () => {
    expect(() =>
      deserializeMongoOps([{ ...fill, laterField: true }], { ...location, space: '_prisma' }),
    ).toThrow(
      expect.objectContaining({ fix: expect.not.stringContaining('author of the extension') }),
    );
  });

  it('counts operations from the start of the list when it is given no migrations', () => {
    expect(() => deserializeMongoOps([fill, withUnknownIndexKey(index)])).toThrow(
      expect.objectContaining({
        why: expect.stringMatching(/^Operation 1 \(".*"\) is not in a format/),
      }),
    );
  });
});
