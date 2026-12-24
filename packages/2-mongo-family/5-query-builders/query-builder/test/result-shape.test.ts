import type { ContractValueObject } from '@internal/contract/types';
import { MongoFieldFilter, MongoProjectStage } from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import { mongoQuery } from '../src/query';
import {
  contractFieldToMongoFieldShape,
  contractModelToMongoResultShape,
  type MongoShapeSource,
} from '../src/result-shape';
import { rootModelsStoredWith } from '../src/shared-collections';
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

/** A source whose contract holds `entries` per namespace, and whose collection `items` holds `collection`. */
function sourceWith(
  namespaces: Readonly<Record<string, Readonly<Record<string, unknown>>>>,
  collection: Readonly<Record<string, unknown>> = { validator: {} },
): MongoShapeSource {
  return {
    contract: {
      domain: { namespaces: { unbound: { models: {}, enum: { Role: ROLE } } } },
      storage: {
        storageHash: 'test',
        namespaces: Object.fromEntries(
          Object.entries({ unbound: {}, ...namespaces }).map(([id, entries]) => [
            id,
            { id, entries: { collection: { items: collection }, ...entries } },
          ]),
        ),
      },
    } as unknown as MongoShapeSource['contract'],
    collection: 'items',
  };
}

function valueObjects(entries: Readonly<Record<string, ContractValueObject>>) {
  return { valueObject: entries };
}

const ROLE = {
  codecId: 'mongo/string@1',
  members: [
    { name: 'User', value: 'USER' },
    { name: 'Admin', value: 'ADMIN' },
  ],
};

const string = { type: { kind: 'scalar', codecId: 'mongo/string@1' }, nullable: false } as const;
const stringLeaf = { kind: 'leaf', codecId: 'mongo/string@1', nullable: false } as const;
const strings = { ...string, many: { elementNullable: false } } as const;

