import type { ContractValueObject, ControlPolicy } from '@internal/contract/types';
import { MongoCollection, type MongoCollectionInput } from '@internal/mongo-contract';
import { MongoFieldFilter, MongoProjectStage } from '@internal/mongo-query-ast/execution';
import { ifDefined } from '@internal/utils/defined';
import { describe, expect, it } from 'vitest';
import { mongoQuery } from '../src/query';
import {
  contractFieldToMongoFieldShape,
  contractModelToMongoResultShape,
  type MongoContractAndCollection,
} from '../src/result-shape';
import { contextOf } from './fixtures/test-context';
import { testContract } from './fixtures/test-contract';

function valueObjectRef(entityName: string, namespaceId = 'unbound') {
  return {
    kind: 'valueObject',
    plane: 'storage',
    namespaceId,
    entityKind: 'valueObject',
    entityName,
  } as const;
}

function storageWith(
  valueObjects: Readonly<Record<string, ContractValueObject>>,
  namespaceId = 'unbound',
) {
  return {
    namespaces: { [namespaceId]: { id: namespaceId, entries: { valueObject: valueObjects } } },
  };
}

function sourceOf(storage: { readonly namespaces: object }): MongoContractAndCollection {
  return {
    contract: { storage } as unknown as MongoContractAndCollection['contract'],
    collection: 'c',
  };
}

const orders = { contract: testContract, collection: 'orders' };
const customers = { contract: testContract, collection: 'customers' };

describe('contractModelToMongoResultShape', () => {
  it('treats omitted cardinality as scalar', () => {
    expect(
      contractFieldToMongoFieldShape(
        { type: { kind: 'scalar', codecId: 'mongo/string@1' }, nullable: false },
        orders,
      ),
    ).toEqual({ kind: 'leaf', codecId: 'mongo/string@1', nullable: false });
  });
  it('maps full Order model scalars to leaf shapes', () => {
    const model = testContract.domain.namespaces.unbound!.models['Order'];
    const shape = contractModelToMongoResultShape(model, orders);
    expect(shape.kind).toBe('document');
    if (shape.kind !== 'document') return;
    expect(shape.fields['status']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/string@1',
      nullable: false,
    });
    expect(shape.fields['tags']).toEqual({
      kind: 'array',
      nullable: false,
      element: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
    });
  });

  it('maps a value-object field to a document of its own fields, nested value objects too', () => {
    const shape = contractModelToMongoResultShape(
      testContract.domain.namespaces.unbound!.models['Customer'],
      customers,
    );
    if (shape.kind !== 'document') throw new Error('expected document');
    const address = {
      street: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      city: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      zip: { kind: 'leaf', codecId: 'mongo/string@1', nullable: true },
      geo: {
        kind: 'document',
        nullable: false,
        fields: {
          lat: { kind: 'leaf', codecId: 'mongo/double@1', nullable: false },
          lng: { kind: 'leaf', codecId: 'mongo/double@1', nullable: false },
        },
      },
    };
    expect({ address: shape.fields['address'], workAddress: shape.fields['workAddress'] }).toEqual({
      address: { kind: 'document', nullable: false, fields: address },
      workAddress: { kind: 'document', nullable: true, fields: address },
    });
  });

  it.each([false, true])('maps value-object lists with elementNullable=%s', (elementNullable) => {
    const shape = contractFieldToMongoFieldShape(
      { type: valueObjectRef('Point'), nullable: false, many: { elementNullable } },
      sourceOf(
        storageWith({
          Point: {
            fields: { x: { type: { kind: 'scalar', codecId: 'mongo/double@1' }, nullable: false } },
          },
        }),
      ),
    );
    expect(shape).toEqual({
      kind: 'array',
      nullable: false,
      element: {
        kind: 'document',
        nullable: elementNullable,
        fields: { x: { kind: 'leaf', codecId: 'mongo/double@1', nullable: false } },
      },
    });
  });

  it('stops at a value object that contains itself', () => {
    const shape = contractFieldToMongoFieldShape(
      { type: valueObjectRef('Node'), nullable: false },
      sourceOf(
        storageWith({
          Node: {
            fields: {
              label: { type: { kind: 'scalar', codecId: 'mongo/string@1' }, nullable: false },
              child: { type: valueObjectRef('Node'), nullable: true },
            },
          },
        }),
      ),
    );
    expect(shape).toEqual({
      kind: 'document',
      nullable: false,
      fields: {
        label: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
        child: { kind: 'unknown' },
      },
    });
  });

  it('finds a value object in the storage namespace its reference names', () => {
    const shape = contractFieldToMongoFieldShape(
      { type: valueObjectRef('Point', 'geo'), nullable: false },
      sourceOf({
        namespaces: {
          ...storageWith({ Point: { fields: {} } }).namespaces,
          ...storageWith(
            {
              Point: {
                fields: {
                  x: { type: { kind: 'scalar', codecId: 'mongo/double@1' }, nullable: false },
                },
              },
            },
            'geo',
          ).namespaces,
        },
      }),
    );
    expect(shape).toEqual({
      kind: 'document',
      nullable: false,
      fields: { x: { kind: 'leaf', codecId: 'mongo/double@1', nullable: false } },
    });
  });

  it('maps a value-object field to unknown when storage has no such value object', () => {
    const shape = contractFieldToMongoFieldShape(
      { type: valueObjectRef('Missing'), nullable: false },
      sourceOf(storageWith({})),
    );
    expect(shape).toEqual({ kind: 'unknown' });
  });

  it('describes an included relation with the shape it is given', () => {
    const model = testContract.domain.namespaces.unbound!.models['Order'];
    const included = { kind: 'leaf', codecId: 'mongo/string@1', nullable: true } as const;
    const shape = contractModelToMongoResultShape(model, {
      ...orders,
      includes: { customer: included },
    });
    if (shape.kind !== 'document') throw new Error('expected document');
    expect(shape.fields['customer']).toEqual(included);
  });

  it('keys each field by its stored name, and a selection names stored names', () => {
    const model = {
      fields: {
        id: { type: { kind: 'scalar', codecId: 'mongo/objectId@1' }, nullable: false },
        title: { type: { kind: 'scalar', codecId: 'mongo/string@1' }, nullable: true },
      },
      relations: {},
      storage: {
        collection: 'posts',
        fields: { id: { field: '_id' }, title: { field: 'post_title' } },
      },
    } as const;
    expect([
      contractModelToMongoResultShape(model, orders),
      contractModelToMongoResultShape(model, { ...orders, selection: ['post_title'] }),
    ]).toEqual([
      {
        kind: 'document',
        fields: {
          _id: { kind: 'leaf', codecId: 'mongo/objectId@1', nullable: false },
          post_title: { kind: 'leaf', codecId: 'mongo/string@1', nullable: true },
        },
      },
      {
        kind: 'document',
        fields: { post_title: { kind: 'leaf', codecId: 'mongo/string@1', nullable: true } },
      },
    ]);
  });

  it('restricts fields with selection', () => {
    const model = testContract.domain.namespaces.unbound!.models['Order'];
    const shape = contractModelToMongoResultShape(model, {
      ...orders,
      selection: ['status', 'amount'],
    });
    if (shape.kind !== 'document') throw new Error('expected document');
    expect(Object.keys(shape.fields).sort()).toEqual(['amount', 'status']);
  });
});

