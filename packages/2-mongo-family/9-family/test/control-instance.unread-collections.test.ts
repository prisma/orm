import { computeStorageHash } from '@internal/contract/hashing';
import { createControlStack } from '@internal/framework-components/control';
import { normalizeMongoStorage } from '@internal/mongo-contract/normal-form';
import { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { blindCast } from '@internal/utils/casts';
import { describe, expect, it } from 'vitest';
import type {
  MongoControlAdapter,
  MongoControlAdapterDescriptor,
} from '../src/core/control-adapter';
import { mongoFamilyDescriptor } from '../src/core/control-descriptor';
import { createMongoFamilyInstance } from '../src/core/control-instance';
import type { MongoControlExtensionDescriptor } from '../src/core/control-types';
import { mongoContractJson } from './mongo-contract-json-fixture';
import { stubMongoTargetDescriptor } from './test-target-descriptor';

function contractOf(collections: readonly string[], entry: { readonly control?: 'observed' } = {}) {
  const contract = mongoContractJson({
    models: {},
    storageCollections: Object.fromEntries(collections.map((name) => [name, entry])),
  });
  const { storage } = contract;
  const storageHash = computeStorageHash({ storage, normalizeStorage: normalizeMongoStorage });
  return { ...contract, storage: { ...storage, storageHash } };
}

function extensionWith(contract: ReturnType<typeof contractOf>) {
  return blindCast<MongoControlExtensionDescriptor, 'an extension with only a contract space'>({
    kind: 'extension',
    id: 'audit',
    familyId: 'mongo',
    targetId: 'mongo',
    version: '0.0.1',
    contractSpace: {
      contractJson: contract,
      migrations: [],
      headRef: { hash: contract.storage.storageHash, invariants: [] },
    },
    create: () => ({ familyId: 'mongo', targetId: 'mongo' }),
  });
}

function verify(
  contract: ReturnType<typeof contractOf>,
  {
    extensions = [],
    adapter = {
      explainUnreadCollection: (collection, extension) =>
        `${collection} of ${extension ?? 'the application'}`,
    },
  }: {
    readonly extensions?: readonly MongoControlExtensionDescriptor[];
    readonly adapter?: Partial<MongoControlAdapter<'mongo'>> | null;
  } = {},
) {
  const stub = blindCast<MongoControlAdapterDescriptor<'mongo'>, 'a stub adapter descriptor'>({
    kind: 'adapter',
    id: 'mongo-adapter-stub',
    familyId: 'mongo',
    targetId: 'mongo',
    version: '0.0.1',
    create: () => adapter,
  });
  const instance = createMongoFamilyInstance(
    createControlStack({
      family: mongoFamilyDescriptor,
      target: stubMongoTargetDescriptor,
      ...(adapter === null ? {} : { adapter: stub }),
      extensions,
    }),
  );
  return instance.verifySchema({
    contract,
    schema: new MongoSchemaIR([], { fromDatabase: true, unreadCollections: ['prisma_locks'] }),
    strict: false,
    frameworkComponents: [],
  });
}

const issuesOf = (...args: Parameters<typeof verify>) => verify(...args).schema.issues;

describe('verifySchema when introspection left a declared collection out', () => {
  const missing = (collection: string) => ({ path: [collection] });

  it('explains that collection and leaves another missing one as it is', () => {
    const issues = issuesOf(contractOf(['prisma_locks', 'users']));

    expect(issues).toHaveLength(2);
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ...missing('prisma_locks'),
          explanation: { cause: 'differs', text: 'prisma_locks of the application' },
        }),
        expect.objectContaining(missing('users')),
      ]),
    );
    expect(issues.find(({ path }) => path[0] === 'users')).not.toHaveProperty('explanation');
  });

  it('names the extension whose contract declares it', () => {
    const contract = contractOf(['prisma_locks']);

    expect(issuesOf(contract, { extensions: [extensionWith(contract)] })).toMatchObject([
      { explanation: { text: 'prisma_locks of audit' } },
    ]);
  });

  it('explains the warning about a collection that is only observed', () => {
    const result = verify(contractOf(['prisma_locks'], { control: 'observed' }));

    expect(result).toMatchObject({
      ok: true,
      schema: {
        issues: [],
        warnings: { issues: [{ explanation: { text: 'prisma_locks of the application' } }] },
      },
    });
  });

  it.each([
    { when: 'the adapter has no explanation', adapter: {} },
    { when: 'the stack has no adapter', adapter: null },
  ])('adds nothing when $when', ({ adapter }) => {
    const [issue] = issuesOf(contractOf(['prisma_locks']), { adapter });

    expect(issue).toMatchObject(missing('prisma_locks'));
    expect(issue).not.toHaveProperty('explanation');
  });
});
