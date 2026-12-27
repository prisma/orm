import type { ContractField } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { addressContract, countryValueSet, withCountryMembers } from './member-support';
import {
  deserialize,
  deserializeEdited,
  INT_COLUMN,
  PUBLIC,
  printing,
  printingWidget,
  refusal,
  TEXT_FIELD,
  widgetContract,
  withRawEntries,
} from './refusal-support';

describe('parts of the contract no model carries', () => {
  it('refuses a table no model is stored in', () => {
    expect(
      printingWidget({
        tables: {
          audit_log: { columns: { id: INT_COLUMN }, uniques: [], indexes: [], foreignKeys: [] },
        },
      }),
    ).toThrow(refusal({ namespaceId: 'public', table: 'audit_log' }));
  });

  it('refuses every index with an operator class at once, naming each', () => {
    expect(
      printingWidget({
        table: {
          indexes: [
            { name: 'widget_plain', unique: false, columns: ['id'] },
            { name: 'widget_id', unique: false, columns: ['id'], opclasses: { id: 'int4_ops' } },
            {
              name: 'widget_brin',
              unique: false,
              columns: ['id'],
              opclasses: { id: 'int4_bloom_ops' },
              type: 'brin',
            },
          ],
        },
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PRINT_UNSUPPORTED',
        message:
          'contract print: 2 indexes give a column an operator class, which cannot be written in Prisma 8 PSL yet: "widget_id" on "public"."Widget", "widget_brin" on "public"."Widget".',
        fix: expect.stringContaining('Keep the Prisma 7 schema as the contract source for now.'),
        docsUrl: expect.stringContaining('CONTRACT.PRINT_UNSUPPORTED'),
        meta: {
          indexes: [
            { namespaceId: 'public', table: 'Widget', index: 'widget_id' },
            { namespaceId: 'public', table: 'Widget', index: 'widget_brin' },
          ],
        },
      }),
    );
  });

  it('refuses a value set no enum derives', () => {
    expect(
      printingWidget({ entries: { valueSet: { Stray: { kind: 'valueSet', values: ['a'] } } } }),
    ).toThrow(refusal({ namespaceId: 'public', name: 'Stray' }));
  });

  it('refuses a value set whose values are not the members of the enum it is named after', () => {
    expect(
      printingWidget({
        domain: {
          enum: { Priority: { codecId: 'pg/text@1', members: [{ name: 'Low', value: 'low' }] } },
        },
        entries: { valueSet: { Priority: { kind: 'valueSet', values: ['low', 'high'] } } },
      }),
    ).toThrow(refusal({ namespaceId: 'public', name: 'Priority' }));
  });

  it('refuses a native enum with no value set holding its members', () => {
    expect(
      printingWidget({
        entries: {
          native_enum: { status: { kind: 'postgres-enum', typeName: 'status', members: ['a'] } },
        },
      }),
    ).toThrow(refusal({ namespaceId: 'public', typeName: 'status' }));
  });

  it('refuses an enum with no value set holding its members', () => {
    expect(
      printingWidget({
        domain: {
          enum: { Priority: { codecId: 'pg/text@1', members: [{ name: 'Low', value: 'low' }] } },
        },
      }),
    ).toThrow(refusal({ namespaceId: 'public', name: 'Priority' }));
  });

  it('refuses a native enum whose value set name is not a PSL identifier', () => {
    expect(
      printingWidget({
        entries: {
          native_enum: { status: { kind: 'postgres-enum', typeName: 'status', members: ['a'] } },
          valueSet: { 'order status': { kind: 'valueSet', values: ['a'] } },
        },
      }),
    ).toThrow(refusal({ kind: 'native enum', name: 'order status' }));
  });

  it('refuses a native enum with its own control policy', () => {
    expect(
      printingWidget({
        entries: {
          native_enum: {
            status: {
              kind: 'postgres-enum',
              typeName: 'status',
              members: ['a'],
              control: 'external',
            },
          },
          valueSet: { status: { kind: 'valueSet', values: ['a'] } },
        },
      }),
    ).toThrow(refusal({ namespaceId: 'public', typeName: 'status', control: 'external' }));
  });

  it('refuses a domain enum outside the default namespace', () => {
    expect(
      printingWidget({
        domainNamespaces: {
          auth: {
            models: {},
            enum: { Role: { codecId: 'pg/text@1', members: [{ name: 'Admin', value: 'admin' }] } },
          },
        },
      }),
    ).toThrow(refusal({ namespaceId: 'auth', names: ['Role'] }));
  });

  it('refuses a namespace that declares nothing', () => {
    expect(
      printingWidget({ storageNamespaces: { archive: { id: 'archive', entries: { table: {} } } } }),
    ).toThrow(refusal({ plane: 'storage', namespaceId: 'archive' }));
  });

  it('refuses a domain namespace with no model, value object or enum', () => {
    expect(printingWidget({ domainNamespaces: { archive: { models: {} } } })).toThrow(
      refusal({ plane: 'domain', namespaceId: 'archive' }),
    );
  });

  it('refuses a contract without the default namespace the PSL source always creates', () => {
    const empty = deserializeEdited(widgetContract(), (json) => {
      const contract = JSON.parse(json);
      contract.roots = {};
      contract.domain.namespaces = {};
      contract.storage.namespaces = {};
      return JSON.stringify(contract);
    });
    expect(printing(empty)).toThrow(refusal({ plane: 'storage', namespaceId: 'public' }));
  });

  it('refuses top-level meta entries', () => {
    expect(printingWidget({ contract: { meta: { owner: 'billing' } } })).toThrow(
      refusal({ keys: ['owner'] }),
    );
  });

  it('refuses roots other than the ones the PSL source derives', () => {
    expect(printingWidget({ contract: { roots: {} } })).toThrow(refusal({ root: 'Widget' }));
    expect(
      printingWidget({
        contract: {
          roots: {
            widgets: { namespace: PUBLIC, model: 'Widget' },
          },
        },
      }),
    ).toThrow(refusal({ root: 'widgets' }));
  });

  it('refuses an entity kind the printer does not write', () => {
    expect(
      printing(
        withRawEntries(deserialize(widgetContract()), 'public', { sequence: { counter: {} } }),
      ),
    ).toThrow(refusal({ namespaceId: 'public', kind: 'sequence', names: ['counter'] }));
  });
});

