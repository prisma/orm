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
  capabilities: [],
  defaultNamespaceId: 'public',
} as const satisfies TargetPackRef<'sql', 'postgres'>;

const targetWithCapabilities = {
  ...bareTargetPack,
  capabilities: ['db.defaultInInsert', 'db.lateral', 'db.returning'],
} as const;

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

describe('capability contribution at authoring time', () => {
  it('emits no capabilities when the target has none and the author declared none', () => {
    const contract = buildOneModelContract({
      ...testTypeLookups,
      family: sqlFamilyPack,
      target: bareTargetPack,
      createNamespace: createTestSqlNamespace,
    });

    expect(contract.requiredCapabilities).toEqual([]);
  });

  it('flows target-contributed capabilities through to the contract', () => {
    const contract = buildOneModelContract({
      ...testTypeLookups,
      family: sqlFamilyPack,
      target: targetWithCapabilities,
      createNamespace: createTestSqlNamespace,
    });

    expect(contract.requiredCapabilities).toEqual([
      'db.defaultInInsert',
      'db.lateral',
      'db.returning',
    ]);
  });

  it('takes no capabilities from an extension pack, even one that declares them', () => {
    const contract = buildOneModelContract({
      ...testTypeLookups,
      family: sqlFamilyPack,
      target: targetWithCapabilities,
      extensions: {
        pgvector: blindCast<typeof extension, 'an extension written without its types'>({
          ...extension,
          capabilities: ['db.pgvector.cosine'],
        }),
      },
      createNamespace: createTestSqlNamespace,
    });

    expect(contract.requiredCapabilities).toEqual([
      'db.defaultInInsert',
      'db.lateral',
      'db.returning',
    ]);
  });

  it('records the required capabilities a bound definition gives together with its adapter’s', () => {
    const contract = buildBoundContract(sqlFamilyPack, bareTargetPack, {
      ...testTypeLookups,
      createNamespace: createTestSqlNamespace,
      adapter: { capabilities: ['db.lateral', 'db.returning'] },
      requiredCapabilities: ['conn.interactiveTransactions'],
    });

    expect(contract.requiredCapabilities).toEqual([
      'conn.interactiveTransactions',
      'db.lateral',
      'db.returning',
    ]);
  });

  it('refuses a target whose capabilities are not a list of keys, naming it', () => {
    expect(() =>
      buildOneModelContract({
        ...testTypeLookups,
        family: sqlFamilyPack,
        target: blindCast<typeof bareTargetPack, 'a target written without its types'>({
          ...bareTargetPack,
          capabilities: { db: { returning: true } },
        }),
        createNamespace: createTestSqlNamespace,
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message: expect.stringContaining(
          'The component "postgres" declares capabilities that are not a list of capability keys',
        ),
      }),
    );
  });

  it('rejects an author-supplied `capabilities` block at the type level', () => {
    // Negative-type assertion: the `defineContract` input shape no longer
    // accepts a `capabilities` field. Capabilities flow exclusively through
    // component descriptors (target / extension packs at build time;
    // adapter / driver at CLI emit time). Passing the field is a TS error.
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
    const decorated = buildOneModelContract({
      ...testTypeLookups,
      family: sqlFamilyPack,
      target: targetWithCapabilities,
      extensions: { pgvector: extension },
      createNamespace: createTestSqlNamespace,
    });
    expect({ bare: bare.profileHash, decorated: decorated.profileHash }).toEqual({
      bare: '67feb08173c52ded68d78fc12ab21d028c4bb9a0b90d162f518e67a8bad4c589',
      decorated: '0b2710e311080cd7f00f30c5824f635bb460cfa50d6c2054acde0131e08af3aa',
    });
  });
});
