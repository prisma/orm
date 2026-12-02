import type {
  ExtensionPackRef,
  FamilyPackRef,
  TargetPackRef,
} from '@internal/framework-components/components';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../../1-core/contract/test/test-support';
import { testTypeLookups } from '../../../1-core/contract/test/test-type-lookups';
import { buildBoundContract, defineContract, field, model } from '../src/contract-builder';
import { columnDescriptor } from './helpers/column-descriptor';

const int4Column = columnDescriptor('pg/int4@1');
const textColumn = columnDescriptor('pg/text@1');

const sqlFamilyPack = {
  kind: 'family',
  id: 'sql',
  familyId: 'sql',
  version: '0.0.1',
} as const satisfies FamilyPackRef<'sql'>;

const bareTargetPack = {
  kind: 'target',
  id: 'postgres',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  defaultNamespaceId: 'public',
} as const satisfies TargetPackRef<'sql', 'postgres'>;

const targetWithCapabilities = blindCast<
  typeof bareTargetPack,
  'a target written for a release whose targets declared capabilities'
>({
  ...bareTargetPack,
  capabilities: ['db.defaultInInsert', 'db.lateral', 'db.returning'],
});

const extension = {
  kind: 'extension',
  id: 'pgvector',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
} as const satisfies ExtensionPackRef<'sql', 'postgres'>;

function buildOneModelContract(args: Parameters<typeof defineContract>[0]) {
  return defineContract(args, () => ({
    models: {
      User: model('User', {
        fields: {
          id: field.column(int4Column).id(),
          email: field.column(textColumn),
        },
      }).sql({ table: 'user' }),
    },
  }));
}

describe('required capabilities at authoring time', () => {
  it('emits no capabilities when the target has none and the author declared none', () => {
    const contract = buildOneModelContract({
      ...testTypeLookups,
      family: sqlFamilyPack,
      target: bareTargetPack,
      createNamespace: createTestSqlNamespace,
    });

    expect(contract.requiredCapabilities).toEqual([]);
  });

  it('adds no capability the target, an extension or the adapter declares to the author’s list, sorted', () => {
    const contract = buildBoundContract(sqlFamilyPack, targetWithCapabilities, {
      ...testTypeLookups,
      createNamespace: createTestSqlNamespace,
      extensions: {
        pgvector: blindCast<typeof extension, 'an extension written without its types'>({
          ...extension,
          capabilities: ['db.pgvector.cosine'],
        }),
      },
      adapter: blindCast<{ readonly types?: undefined }, 'an adapter written without its types'>({
        capabilities: ['db.lateral'],
      }),
      requiredCapabilities: ['db.returning', 'conn.interactiveTransactions', 'db.returning'],
    });

    expect(contract.requiredCapabilities).toEqual(['conn.interactiveTransactions', 'db.returning']);
  });

  it('rejects an author-supplied `capabilities` block at the type level', () => {
    buildOneModelContract({
      ...testTypeLookups,
      family: sqlFamilyPack,
      target: bareTargetPack,
      createNamespace: createTestSqlNamespace,
      // @ts-expect-error — `capabilities` was removed from the `defineContract` input.
      capabilities: ['db.lateral'],
    });
  });

  it('hashes the capabilities the contract lists into its profile hash', () => {
    const bare = buildOneModelContract({
      ...testTypeLookups,
      family: sqlFamilyPack,
      target: bareTargetPack,
      createNamespace: createTestSqlNamespace,
    });
    const decorated = buildBoundContract(sqlFamilyPack, bareTargetPack, {
      ...testTypeLookups,
      extensions: { pgvector: extension },
      requiredCapabilities: ['db.returning', 'db.lateral', 'db.defaultInInsert'],
      createNamespace: createTestSqlNamespace,
    });
    expect({ bare: bare.profileHash, decorated: decorated.profileHash }).toEqual({
      bare: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
      decorated: '0b2710e311080cd7f00f30c5824f635bb460cfa50d6c2054acde0131e08af3aa',
    });
  });
});
