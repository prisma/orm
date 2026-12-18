import type { ContractModelBase } from '@prisma/orm-framework/contract/types';
import { describe, expect, it } from 'vitest';
import type { ModelCollections } from '../../src/collections';
import { planJoins } from '../../src/joins';
import type { FoundModel } from '../../src/models/model-lookup';
import type { OrmCollection } from '../../src/orm';

const user: FoundModel = {
  kind: 'found',
  name: 'User',
  namespaceId: 'public',
  model: { fields: {}, relations: {} } as unknown as ContractModelBase,
};

function sessionWithUserRelation(to: Record<string, string>): FoundModel {
  return {
    kind: 'found',
    name: 'Session',
    namespaceId: 'public',
    model: {
      fields: {},
      relations: {
        user: { to, cardinality: 'N:1', on: { localFields: ['userId'], targetFields: ['id'] } },
      },
    } as unknown as ContractModelBase,
  };
}

function recordingCollection(included: string[]): OrmCollection {
  const collection = {
    include(relation: string) {
      included.push(relation);
      return collection;
    },
  };
  return collection as unknown as OrmCollection;
}

const collections = { model: () => user } as unknown as ModelCollections;
const join = { user: { on: { from: 'userId', to: 'id' }, relation: 'one-to-one' as const } };

function plan(session: FoundModel) {
  const includeCalls: string[] = [];
  const logged: string[] = [];
  const { included } = planJoins(
    recordingCollection(includeCalls),
    session,
    join,
    collections,
    (...args) => logged.push(args.map(String).join(' ')),
  );
  return { included, includeCalls, logged };
}

describe('planJoins', () => {
  it('serves a join with include when the relation is in the same contract space', () => {
    expect(plan(sessionWithUserRelation({ namespace: 'public', model: 'User' }))).toEqual({
      included: [{ relation: 'user', key: 'user' }],
      includeCalls: ['user'],
      logged: [],
    });
  });

  it('leaves a join to Better Auth when the matching relation points into another contract space', () => {
    expect(
      plan(sessionWithUserRelation({ namespace: 'public', model: 'User', space: 'other' })),
    ).toEqual({
      included: [],
      includeCalls: [],
      logged: [
        'Join of "user" on "Session" runs as separate queries: the contract declares no relation from Session.userId to user.id. Declare the relation to join in one query.',
      ],
    });
  });
});
