import type { MongoFieldShape } from '@internal/mongo-query-ast/execution';
import {
  MongoAddFieldsStage,
  MongoAggFieldRef,
  MongoAggLiteral,
  MongoAggOperator,
  MongoGroupStage,
  MongoProjectStage,
  MongoUnwindStage,
  MongoVectorSearchStage,
} from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import { computePipelineResultShape } from '../src/pipeline-result-shape';
import { contractModelToMongoResultShape } from '../src/result-shape';
import { testContract } from './fixtures/test-contract';

const orderModel = testContract.domain.namespaces.unbound!.models['Order'];
const orderShape = contractModelToMongoResultShape(orderModel, {
  contract: testContract,
  collection: 'orders',
});

describe('computePipelineResultShape', () => {
  it('vectorSearch stage carries the input shape through unchanged', () => {
    const stage = new MongoVectorSearchStage({
      index: 'idx',
      path: 'embedding',
      queryVector: [0.1, 0.2],
      numCandidates: 10,
      limit: 1,
    });

    const shape = computePipelineResultShape([stage], orderShape);

    expect(shape).toEqual(orderShape);
    if (shape.kind !== 'document') throw new Error('expected document');
    expect(shape.fields['_id']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/objectId@1',
      nullable: false,
    });
  });

  it('project stage implicitly keeps _id and keeps a listed scalar field', () => {
    const stage = new MongoProjectStage({ status: 1 });

    const shape = computePipelineResultShape([stage], orderShape);

    if (shape.kind !== 'document') throw new Error('expected document');
    expect(shape.fields['_id']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/objectId@1',
      nullable: false,
    });
    expect(shape.fields['status']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/string@1',
      nullable: false,
    });
    expect(Object.keys(shape.fields).sort()).toEqual(['_id', 'status']);
  });

  it('project stage renames a field, keying the shape off the source field', () => {
    const stage = new MongoProjectStage({
      label: MongoAggFieldRef.of('status'),
      renamedId: MongoAggFieldRef.of('_id'),
    });

    const shape = computePipelineResultShape([stage], orderShape);

    if (shape.kind !== 'document') throw new Error('expected document');
    expect(shape.fields['label']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/string@1',
      nullable: false,
    });
    expect(shape.fields['renamedId']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/objectId@1',
      nullable: false,
    });
    expect(Object.keys(shape.fields).sort()).toEqual(['_id', 'label', 'renamedId']);
  });

  it('project stage with a computed field yields unknown at that key', () => {
    const stage = new MongoProjectStage({
      status: 1,
      shout: MongoAggOperator.toUpper(MongoAggFieldRef.of('status')),
    });

    const shape = computePipelineResultShape([stage], orderShape);

    if (shape.kind !== 'document') throw new Error('expected document');
    expect(shape.fields['shout']).toEqual({ kind: 'unknown' });
    expect(shape.fields['status']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/string@1',
      nullable: false,
    });
  });

  it('addFields stage copies a fieldRef source shape and marks computed fields unknown', () => {
    const stage = new MongoAddFieldsStage({
      statusCopy: MongoAggFieldRef.of('status'),
      shout: MongoAggOperator.toUpper(MongoAggFieldRef.of('status')),
    });

    const shape = computePipelineResultShape([stage], orderShape);

    if (shape.kind !== 'document') throw new Error('expected document');
    expect(shape.fields['statusCopy']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/string@1',
      nullable: false,
    });
    expect(shape.fields['shout']).toEqual({ kind: 'unknown' });
    // original fields remain
    expect(shape.fields['_id']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/objectId@1',
      nullable: false,
    });
    expect(shape.fields['status']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/string@1',
      nullable: false,
    });
  });

  describe('a dotted key', () => {
    const text = { kind: 'leaf', codecId: 'mongo/string@1', nullable: false } as const;
    const place = (nullable: boolean) =>
      ({ kind: 'document', nullable, fields: { city: text, label: text } }) as const;
    const list = (more: object) =>
      ({ kind: 'array', nullable: false, element: place(false), ...more }) as MongoFieldShape;
    const unknown = { kind: 'unknown' } as const;
    const written = { city: text, label: unknown };
    const after = (field: MongoFieldShape, key = 'at.label') => {
      const shape = computePipelineResultShape(
        [new MongoAddFieldsStage({ [key]: MongoAggLiteral.of('x') })],
        { kind: 'document', fields: { at: field } },
      );
      return shape.kind === 'document' ? shape.fields['at'] : shape;
    };

    it('of $addFields keeps the shape of what is stored beside it', () => {
      expect(after(place(false))).toEqual({ ...place(false), fields: written });
      expect(after(list({}))).toEqual(list({ element: { ...place(false), fields: written } }));
      expect(after(text)).toEqual(text);
    });

    it('of $addFields lets values be missing in a document that the stage can have created', () => {
      const optional = { ...text, nullable: true };
      expect(after(place(true))).toEqual({
        ...place(true),
        fields: { city: optional, label: unknown },
      });
      const filled = list({ whenMissing: { kind: 'empty-list' } });
      const outer = { kind: 'document', nullable: true, fields: { in: place(false), filled } };
      expect(after(outer as MongoFieldShape, 'at.in.label')).toEqual({
        ...outer,
        fields: {
          in: { ...place(true), fields: { city: optional, label: unknown } },
          filled,
        },
      });
    });

    it('of $addFields keeps the shape of each value that the same stage writes, in either order', () => {
      const optional = { ...text, nullable: true };
      const fields = { at: place(true), name: text, nick: optional };
      const name = MongoAggFieldRef.of('name');
      const nick = MongoAggFieldRef.of('nick');
      for (const stage of [
        { 'at.city': name, 'at.label': nick },
        { 'at.label': nick, 'at.city': name },
      ]) {
        expect(
          computePipelineResultShape([new MongoAddFieldsStage(stage)], {
            kind: 'document',
            fields,
          }),
        ).toEqual({
          kind: 'document',
          fields: { ...fields, at: { ...place(true), fields: { city: text, label: optional } } },
        });
      }
    });

    it.each([{ nullable: true }, { whenMissing: { kind: 'empty-list' } }])(
      'of $addFields keeps the shape of a list that may be missing: %j',
      (missing) => {
        const element = { ...place(false), fields: written };
        expect(after(list(missing))).toEqual(list({ ...missing, element }));
        const outer = { kind: 'document', nullable: false, fields: { in: list(missing) } } as const;
        expect(after(outer, 'at.in.label')).toEqual({
          ...outer,
          fields: { in: list({ ...missing, element }) },
        });
      },
    );

    it('of $project claims nothing about the field that its first segment names', () => {
      const shape = { kind: 'document', fields: { at: place(false), name: text } } as const;
      expect([
        computePipelineResultShape(
          [new MongoProjectStage({ 'at.label': MongoAggFieldRef.of('name') })],
          shape,
        ),
        computePipelineResultShape([new MongoProjectStage({ 'at.label': 1 })], shape),
      ]).toEqual([
        { kind: 'document', fields: { at: unknown } },
        { kind: 'document', fields: { at: unknown } },
      ]);
    });
  });

  it('unhandled stage kind collapses the whole shape to unknown', () => {
    const stage = new MongoGroupStage(MongoAggFieldRef.of('status'), {});

    const shape = computePipelineResultShape([stage], orderShape);

    expect(shape).toEqual({ kind: 'unknown' });
  });

  it('unwind stage (also unhandled in this slice) collapses the whole shape to unknown', () => {
    const stage = new MongoUnwindStage('$tags', false);

    const shape = computePipelineResultShape([stage], orderShape);

    expect(shape).toEqual({ kind: 'unknown' });
  });
});