describe('row-level security', () => {
  const RLS = { Widget: { kind: 'rls', namespaceId: 'public', tableName: 'Widget' } };
  const ROLES = {
    app_user: { kind: 'role', name: 'app_user', namespaceId: 'unbound', control: 'external' },
  };

  function policy(overrides: Record<string, unknown> = {}) {
    return {
      kind: 'policy',
      name: 'widget_read',
      tableName: 'Widget',
      namespaceId: 'public',
      operation: 'select',
      roles: ['app_user'],
      using: 'true',
      permissive: true,
      ...overrides,
    };
  }

  function withRls(
    entries: Record<string, Record<string, unknown>>,
    unboundRoles: Record<string, unknown> = ROLES,
  ) {
    return printingWidget({
      entries,
      storageNamespaces: {
        unbound: { id: 'unbound', entries: { table: {}, role: unboundRoles } },
      },
    });
  }

  it('prints the row-level security the refusal tests start from', () => {
    expect(withRls({ rls: RLS, policy: { widget_read: policy() } })).not.toThrow();
  });

  it('refuses row-level security on a table with no model', () => {
    expect(
      withRls({
        rls: { ...RLS, archive: { kind: 'rls', namespaceId: 'public', tableName: 'archive' } },
      }),
    ).toThrow(refusal({ namespaceId: 'public', table: 'archive' }));
  });

  it('refuses a policy on a table with no model', () => {
    expect(
      withRls({ rls: RLS, policy: { widget_read: policy({ tableName: 'archive' }) } }),
    ).toThrow(refusal({ namespaceId: 'public', table: 'archive', name: 'widget_read' }));
  });

  it('refuses a policy on a table without row-level security', () => {
    expect(withRls({ policy: { widget_read: policy() } })).toThrow(
      refusal({ namespaceId: 'public', table: 'Widget', name: 'widget_read' }),
    );
  });

  it('refuses a policy named by something other than a PSL identifier', () => {
    expect(
      withRls({
        rls: RLS,
        policy: {
          'Enable read access for all users': policy({ name: 'Enable read access for all users' }),
        },
      }),
    ).toThrow(refusal({ kind: 'policy', name: 'Enable read access for all users' }));
  });

  it('refuses a policy role that is not a PSL identifier', () => {
    expect(
      withRls(
        { rls: RLS, policy: { widget_read: policy({ roles: ['app user'] }) } },
        {
          'app user': {
            kind: 'role',
            name: 'app user',
            namespaceId: 'unbound',
            control: 'external',
          },
        },
      ),
    ).toThrow(refusal({ kind: 'role', name: 'app user' }));
  });

  it('refuses a wire-named policy whose name is not its prefix and the hash of its content', () => {
    expect(
      withRls({
        rls: RLS,
        policy: { widget_read: policy({ name: 'widget_read_00000000', prefix: 'widget_read' }) },
      }),
    ).toThrow(refusal({ namespaceId: 'public', table: 'Widget', name: 'widget_read_00000000' }));
  });

  it('writes a policy expression holding a tab and another control character', () => {
    expect(
      withRls({ rls: RLS, policy: { widget_read: policy({ using: 'owner\t= 1\u0001' }) } }),
    ).not.toThrow();
  });

  it('refuses a role outside the unbound namespace', () => {
    expect(
      withRls({ role: { app_user: { ...ROLES.app_user, namespaceId: 'public' } } }, {}),
    ).toThrow(refusal({ namespaceId: 'public', name: 'app_user' }));
  });
});