describe('contractModelToMongoResultShape', () => {
  it('treats omitted cardinality as scalar', () => {
    expect(
      contractFieldToMongoFieldShape({
        type: { kind: 'scalar', codecId: 'mongo/string@1' },
        nullable: false,
      }),
    ).toEqual({ kind: 'leaf', codecId: 'mongo/string@1', nullable: false });
  });
  it('maps full Order model scalars to leaf shapes', () => {
    const model = testContract.domain.namespaces.unbound!.models['Order'];
    const shape = contractModelToMongoResultShape(model);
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
      { source: { contract: testContract, collection: 'customers' } },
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
      sourceWith({
        unbound: valueObjects({
          Point: {
            fields: { x: { type: { kind: 'scalar', codecId: 'mongo/double@1' }, nullable: false } },
          },
        }),
      }),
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
      sourceWith({
        unbound: valueObjects({
          Node: {
            fields: { label: string, child: { type: valueObjectRef('Node'), nullable: true } },
          },
        }),
      }),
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
      sourceWith({
        unbound: valueObjects({ Point: { fields: {} } }),
        geo: valueObjects({
          Point: {
            fields: { x: { type: { kind: 'scalar', codecId: 'mongo/double@1' }, nullable: false } },
          },
        }),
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
      sourceWith({}),
    );
    expect(shape).toEqual({ kind: 'unknown' });
  });

  it('maps a value-object field to unknown when no source is given', () => {
    const model = testContract.domain.namespaces.unbound!.models['Customer'];
    const shape = contractModelToMongoResultShape(model);
    if (shape.kind !== 'document') throw new Error('expected document');
    expect(shape.fields['address']?.kind).toBe('unknown');
  });

  it('describes an included relation with the shape it is given', () => {
    const model = testContract.domain.namespaces.unbound!.models['Order'];
    const included = { kind: 'leaf', codecId: 'mongo/string@1', nullable: true } as const;
    const shape = contractModelToMongoResultShape(model, { includes: { customer: included } });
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
      contractModelToMongoResultShape(model),
      contractModelToMongoResultShape(model, { selection: ['post_title'] }),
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
    const shape = contractModelToMongoResultShape(model, { selection: ['status', 'amount'] });
    if (shape.kind !== 'document') throw new Error('expected document');
    expect(Object.keys(shape.fields).sort()).toEqual(['amount', 'status']);
  });
});

describe('contractFieldToMongoFieldShape', () => {
  it('maps a required list with nullable elements exactly', () => {
    expect(
      contractFieldToMongoFieldShape({
        nullable: false,
        many: { elementNullable: true },
        type: { kind: 'scalar', codecId: 'mongo/string@1' },
      }),
    ).toEqual({
      kind: 'array',
      nullable: false,
      element: { kind: 'leaf', codecId: 'mongo/string@1', nullable: true },
    });
  });

  it('maps a nullable list with required elements exactly', () => {
    expect(
      contractFieldToMongoFieldShape({
        nullable: true,
        many: { elementNullable: false },
        type: { kind: 'scalar', codecId: 'mongo/string@1' },
      }),
    ).toEqual({
      kind: 'array',
      nullable: true,
      element: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
    });
  });

  it('union field maps to unknown', () => {
    const f = contractFieldToMongoFieldShape({
      nullable: false,
      many: false,
      type: {
        kind: 'union',
        members: [{ kind: 'scalar', codecId: 'mongo/string@1' }],
      },
    });
    expect(f.kind).toBe('unknown');
  });
});

describe('what a required list reads as when the document has none', () => {
  const homes = { ...strings, type: valueObjectRef('Home') } as const;
  const namespaces = { unbound: valueObjects({ Home: { fields: { tags: strings } } }) };

  it('is an empty list on a collection Prisma 6 laid out, inside value objects too', () => {
    const source = sourceWith(namespaces, {});
    const filled = { kind: 'array', nullable: false, whenMissing: { kind: 'empty-list' } };
    expect(contractFieldToMongoFieldShape(homes, source)).toEqual({
      ...filled,
      element: {
        kind: 'document',
        nullable: false,
        fields: { tags: { ...filled, element: stringLeaf } },
      },
    });
    expect(contractFieldToMongoFieldShape({ ...strings, nullable: true }, source)).toEqual({
      kind: 'array',
      nullable: true,
      element: stringLeaf,
    });
  });

  it('is a failure on any other collection', () => {
    for (const collection of [{ validator: {} }, { control: 'tolerated' }]) {
      expect(contractFieldToMongoFieldShape(strings, sourceWith({}, collection))).toEqual({
        kind: 'array',
        nullable: false,
        element: stringLeaf,
      });
    }
  });
});

describe('the members of the enum that types a field', () => {
  const role = {
    ...string,
    valueSet: {
      plane: 'domain',
      entityKind: 'enum',
      namespaceId: 'unbound',
      entityName: 'Role',
    },
  } as const;
  const members = ['USER', 'ADMIN'];

  it('come from the domain for a field of a model', () => {
    expect(contractFieldToMongoFieldShape(role, sourceWith({}))).toEqual({
      ...stringLeaf,
      members,
    });
  });

  it('come from the storage value set for a field of a value object, on each element of a list', () => {
    const roles = {
      ...strings,
      valueSet: {
        plane: 'storage',
        entityKind: 'valueSet',
        namespaceId: 'unbound',
        entityName: 'Role',
      },
    } as const;
    const source = sourceWith({
      unbound: {
        ...valueObjects({ Team: { fields: { roles } } }),
        valueSet: { Role: { kind: 'valueSet', values: members } },
      },
    });
    expect(
      contractFieldToMongoFieldShape({ type: valueObjectRef('Team'), nullable: false }, source),
    ).toEqual({
      kind: 'document',
      nullable: false,
      fields: {
        roles: { kind: 'array', nullable: false, element: { ...stringLeaf, members } },
      },
    });
  });

  it('are left out for a discriminator', () => {
    const model = {
      fields: { role, other: role },
      relations: {},
      discriminator: { field: 'role' },
      storage: { collection: 'items', fields: { role: { field: 'r' }, other: { field: 'other' } } },
    } as const;
    expect(contractModelToMongoResultShape(model, { source: sourceWith({}) })).toEqual({
      kind: 'document',
      fields: { r: stringLeaf, other: { ...stringLeaf, members } },
    });
  });
});

describe('the other models a collection stores', () => {
  const stored = (collection: string) => ({
    fields: {},
    relations: {},
    storage: { collection, fields: {} },
  });
  const contract = {
    domain: {
      namespaces: {
        unbound: {
          models: {
            Customer: stored('people'),
            Person: stored('people'),
            Robot: { ...stored('people'), base: { namespace: 'unbound', model: 'Person' } },
            Post: stored('posts'),
          },
        },
      },
    },
  } as unknown as MongoShapeSource['contract'];

  it('are its other root models', () => {
    expect({
      Customer: rootModelsStoredWith(contract, 'Customer'),
      Post: rootModelsStoredWith(contract, 'Post'),
    }).toEqual({ Customer: ['Person'], Post: [] });
  });

  it('are on the shape only when there are any', () => {
    const model = { fields: {}, relations: {}, storage: { collection: 'people', fields: {} } };
    expect([
      contractModelToMongoResultShape(model, { otherModels: ['Person'] }),
      contractModelToMongoResultShape(model, { otherModels: [] }),
    ]).toEqual([
      { kind: 'document', fields: {}, otherModels: ['Person'] },
      { kind: 'document', fields: {} },
    ]);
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
