import { crossRef, UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { generateContractDts } from '@internal/emitter';
import { describe, expect, it } from 'vitest';
import { sqlEmission } from '../src/index';
import { createEmitterTestContract as createContract } from './create-emitter-test-contract';
import { identityCodecLookup } from './value-set-codec-lookups';

const TYPES_MODULE = '@acme/orm-db/contract-types';

const testHashes = { storageHash: 'test-core-hash', profileHash: 'test-profile-hash' };

function contractWithEntries() {
  return createContract({
    domain: {
      namespaces: {
        [UNBOUND_NAMESPACE_ID]: { models: {} },
      },
    },
    storage: {
      namespaces: {
        auth: {
          id: 'auth',
          entries: {
            table: {
              sessions: {
                columns: {
                  id: { dataType: 'pg/uuid', codecId: 'pg/uuid@1', nullable: false },
                },
                uniques: [],
                indexes: [],
                foreignKeys: [],
              },
            },
            valueSet: {
              AalLevel: { kind: 'valueSet', values: ['aal1', 'aal2', 'aal3'] },
            },
            native_enum: {
              AalLevel: {
                kind: 'postgres-enum',
                typeName: 'aal_level',
                members: [
                  { name: 'aal1', value: 'aal1' },
                  { name: 'aal2', value: 'aal2' },
                  { name: 'aal3', value: 'aal3' },
                ],
              },
            },
            role: {
              app_user: { kind: 'postgres-role', name: 'app_user', namespaceId: 'auth' },
            },
          },
        },
      },
    },
  });
}

describe('a model read from a view', () => {
  const text = { dataType: 'pg/text', codecId: 'pg/text@1', nullable: false, many: false };
  const contract = createContract({
    domain: {
      namespaces: {
        public: {
          models: {
            Totals: {
              fields: {
                customerId: { nullable: false, type: { kind: 'scalar', codecId: 'pg/text@1' } },
                region: { nullable: false, type: { kind: 'scalar', codecId: 'pg/text@1' } },
              },
              relations: {},
              storage: {
                view: 'customer_totals',
                namespaceId: 'public',
                fields: { customerId: { column: 'customer_id' }, region: { column: 'region' } },
              },
            },
          },
        },
      },
    },
    roots: { customer_totals: crossRef('Totals', 'public') },
    storage: {
      namespaces: {
        public: {
          id: 'public',
          entries: {
            table: {},
            view: {
              customer_totals: {
                columns: {
                  customer_id: text,
                  region: {
                    ...text,
                    valueSet: {
                      plane: 'storage',
                      namespaceId: 'public',
                      entityKind: 'valueSet',
                      entityName: 'Region',
                    },
                  },
                },
                uniqueKeys: [{ columns: ['customer_id'] }],
                control: 'external',
              },
            },
            valueSet: { Region: { kind: 'valueSet', values: ['north', 'south'] } },
          },
        },
      },
    },
  });
  const dts = generateContractDts(
    contract,
    sqlEmission,
    [],
    testHashes,
    TYPES_MODULE,
    undefined,
    identityCodecLookup,
  );

  it('has the view in its storage type', () => {
    expect(dts).toContain('readonly view: "customer_totals"; readonly namespaceId: "public"');
    expect(dts).not.toContain('readonly table: "customer_totals"');
  });

  it('has the view with its columns, unique keys and policy in the storage type', () => {
    expect(dts).toContain('readonly table: {}; readonly view: { readonly customer_totals: {');
    expect(dts).toContain(
      'readonly uniqueKeys: readonly [{ readonly columns: readonly ["customer_id"] }]; readonly control: "external"',
    );
  });

  it('types a field and its column by the value set of the column', () => {
    const [, overrides] =
      /type ColumnTypeOverrides = ([^;]*(?:;[^;]*)*?);\nexport type/.exec(dts) ?? [];
    expect(overrides).toContain('customer_totals');
    expect(overrides).toContain('"north" | "south"');
  });
});

describe('storage namespace entries type emission', () => {
  it('emits the valueSet slot literally — an entries slot with a type-level consumer', () => {
    const dts = generateContractDts(
      contractWithEntries(),
      sqlEmission,
      [],
      testHashes,
      TYPES_MODULE,
      undefined,
      identityCodecLookup,
    );

    expect(dts).toContain(
      'readonly valueSet: { readonly AalLevel: { readonly kind: "valueSet"; readonly values: readonly ["aal1", "aal2", "aal3"] } }',
    );
  });

  it('does not emit pack-contributed slots (native_enum, role, policy) — nothing types off them', () => {
    const dts = generateContractDts(
      contractWithEntries(),
      sqlEmission,
      [],
      testHashes,
      TYPES_MODULE,
      undefined,
      identityCodecLookup,
    );

    expect(dts).not.toContain('native_enum');
    expect(dts).not.toContain('readonly role:');
    expect(dts).not.toContain('postgres-role');
  });

  it('omits an empty valueSet slot', () => {
    const contract = createContract({
      domain: { namespaces: { [UNBOUND_NAMESPACE_ID]: { models: {} } } },
      storage: {
        namespaces: {
          auth: {
            id: 'auth',
            entries: {
              table: {},
              valueSet: {},
            },
          },
        },
      },
    });

    const dts = generateContractDts(
      contract,
      sqlEmission,
      [],
      testHashes,
      TYPES_MODULE,
      undefined,
      identityCodecLookup,
    );

    expect(dts).not.toContain('valueSet');
  });
});