describe('value objects', () => {
  function withAddress(field: ContractField) {
    return printing(addressContract(field));
  }

  it('refuses a value object outside the default namespace, which the PSL source would move', () => {
    expect(
      printingWidget({
        storageNamespaces: {
          auth: {
            id: 'auth',
            entries: { table: {}, valueObject: { Address: { fields: { street: TEXT_FIELD } } } },
          },
        },
      }),
    ).toThrow(refusal({ namespaceId: 'auth', names: ['Address'] }));
  });

  it('never reaches a value-object member that is a union, which deserializing refuses', () => {
    expect(() =>
      addressContract({
        many: false,
        nullable: false,
        type: { kind: 'union', members: [{ kind: 'scalar', codecId: 'pg/text@1' }] },
      }),
    ).toThrow('value object "public:Address" member "street" is a union');
  });

  it('never reaches a value-object member that is a dictionary, which deserializing refuses', () => {
    expect(() => addressContract({ ...TEXT_FIELD, dict: true })).toThrow(
      'value object "public:Address" member "street" is a dictionary',
    );
  });

  it('refuses a value-object member whose codec no Postgres codec in the stack names a native type for', () => {
    expect(
      withAddress({
        many: false,
        nullable: false,
        type: { kind: 'scalar', codecId: 'pgvector/vector@1' },
      }),
    ).toThrow(refusal({ coordinate: '"public".Address.street', codecId: 'pgvector/vector@1' }));
  });

  it('refuses a value-object member whose codec names a native type only from type parameters', () => {
    expect(
      withAddress({ nullable: false, type: { kind: 'scalar', codecId: 'pg/enum@1' } }),
    ).toThrow(
      expect.objectContaining({
        message: expect.stringContaining('type parameters the member does not carry'),
        meta: { coordinate: '"public".Address.street', codecId: 'pg/enum@1' },
      }),
    );
  });

  it('reports the codec error, not a missing-parameters refusal, for a value-object member whose type parameters its codec rejects', () => {
    expect(
      withAddress({
        many: false,
        nullable: false,
        type: { kind: 'scalar', codecId: 'pg/text@1', typeParams: { length: 2 } },
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'RUNTIME.TYPE_PARAMS_INVALID',
        details: { codecId: 'pg/text@1', typeParams: { length: 2 } },
      }),
    );
  });

  it('refuses a value set no enum derives, in the namespace that holds it', () => {
    expect(
      printing(
        withCountryMembers(
          { label: { ...TEXT_FIELD, valueSet: { ...countryValueSet, entityName: 'Label' } } },
          { Label: { kind: 'valueSet', values: ['x'] } },
        ),
      ),
    ).toThrow(refusal({ namespaceId: 'public', name: 'Label' }));
  });

  it('refuses a value-object member whose value set is not the one the enum of its name derives', () => {
    expect(
      printing(
        withCountryMembers({
          country: { ...TEXT_FIELD, valueSet: { ...countryValueSet, spaceId: 'other' } },
        }),
      ),
    ).toThrow(refusal({ coordinate: '"public".Address.country' }));
  });

  it('refuses a value-object member typed by a domain enum that also has type parameters', () => {
    expect(
      printing(
        withCountryMembers({
          country: {
            nullable: false,
            type: { kind: 'scalar', codecId: 'pg/text@1', typeParams: { length: 2 } },
            valueSet: countryValueSet,
          },
        }),
      ),
    ).toThrow(refusal({ coordinate: '"public".Address.country' }));
  });

  it('refuses a value-object member that names a domain enum with a codec other than the enum codec', () => {
    expect(
      printing(
        withCountryMembers({
          country: {
            nullable: false,
            type: { kind: 'scalar', codecId: 'pg/int4@1' },
            valueSet: countryValueSet,
          },
        }),
      ),
    ).toThrow(refusal({ coordinate: '"public".Address.country' }));
  });
});
