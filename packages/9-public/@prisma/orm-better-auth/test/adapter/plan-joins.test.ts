import { extensionModel } from '@prisma/orm-family-sql/contract-ts/contract-builder';
import type { ExtensionPackRef } from '@prisma/orm-framework/components';
import {
  defineContract,
  field,
  model,
  postgres18,
  rel,
} from '@prisma/orm-postgres/contract-builder';
import { describe, expect, it } from 'vitest';
import { createModelCollections } from '../../src/collections';
import { planJoins } from '../../src/joins';
import type { OrmCollection } from '../../src/orm';

const pgText = { codecId: 'pg/text@1', dataType: 'pg/text', nullable: false } as const;

const authPack: ExtensionPackRef<'sql', 'postgres'> = {
  kind: 'extension',
  id: 'auth',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
};

const User = model('User', { fields: { id: field.column(pgText).id() } }).sql({ table: 'user' });

const OtherSpaceUser = extensionModel(
  'User',
  { namespace: 'public', fields: { id: field.column(pgText).id() }, table: 'user' },
  'auth',
);

const sessionFields = { id: field.column(pgText).id(), userId: field.column(pgText) };

const sameSpace = defineContract({
  requiredCapabilities: postgres18,
  models: {
    User,
    Session: model('Session', {
      fields: sessionFields,
      relations: { user: rel.belongsTo(User, { from: 'userId', to: 'id' }) },
    }).sql({ table: 'session' }),
  },
});

const otherSpace = defineContract({
  requiredCapabilities: postgres18,
  extensions: { auth: authPack },
  models: {
    User,
    Session: model('Session', {
      fields: sessionFields,
      relations: { user: rel.belongsTo(OtherSpaceUser, { from: 'userId', to: 'id' }) },
    }).sql({ table: 'session' }),
  },
});

function recordingCollection(included: string[]): OrmCollection {
  const collection = {
    include(relation: string) {
      included.push(relation);
      return collection;
    },
  };
  return collection as unknown as OrmCollection;
}

function plan(contract: typeof sameSpace | typeof otherSpace) {
  const collections = createModelCollections(contract, undefined);
  const includeCalls: string[] = [];
  const logged: string[] = [];
  const { included } = planJoins(
    recordingCollection(includeCalls),
    collections.model('session'),
    { user: { on: { from: 'userId', to: 'id' }, relation: 'one-to-one' } },
    collections,
    (...args) => logged.push(args.map(String).join(' ')),
  );
  return { included, includeCalls, logged };
}

describe('planJoins', () => {
  it('serves a join with include when the relation is in the same contract space', () => {
    expect(plan(sameSpace)).toEqual({
      included: [{ relation: 'user', key: 'user' }],
      includeCalls: ['user'],
      logged: [],
    });
  });

  it('leaves a join to Better Auth when the matching relation points into another contract space', () => {
    expect(plan(otherSpace)).toEqual({
      included: [],
      includeCalls: [],
      logged: [
        'Join of "user" on "Session" runs as separate queries: relation "user" points into contract space "auth", which a query cannot follow.',
      ],
    });
  });
});