describe('contractFieldToMongoFieldShape', () => {
  it('maps a required list with nullable elements exactly', () => {
    expect(
      contractFieldToMongoFieldShape(
        {
          nullable: false,
          many: { elementNullable: true },
          type: { kind: 'scalar', codecId: 'mongo/string@1' },
        },
        orders,
      ),
    ).toEqual({
      kind: 'array',
      nullable: false,
      element: { kind: 'leaf', codecId: 'mongo/string@1', nullable: true },
    });
  });

  it('maps a nullable list with required elements exactly', () => {
    expect(
      contractFieldToMongoFieldShape(
        {
          nullable: true,
          many: { elementNullable: false },
          type: { kind: 'scalar', codecId: 'mongo/string@1' },
        },
        orders,
      ),
    ).toEqual({
      kind: 'array',
      nullable: true,
      element: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
    });
  });

  it('union field maps to unknown', () => {
    const f = contractFieldToMongoFieldShape(
      {
        nullable: false,
        many: false,
        type: {
          kind: 'union',
          members: [{ kind: 'scalar', codecId: 'mongo/string@1' }],
        },
      },
      orders,
    );
    expect(f.kind).toBe('unknown');
  });
});

describe('the members of an enum', () => {
  const string = { kind: 'scalar', codecId: 'mongo/string@1' } as const;
  const roleRef = (entityKind: 'enum' | 'valueSet', entityName = 'Role') =>
    ({
      plane: entityKind === 'enum' ? 'domain' : 'storage',
      entityKind,
      namespaceId: 'unbound',
      entityName,
    }) as const;
  const source = sourceOf({
    namespaces: {
      unbound: {
        id: 'unbound',
        entries: { valueSet: { Role: { kind: 'valueSet', values: ['USER', 'ADMIN'] } } },
      },
    },
  });
  const leaf = { kind: 'leaf', codecId: 'mongo/string@1', nullable: false };

  it.each(['enum', 'valueSet'] as const)('come with a field that refers to an %s', (kind) => {
    const field = { type: string, nullable: false, valueSet: roleRef(kind) } as const;
    expect([
      contractFieldToMongoFieldShape(field, source),
      contractFieldToMongoFieldShape({ ...field, many: { elementNullable: false } }, source),
      contractFieldToMongoFieldShape({ ...field, valueSet: roleRef(kind, 'toString') }, source),
    ]).toEqual([
      { ...leaf, members: ['USER', 'ADMIN'] },
      { kind: 'array', nullable: false, element: { ...leaf, members: ['USER', 'ADMIN'] } },
      leaf,
    ]);
  });

  it('are left out for the discriminator', () => {
    const field = { type: string, nullable: false, valueSet: roleRef('enum') } as const;
    const model = {
      fields: { kind: field, role: field },
      relations: {},
      discriminator: { field: 'kind' },
      storage: { collection: 'c', fields: { kind: { field: 'k' }, role: { field: 'role' } } },
    } as const;
    expect(contractModelToMongoResultShape(model, source)).toEqual({
      kind: 'document',
      fields: { k: leaf, role: { ...leaf, members: ['USER', 'ADMIN'] } },
    });
  });
});

