import type { ContractModel, ContractValueObject } from '@internal/contract/types';
import type { MongoContract, MongoModelStorage } from '@internal/mongo-contract';
import { MongoFieldFilter, MongoProjectStage } from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import { mongoQuery } from '../src/query';
import {
  contractFieldToMongoFieldShape,
  contractModelToMongoResultShape,
  modelDocumentResultShape,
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
      { storage: testContract.storage },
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
      storageWith({
        Point: {
          fields: { x: { type: { kind: 'scalar', codecId: 'mongo/double@1' }, nullable: false } },
        },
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
      storageWith({
        Node: {
          fields: {
            label: { type: { kind: 'scalar', codecId: 'mongo/string@1' }, nullable: false },
            child: { type: valueObjectRef('Node'), nullable: true },
          },
        },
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
      {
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
      },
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
      storageWith({}),
    );
    expect(shape).toEqual({ kind: 'unknown' });
  });

  it('maps a value-object field to unknown when no storage is given', () => {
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

  describe('a polymorphic model', () => {
    const polymorphicContract = {
      domain: {
        namespaces: {
          unbound: {
            models: {
              Task: {
                fields: {
                  type: {
                    type: { kind: 'scalar', codecId: 'mongo/string@1' },
                    nullable: false,
                  },
                  title: {
                    type: { kind: 'scalar', codecId: 'mongo/string@1' },
                    nullable: false,
                  },
                },
                relations: {},
                storage: {
                  collection: 'tasks',
                  fields: { type: { field: 'kind' }, title: { field: 'title' } },
                },
                discriminator: { field: 'type' },
                variants: {
                  bug: { model: 'Bug', namespace: 'unbound' },
                  feature: { model: 'Feature', namespace: 'unbound' },
                },
              },
              Bug: {
                fields: {
                  severity: {
                    type: { kind: 'scalar', codecId: 'mongo/objectId@1' },
                    nullable: false,
                  },
                },
                relations: {},
                storage: { fields: { severity: { field: 'sev' } } },
                base: { model: 'Task', namespace: 'unbound' },
              },
              Feature: {
                fields: {
                  priority: {
                    type: { kind: 'scalar', codecId: 'mongo/string@1' },
                    nullable: false,
                  },
                },
                relations: {},
                storage: { fields: { priority: { field: 'priority' } } },
                base: { model: 'Task', namespace: 'unbound' },
              },
            },
          },
        },
      },
      storage: { namespaces: {} },
    } as unknown as MongoContract;

    const baseFields = {
      kind: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
      title: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
    };
    const taskModel = polymorphicContract.domain.namespaces['unbound']!.models[
      'Task'
    ] as unknown as ContractModel<MongoModelStorage>;

    it('carries one shape per variant, keyed by discriminator value, with the base and variant fields at their stored names', () => {
      expect(modelDocumentResultShape(polymorphicContract, 'Task')).toEqual({
        kind: 'document',
        fields: baseFields,
        variants: {
          discriminatorField: 'kind',
          byValue: {
            bug: {
              ...baseFields,
              sev: { kind: 'leaf', codecId: 'mongo/objectId@1', nullable: false },
            },
            feature: {
              ...baseFields,
              priority: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
            },
          },
        },
      });
    });

    it('restricts the base and variant shapes to the selection', () => {
      expect(
        contractModelToMongoResultShape(taskModel, {
          selection: ['title'],
          contract: polymorphicContract,
        }),
      ).toEqual({
        kind: 'document',
        fields: { title: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false } },
        variants: {
          discriminatorField: 'kind',
          byValue: {
            bug: { title: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false } },
            feature: { title: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false } },
          },
        },
      });
    });

    it('has no variant shapes without the contract that resolves them', () => {
      expect(contractModelToMongoResultShape(taskModel)).toEqual({
        kind: 'document',
        fields: baseFields,
      });
    });

    it('keeps a "__proto__" discriminator value as an own variant key', () => {
      const protoContract = structuredClone(polymorphicContract) as unknown as {
        domain: {
          namespaces: {
            unbound: {
              models: {
                Task: {
                  variants: Record<string, { model: string; namespace: string }>;
                };
              };
            };
          };
        };
      };
      protoContract.domain.namespaces.unbound.models.Task.variants = Object.fromEntries([
        ['__proto__', { model: 'Bug', namespace: 'unbound' }],
      ]);
      const shape = modelDocumentResultShape(protoContract as unknown as MongoContract, 'Task');
      if (shape.kind !== 'document') throw new Error('expected a document shape');
      const byValue = shape.variants?.byValue ?? {};
      expect(Object.hasOwn(byValue, '__proto__')).toBe(true);
      expect(Object.getOwnPropertyDescriptor(byValue, '__proto__')?.value).toEqual({
        ...baseFields,
        sev: { kind: 'leaf', codecId: 'mongo/objectId@1', nullable: false },
      });
    });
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
