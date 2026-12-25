import type { BetterAuthOptions } from '@better-auth/core';
import { twoFactor } from 'better-auth/plugins';
import { beforeAll, describe, expect, it } from 'vitest';
import { contractMessage } from '../../src/contract/message';
import type { SqlContract } from '../../src/models/model-lookup';
import { useContractFixture } from '../helpers/contract-fixture';
import { compare, pslForConfiguration } from '../helpers/printed-psl';

const fixture = useContractFixture();
let emptyContract: SqlContract;
let coreContract: SqlContract;

beforeAll(async () => {
  emptyContract = fixture().emptyContract('sqlite');
  coreContract = await fixture().contractOf('sqlite', pslForConfiguration(emptyContract, {}));
});

const contractOf = (psl: string) => fixture().contractOf('sqlite', psl);

describe('contractMessage', () => {
  it('is undefined when the contract holds everything', () => {
    expect(contractMessage(compare(coreContract, {}))).toBeUndefined();
  });

  it('lists the models and fields to add', () => {
    const message = contractMessage(compare(coreContract, { plugins: [twoFactor()] }));
    expect(message).toBe(`Your Prisma contract is missing models or fields that Better Auth needs.

Add to your contract:

model User {
  twoFactorEnabled Boolean?
  twoFactors       TwoFactor[]
}

model TwoFactor {
  id                      String    @id
  secret                  String
  backupCodes             String
  userId                  String
  user                    User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  verified                Boolean?
  failedVerificationCount Int?
  lockedUntil             DateTime?

  @@index([secret])
  @@index([userId])
  @@map("twoFactor")
}

Then run \`prisma contract emit\` and update your database.`);
  });

  it('lists fields to change and fields Better Auth does not write, with its own first line', async () => {
    const serial: BetterAuthOptions = { advanced: { database: { generateId: 'serial' } } };
    const psl = pslForConfiguration(emptyContract, serial)
      .replace(/(model User \{\n\s+id\s+)Int\s+@id @default\(autoincrement\(\)\)/, '$1String @id')
      .replace(/emailVerified Boolean/, 'emailVerified String ')
      .replace(/(model Session \{\n)/, '$1  nickname String\n');
    const message = contractMessage(compare(await contractOf(psl), serial));
    expect(message).toBe(`Your Prisma contract does not match what Better Auth needs.

Change in your contract:

  User.id: must be \`id Int @id @default(autoincrement())\`
  User.emailVerified: must be \`Boolean\` (found sqlite/text@1)

Fields Better Auth does not write:

  Session.nickname: make it optional or give it a default

Then run \`prisma contract emit\` and update your database.`);
  });

  it('names two models whose names differ only in the case of the first letter, and prints no PSL', () => {
    const options: BetterAuthOptions = {
      plugins: [
        {
          id: 'upper-user',
          schema: { upperUser: { modelName: 'User', fields: { note: { type: 'string' } } } },
        },
      ],
    };
    expect(contractMessage(compare(emptyContract, options))).toBe(
      `Better Auth's models "user" and "User" have names that differ only in the case of the first letter, which this adapter does not support. Set a different "modelName" on all but one of them in your Better Auth configuration.`,
    );
  });

  it('gives the full type, with ?, for an optional field with a wrong type', async () => {
    const psl = pslForConfiguration(emptyContract, {}).replace(
      /image(\s+)String\?/,
      'image$1Int    ',
    );
    expect(
      contractMessage(compare(await contractOf(psl), {})),
    ).toBe(`Your Prisma contract does not match what Better Auth needs.

Change in your contract:

  User.image: must be \`String?\` (found sqlite/integer@1)

Then run \`prisma contract emit\` and update your database.`);
  });

  it('asks for an optional field Better Auth can write null to to be optional', async () => {
    const psl = pslForConfiguration(emptyContract, {}).replace(
      /image(\s+)String\?/,
      'image$1String @default("")',
    );
    expect(
      contractMessage(compare(await contractOf(psl), {})),
    ).toBe(`Your Prisma contract does not match what Better Auth needs.

Change in your contract:

  User.image: must be \`String?\`, because Better Auth can write null to it

Then run \`prisma contract emit\` and update your database.`);
  });

  it('prints NoAction with a note for referential actions Prisma 8 refuses', () => {
    const options: BetterAuthOptions = {
      plugins: [
        {
          id: 'actions',
          schema: {
            grant: {
              fields: {
                ownerId: {
                  type: 'string',
                  references: { model: 'user', field: 'id', onDelete: 'set null' },
                },
                editorId: {
                  type: 'string',
                  required: false,
                  references: { model: 'user', field: 'id', onDelete: 'set default' },
                },
              },
            },
          },
        },
      ],
    };
    const message = contractMessage(compare(coreContract, options)) ?? '';
    expect(message).toContain('onDelete: NoAction)');
    expect(message).not.toContain('SetNull');
    expect(message).not.toContain('SetDefault');
    expect(message).toContain(`Notes:

  Grant.ownerId: Better Auth asks for onDelete set null, which needs an optional field; NoAction is used instead
  Grant.editorId: Better Auth asks for onDelete set default, which needs a default; NoAction is used instead

Then run`);
  });
});

describe('contractMessage on postgres', () => {
  it('asks for a table when a model is read from a view, as the only change to the model', async () => {
    const contract = await fixture().contractOf(
      'postgres',
      pslForConfiguration(fixture().emptyContract('postgres'), {}),
    );
    const { public: domain } = contract.domain.namespaces;
    const session = domain?.models['Session'];
    if (domain === undefined || session === undefined) throw new Error('No model Session');
    const { table: _, ...storage } = session.storage;
    const fromView = {
      ...contract,
      domain: {
        namespaces: {
          public: {
            ...domain,
            models: {
              ...domain.models,
              Session: { ...session, fields: {}, storage: { ...storage, view: 'sessions' } },
            },
          },
        },
      },
    };
    expect(contractMessage(compare(fromView, {}))).toBe(
      [
        'Your Prisma contract does not match what Better Auth needs.',
        '',
        'Change in your contract:',
        '',
        '  Session: must be stored in a table, because Better Auth writes to it, and nothing writes to a view (it is read from the view "sessions")',
        '',
        'Then run `prisma contract emit` and update your database.',
      ].join('\n'),
    );
  });

  it('lists a model in more than one namespace as a change', async () => {
    const empty = fixture().emptyContract('postgres');
    const authModels = pslForConfiguration(empty, {}, { namespace: 'auth' });
    const contract = await fixture().contractOf(
      'postgres',
      `${authModels}\nmodel User {\n  id String @id\n}\n`,
    );
    expect(
      contractMessage(compare(contract, {})),
    ).toBe(`Your Prisma contract does not match what Better Auth needs.

Change in your contract:

  Model "User" is in more than one namespace of your Prisma contract (auth, public). Set the adapter's "namespace" option.

Then run \`prisma contract emit\` and update your database.`);
  });
});
