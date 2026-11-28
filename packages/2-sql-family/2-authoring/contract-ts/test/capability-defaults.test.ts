import type {
  ExtensionPackRef,
  FamilyPackRef,
  TargetPackRef,
} from '@internal/framework-components/components';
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
  capabilities: {},
  defaultNamespaceId: 'public',
} as const satisfies TargetPackRef<'sql', 'postgres'>;

const targetWithCapabilities = {
  ...bareTargetPack,
  capabilities: {
    db: {
      returning: true,
      defaultInInsert: true,
      lateral: true,
    },
  },
} as const;

const extensionWithCapabilities = {
  kind: 'extension',
  id: 'pgvector',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  capabilities: {
    db: { 'pgvector.cosine': true },
  },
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

    expect(contract.requiredCapabilities).toEqual({});
  });

  it('flows target-contributed capabilities through to the contract', () => {
    const contract = buildOneModelContract({
      ...testTypeLookups,
      family: sqlFamilyPack,
      target: targetWithCapabilities,
      createNamespace: createTestSqlNamespace,
    });

    expect(contract.requiredCapabilities).toEqual({
      db: {
        returning: true,
        defaultInInsert: true,
        lateral: true,
      },
    });
  });

  it('merges extension pack capabilities on top of target capabilities', () => {
    const contract = buildOneModelContract({
      ...testTypeLookups,
      family: sqlFamilyPack,
      target: targetWithCapabilities,
      extensions: { pgvector: extensionWithCapabilities },
      createNamespace: createTestSqlNamespace,
    });

    expect(contract.requiredCapabilities).toEqual({
      db: { returning: true, defaultInInsert: true, lateral: true, 'pgvector.cosine': true },
    });
  });

  it('records the required capabilities a bound definition gives after its adapter’s, each flag replacing the adapter’s', () => {
    const contract = buildBoundContract(sqlFamilyPack, bareTargetPack, {
      ...testTypeLookups,
      createNamespace: createTestSqlNamespace,
      adapter: { capabilities: { db: { returning: true, lateral: true } } },
      requiredCapabilities: { db: { lateral: false }, conn: { interactiveTransactions: true } },
    });

    expect(contract.requiredCapabilities).toEqual({
      db: { returning: true },
      conn: { interactiveTransactions: true },
    });
  });

  it('drops capability values that are not booleans', () => {
    const contract = buildOneModelContract({
      ...testTypeLookups,
      family: sqlFamilyPack,
      target: {
        ...bareTargetPack,
        capabilities: { sql: { returning: true, limit: 'yes' }, postgres: 'lateral' },
      },
      extensions: {
        pgvector: {
          ...extensionWithCapabilities,
          capabilities: { postgres: { 'pgvector.cosine': true, 'pgvector.dimensions': 3 } },
        },
      },
      createNamespace: createTestSqlNamespace,
    });

    expect(contract.requiredCapabilities).toEqual({
      sql: { returning: true },
      postgres: { 'pgvector.cosine': true },
    });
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
      capabilities: { db: { lateral: true } },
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
      extensions: { pgvector: extensionWithCapabilities },
      createNamespace: createTestSqlNamespace,
    });
    expect({ bare: bare.profileHash, decorated: decorated.profileHash }).toEqual({
      bare: 'cc89e0dd937941081070a874f13302df24d25676095cd7fc067769de61cccb48',
      decorated: '47e978e9aaeabd397566118a8f4bca49d41a7de89d5b1a7afda3146d5a039c15',
    });
  });
});
