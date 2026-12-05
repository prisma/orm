import type { FamilyPackRef, TargetPackRef } from '@internal/framework-components/components';
import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { testTypeLookups } from '../../../1-core/contract/test/test-type-lookups';
import { defineContract, field, model } from '../src/contract-builder';
import { RelationBuilder } from '../src/contract-dsl';
import { columnDescriptor } from './helpers/column-descriptor';

const LATER = 'later' as unknown as FutureCase;

const family: FamilyPackRef<'sql'> = {
  kind: 'family',
  id: 'sql',
  familyId: 'sql',
  version: '0.0.1',
};
const target: TargetPackRef<'sql', 'postgres'> = {
  kind: 'target',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  defaultNamespaceId: 'public',
};
const int4 = columnDescriptor('pg/int4@1');

function contractWith(relation: RelationBuilder) {
  const User = model('User', { fields: { id: field.column(int4).id() } }).relations({
    later: relation,
  });
  return () =>
    defineContract({
      ...testTypeLookups,
      family,
      target,
      createNamespace: createTestSqlNamespace,
      models: { User },
    });
}

describe('relation state this version cannot read', () => {
  it('refuses a relation of a kind written by hand', () => {
    const relation = new RelationBuilder({
      kind: LATER,
      toModel: { kind: 'relationModelName', source: 'string', modelName: 'User' },
    });
    expect(contractWith(relation)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.RELATION_INVALID',
        message:
          'Relation "User.later" is of kind "later", which this version does not read. Build it with rel.belongsTo(), rel.hasMany(), rel.hasOne() or rel.manyToMany().',
      }),
    );
  });

  it('refuses a relation whose model is named in a form written by hand', () => {
    const relation = new RelationBuilder({
      kind: 'hasMany',
      toModel: { kind: LATER, source: 'later' },
      by: 'id',
    });
    expect(contractWith(relation)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.RELATION_INVALID',
        message:
          'Relation "User.later" names its model in a form of kind "later", which this version does not read. Build it with rel.belongsTo(), rel.hasMany(), rel.hasOne() or rel.manyToMany().',
      }),
    );
  });

  it('refuses a target ref whose source was written by hand', () => {
    const define = () =>
      defineContract({
        ...testTypeLookups,
        family,
        target,
        createNamespace: createTestSqlNamespace,
        models: {
          User: model('User', { fields: { id: field.column(int4).id() } }),
          Post: model('Post', {
            fields: { id: field.column(int4).id(), userId: field.column(int4) },
          }).sql(({ cols, constraints }) => ({
            foreignKeys: [
              constraints.foreignKey(cols.userId, {
                ...constraints.ref('User', 'id'),
                source: 'later',
              }),
            ],
          })),
        },
      });
    expect(define).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.FOREIGN_KEY_INVALID',
        message:
          'The target ref to "User.id" has the source "later", which this version does not read. Make target refs with constraints.ref().',
      }),
    );
  });
});