describe('a missing required list', () => {
  const tags = {
    type: { kind: 'scalar', codecId: 'mongo/string@1' },
    nullable: false,
    many: { elementNullable: false },
  } as const;
  const fillsIn = (
    entry: MongoCollectionInput,
    defaultControlPolicy?: ControlPolicy,
    other?: MongoCollectionInput,
  ) => {
    const { contract } = sourceOf({
      namespaces: Object.fromEntries(
        [entry, ...(other === undefined ? [] : [other])].map((each, index) => [
          `ns${index}`,
          { id: `ns${index}`, entries: { collection: { c: new MongoCollection(each) } } },
        ]),
      ),
    });
    const source = {
      contract: { ...contract, ...ifDefined('defaultControlPolicy', defaultControlPolicy) },
      collection: 'c',
    };
    return 'whenMissing' in contractFieldToMongoFieldShape(tags, source);
  };
  const validator = {
    jsonSchema: { bsonType: 'object' },
    validationLevel: 'strict',
    validationAction: 'error',
  } as const;

  it('reads as empty in a managed collection without a validator', () => {
    expect([fillsIn({}), fillsIn({ control: 'managed' }, 'tolerated')]).toEqual([true, true]);
  });

  it.each([
    ['has a validator', fillsIn({ validator })],
    ['is a time series', fillsIn({ options: { timeseries: { timeField: 'at' } } })],
    ['is tolerated', fillsIn({ control: 'tolerated' })],
    ['is external by default', fillsIn({}, 'external')],
    ['has a validator in another namespace', fillsIn({}, undefined, { validator })],
  ])('fails when the collection %s', (_condition, fills) => {
    expect(fills).toBe(false);
  });

  it('fails in a collection that the contract does not hold, and reads null when optional', () => {
    const source = sourceOf({ namespaces: {} });
    expect(contractFieldToMongoFieldShape(tags, source)).not.toHaveProperty('whenMissing');
    const collection = { c: new MongoCollection({}) };
    const prisma6 = sourceOf({ namespaces: { ns: { id: 'ns', entries: { collection } } } });
    expect(contractFieldToMongoFieldShape({ ...tags, nullable: true }, prisma6)).not.toHaveProperty(
      'whenMissing',
    );
  });
});

describe('PipelineChain build resultShape', () => {
  it('identity pipeline attaches document shape from bound model', () => {
    const plan = mongoQuery({ context: contextOf(testContract) })
      .from('orders')
      .build();
    expect(plan.resultShape?.kind).toBe('document');
  });

  it('decodes a value-object field through the value object storage holds', () => {
    const plan = mongoQuery({ context: contextOf(testContract) })
      .from('customers')
      .build();
    if (plan.resultShape?.kind !== 'document') throw new Error('expected document');
    expect(plan.resultShape.fields['stats']).toEqual({
      kind: 'document',
      nullable: false,
      fields: {
        visits: { kind: 'leaf', codecId: 'mongo/double@1', nullable: false },
        lastSeen: { kind: 'leaf', codecId: 'mongo/date@1', nullable: true },
      },
    });
  });

  it('project stage reifies a document shape retaining _id and the projected field', () => {
    const plan = mongoQuery({ context: contextOf(testContract) })
      .from('orders')
      .match(MongoFieldFilter.eq('status', 'x'))
      .project('status')
      .build();
    expect(plan.command.pipeline.some((s) => s instanceof MongoProjectStage)).toBe(true);
    expect(plan.resultShape).toEqual({
      kind: 'document',
      fields: {
        _id: { kind: 'leaf', codecId: 'mongo/objectId@1', nullable: false },
        status: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      },
    });
  });
});
