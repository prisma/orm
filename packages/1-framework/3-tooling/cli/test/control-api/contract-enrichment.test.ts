import { computeProfileHash } from '@internal/contract/hashing';
import { type Contract, coreHash } from '@internal/contract/types';
import type { TargetBoundComponentDescriptor } from '@internal/framework-components/components';
import { applicationDomainOf } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import { enrichContract } from '../../src/control-api/contract-enrichment';

function makeIR(overrides?: Partial<Contract>): Contract {
  const capabilities = overrides?.requiredCapabilities ?? [];
  return {
    targetFamily: 'sql',
    target: 'postgres',
    roots: {},
    domain: applicationDomainOf({ models: {} }),
    storage: { storageHash: coreHash('test'), namespaces: {} },
    extensions: {},
    requiredCapabilities: capabilities,
    profileHash: computeProfileHash({ requiredCapabilities: capabilities }),
    meta: {},
    ...overrides,
  };
}

function makeAdapter(
  overrides?: Partial<TargetBoundComponentDescriptor<'sql', 'postgres'>>,
): TargetBoundComponentDescriptor<'sql', 'postgres'> {
  return {
    kind: 'adapter',
    id: 'postgres',
    familyId: 'sql',
    targetId: 'postgres',
    version: '0.0.1',
    ...overrides,
  } as TargetBoundComponentDescriptor<'sql', 'postgres'>;
}

function makeExtension(
  overrides?: Partial<TargetBoundComponentDescriptor<'sql', 'postgres'>>,
): TargetBoundComponentDescriptor<'sql', 'postgres'> {
  return {
    kind: 'extension',
    id: 'pgvector',
    familyId: 'sql',
    targetId: 'postgres',
    version: '0.0.1',
    ...overrides,
  } as TargetBoundComponentDescriptor<'sql', 'postgres'>;
}

function providing(
  component: TargetBoundComponentDescriptor<'sql', 'postgres'>,
  capabilities: readonly string[],
): TargetBoundComponentDescriptor<'sql', 'postgres'> {
  return Object.assign({}, component, { capabilities });
}

describe('enrichContract', () => {
  it('returns IR unchanged when no components are provided', () => {
    const ir = makeIR();
    const result = enrichContract(ir, []);
    expect(result).toEqual(ir);
  });

  it('keeps the required capabilities the contract lists, and adds none a component provides', () => {
    const ir = makeIR({ requiredCapabilities: ['db.returning'] });
    const target = providing(makeAdapter({ kind: 'target', id: 'postgres' }), ['db.lateral']);
    const adapter = providing(makeAdapter(), ['conn.interactiveTransactions']);
    const extension = providing(makeExtension(), ['db.pgvector.cosine']);

    const result = enrichContract(ir, [target, adapter, extension]);

    expect({
      requiredCapabilities: result.requiredCapabilities,
      profileHash: result.profileHash,
    }).toEqual({
      requiredCapabilities: ['db.returning'],
      profileHash: computeProfileHash({ requiredCapabilities: ['db.returning'] }),
    });
  });

  it('extracts extension pack metadata from extension descriptors', () => {
    const extension = makeExtension({
      id: 'pgvector',
      version: '0.0.2',
    });

    const result = enrichContract(makeIR(), [extension]);

    expect(result.extensions).toEqual({
      pgvector: {
        kind: 'extension',
        id: 'pgvector',
        familyId: 'sql',
        targetId: 'postgres',
        version: '0.0.2',
      },
    });
  });

  it('replaces runtime-only extension pack fields with normalized metadata', () => {
    const extension = makeExtension({
      types: {
        codecTypes: {
          import: {
            package: '@internal/extension-pgvector/codec-types',
            named: 'CodecTypes',
            alias: 'PgVectorTypes',
          },
        },
      },
    });

    const result = enrichContract(
      makeIR({
        extensions: {
          pgvector: {
            kind: 'extension',
            id: 'pgvector',
            familyId: 'sql',
            targetId: 'postgres',
            version: '0.0.1',
            create: () => ({ familyId: 'sql', targetId: 'postgres' }),
            authoring: { type: { pgvector: {} } },
          },
        },
      }),
      [extension],
    );

    expect(result.extensions).toEqual({
      pgvector: {
        kind: 'extension',
        id: 'pgvector',
        familyId: 'sql',
        targetId: 'postgres',
        version: '0.0.1',
      },
    });
  });

  it('records no type-import declaration and no control-plane hooks of an extension', () => {
    const extension = makeExtension({
      types: {
        codecTypes: {
          controlPlaneHooks: { 'pg/vector@1': { resolveIdentityValue: () => null } },
          import: { package: '@ext/pgvector', named: 'CodecTypes', alias: 'PgvectorTypes' },
          parameterizedOutputTypes: {
            package: '@ext/pgvector',
            named: 'ParameterizedOutputTypesForTypeParams',
            alias: 'PgvectorOutputTypes',
          },
          typeImports: [{ package: '@ext/pgvector', named: 'Vector', alias: 'Vector' }],
        },
        queryOperationTypes: {
          import: { package: '@ext/pgvector', named: 'QueryOperationTypes', alias: 'Q' },
        },
      },
    });

    const result = enrichContract(makeIR(), [extension]);

    expect(result.extensions['pgvector']).toEqual({
      kind: 'extension',
      id: 'pgvector',
      familyId: 'sql',
      targetId: 'postgres',
      version: '0.0.1',
    });
  });

  it('copies only the aggregate descriptors of the type metadata, leaving out the storage list an older pack still declares', () => {
    const typesOfAnOlderPack = {
      codecTypes: {
        import: { package: '@ext/acme', named: 'CodecTypes', alias: 'AcmeTypes' },
      },
      queryOperationTypes: {
        import: { package: '@ext/acme', named: 'QueryOperationTypes', alias: 'AcmeQueryOps' },
      },
      aggregateDescriptors: [],
      operationTypes: {
        import: { package: '@ext/acme', named: 'OperationTypes', alias: 'AcmeOps' },
      },
      storage: [{ typeId: 'acme/shape@1', familyId: 'sql', targetId: 'postgres' }],
    };
    const extension = makeExtension({ types: typesOfAnOlderPack });

    const result = enrichContract(makeIR(), [extension]);

    expect((result.extensions['pgvector'] as Record<string, unknown>)['types']).toEqual({
      aggregateDescriptors: [],
    });
  });

  it('does not create extension pack entries for non-extension components', () => {
    const result = enrichContract(makeIR(), [makeAdapter()]);

    expect(result.extensions).toEqual({});
  });
});
