import { computeStorageHash } from '@internal/contract/hashing';
import {
  type Contract,
  coreHash,
  profileHash,
  UNBOUND_NAMESPACE_ID,
} from '@internal/contract/types';
import type {
  AuthoringContributions,
  AuthoringEntityTypeFactoryOutput,
} from '@internal/framework-components/authoring';
import type {
  ContractSpace,
  ControlFamilyDescriptor,
  ControlTargetDescriptor,
} from '@internal/framework-components/control';
import { createControlStack } from '@internal/framework-components/control';
import type { SqlNameUniqueAcrossNamespacesOutput } from '@internal/sql-contract/entity-handle-lowering-hook';
import { normalizeSqlStorage } from '@internal/sql-contract/normal-form';
import { SqlStorage } from '@internal/sql-contract/types';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { createTestSqlNamespace } from '../../1-core/contract/test/test-support';
import { createSqlFamilyInstance } from '../src/core/control-instance';
import type { SqlControlExtensionDescriptor } from '../src/core/migrations/types';

const uniqueAcrossNamespaces = {
  factory: () => undefined,
  nameUniqueAcrossNamespaces: true,
} as const satisfies AuthoringEntityTypeFactoryOutput<never, undefined> &
  SqlNameUniqueAcrossNamespacesOutput;

const authoring: AuthoringContributions = {
  entityTypes: {
    extension: { kind: 'entity', discriminator: 'extension', output: uniqueAcrossNamespaces },
    role: { kind: 'entity', discriminator: 'role', output: { factory: () => undefined } },
  },
};

type Declared = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>;

function packContract(declared: Declared): Contract<SqlStorage> {
  const entriesOf = (kinds: Readonly<Record<string, readonly string[]>>) => ({
    table: {},
    ...Object.fromEntries(
      Object.entries(kinds).map(([kind, names]) => [
        kind,
        Object.fromEntries(names.map((name) => [name, { kind, name }])),
      ]),
    ),
  });
  const hashBody = {
    namespaces: Object.fromEntries(
      Object.entries(declared).map(([id, kinds]) => [id, { id, entries: entriesOf(kinds) }]),
    ),
  };
  const hash = computeStorageHash({
    storage: hashBody,
    normalizeStorage: normalizeSqlStorage,
  });
  return {
    target: 'postgres',
    targetFamily: 'sql',
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    requiredCapabilities: [],
    extensions: {},
    meta: {},
    profileHash: profileHash('pack-entity-declarations'),
    storage: new SqlStorage({
      namespaces: Object.fromEntries(
        Object.entries(declared).map(([id, kinds]) => [
          id,
          createTestSqlNamespace({ id, entries: entriesOf(kinds) }),
        ]),
      ),
      storageHash: coreHash(hash),
    }),
  };
}

function pack(id: string, declared: Declared): SqlControlExtensionDescriptor<'postgres'> {
  const contractJson = Object.assign(packContract(declared), { formatVersion: 1 });
  const space: ContractSpace<Contract<SqlStorage>> = {
    contractJson,
    migrations: [],
    headRef: { hash: contractJson.storage.storageHash, invariants: [] },
  };
  return {
    kind: 'extension',
    id,
    familyId: 'sql',
    targetId: 'postgres',
    version: '0.0.1',
    contractSpace: space,
    create: () => ({ familyId: 'sql', targetId: 'postgres' }),
  };
}

function load(extensions: readonly SqlControlExtensionDescriptor<'postgres'>[]) {
  return createSqlFamilyInstance(
    createControlStack({
      family: {
        kind: 'family',
        id: 'sql',
        familyId: 'sql',
        version: '0.0.1',
        create: (() => ({})) as unknown as ControlFamilyDescriptor<'sql'>['create'],
        emission: {
          id: 'sql',
          generateStorageType: () => '{ readonly storageHash: StorageHash }',
          generateModelStorageType: () => 'Record<string, never>',
          getFamilyImports: () => [],
          getFamilyTypeAliases: () => '',
          getTypeMapsExpression: () => 'unknown',
          getContractWrapper: (base: string) => `export type Contract = ${base};`,
        },
      },
      target: {
        kind: 'target',
        id: 'postgres',
        version: '0.0.1',
        familyId: 'sql',
        targetId: 'postgres',
        defaultNamespaceId: 'public',
        authoring,
        create: () => ({ familyId: 'sql', targetId: 'postgres' }),
      } as ControlTargetDescriptor<'sql', 'postgres'>,
      adapter: {
        kind: 'adapter',
        id: 'postgres',
        version: '0.0.1',
        familyId: 'sql',
        targetId: 'postgres',
        create: () => ({ familyId: 'sql', targetId: 'postgres' }),
      },
      extensions,
    }),
  );
}

describe('loading packs that declare entities unique across namespaces', () => {
  it('refuses a pack that declares an extension in the unbound namespace', () => {
    expect(() =>
      load([pack('pgvector', { [UNBOUND_NAMESPACE_ID]: { extension: ['vector'] } })]),
    ).toThrow(
      'The extension package "pgvector" (version 0.0.1) in your extensions list declares the database extension "vector" in its contract, but Prisma expects your contract to declare each database extension and an extension package to declare none. Upgrade the package that provides "pgvector" to a version that does not declare it, such as the one released with your prisma version, and add `namespace unbound { extension vector {} }` to your contract, which keeps the extension wherever the search path finds it, as the package did, or `extension vector {}` to put it in your default namespace.',
    );
  });

  it('refuses a pack that declares an extension in a named namespace', () => {
    expect(() => load([pack('pgvector', { extensions: { extension: ['vector'] } })])).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        meta: {
          entityKind: 'extension',
          entityName: 'vector',
          packId: 'pgvector',
          namespaceId: 'extensions',
        },
      }),
    );
  });

  it('accepts packs that declare entities of a kind unique per namespace only', () => {
    expect(() =>
      load([
        pack('supabase', { [UNBOUND_NAMESPACE_ID]: { role: ['authenticated'] } }),
        pack('supabase-copy', { [UNBOUND_NAMESPACE_ID]: { role: ['authenticated'] } }),
      ]),
    ).not.toThrow();
  });
});
