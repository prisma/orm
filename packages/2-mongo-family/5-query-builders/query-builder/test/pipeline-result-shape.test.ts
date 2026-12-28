import {
  MongoAddFieldsStage,
  MongoAggFieldRef,
  MongoAggLiteral,
  MongoAggOperator,
  MongoGroupStage,
  MongoProjectStage,
  type MongoResultShape,
  MongoUnwindStage,
  MongoVectorSearchStage,
} from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import { computePipelineResultShape } from '../src/pipeline-result-shape';
import { contractModelToMongoResultShape } from '../src/result-shape';
import { testContract } from './fixtures/test-contract';

const orderModel = testContract.domain.namespaces.unbound!.models['Order'];
const orderShape = contractModelToMongoResultShape(orderModel);
const stringLeaf = { kind: 'leaf', codecId: 'mongo/string@1', nullable: false } as const;
const ownerIdLeaf = { kind: 'leaf', codecId: 'mongo/objectId@1', nullable: false } as const;
const polymorphicShape: MongoResultShape = {
  kind: 'document',
  fields: { type: stringLeaf, title: stringLeaf },
  variants: {
    discriminatorField: 'type',
    byValue: {
      bug: { type: stringLeaf, title: stringLeaf, ownerId: ownerIdLeaf },
      feature: { type: stringLeaf, title: stringLeaf },
    },
  },
};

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

  it('addFields stage marks the root field unknown when a dotted key writes inside it', () => {
    const detailShape = {
      kind: 'document' as const,
      nullable: false,
      fields: { ownerId: ownerIdLeaf },
    };
    const nestedShape: MongoResultShape = {
      kind: 'document',
      fields: { type: stringLeaf, detail: detailShape },
      variants: {
        discriminatorField: 'type',
        byValue: {
          bug: { type: stringLeaf, detail: detailShape },
        },
      },
    };
    const stage = new MongoAddFieldsStage({
      'detail.ownerId': MongoAggLiteral.of('alice'),
    });

    const shape = computePipelineResultShape([stage], nestedShape);

    if (shape.kind !== 'document') throw new Error('expected document');
    expect(shape.fields['detail']).toEqual({ kind: 'unknown' });
    expect(shape.fields['detail.ownerId']).toBeUndefined();
    expect(shape.variants?.byValue['bug']?.['detail']).toEqual({ kind: 'unknown' });
    expect(shape.variants?.byValue['bug']?.['detail.ownerId']).toBeUndefined();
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

  it('transforms the shape of each variant with project and addFields stages', () => {
    const projected = computePipelineResultShape(
      [new MongoProjectStage({ title: 1 })],
      polymorphicShape,
    );
    expect(projected).toEqual({
      kind: 'document',
      fields: { title: stringLeaf },
      variants: {
        discriminatorField: 'type',
        byValue: {
          bug: { title: stringLeaf },
          feature: { title: stringLeaf },
        },
      },
    });

    const added = computePipelineResultShape(
      [new MongoAddFieldsStage({ typeCopy: MongoAggFieldRef.of('type') })],
      polymorphicShape,
    );
    if (added.kind !== 'document') throw new Error('expected document');
    expect(added.fields['typeCopy']).toEqual(stringLeaf);
    expect(added.variants?.byValue['bug']?.['typeCopy']).toEqual(stringLeaf);
    expect(added.variants?.byValue['bug']?.['ownerId']).toEqual(ownerIdLeaf);
  });

  it('keeps variant metadata when project includes the discriminator unchanged', () => {
    const projected = computePipelineResultShape(
      [new MongoProjectStage({ type: 1, title: 1 })],
      polymorphicShape,
    );
    expect(projected).toEqual({
      kind: 'document',
      fields: { type: stringLeaf, title: stringLeaf },
      variants: {
        discriminatorField: 'type',
        byValue: {
          bug: { type: stringLeaf, title: stringLeaf },
          feature: { type: stringLeaf, title: stringLeaf },
        },
      },
    });
  });

  it('drops variant metadata when project replaces the discriminator', () => {
    const projected = computePipelineResultShape(
      [new MongoProjectStage({ type: MongoAggLiteral.of('feature'), title: 1 })],
      polymorphicShape,
    );
    expect(projected).toEqual({
      kind: 'document',
      fields: { type: { kind: 'unknown' }, title: stringLeaf },
    });
  });

  it('drops variant metadata when addFields replaces the discriminator', () => {
    const added = computePipelineResultShape(
      [new MongoAddFieldsStage({ type: MongoAggLiteral.of('feature') })],
      polymorphicShape,
    );
    expect(added).toEqual({
      kind: 'document',
      fields: { type: { kind: 'unknown' }, title: stringLeaf },
    });
  });
});
