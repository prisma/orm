import type {
  AnyMongoCommand,
  MongoUpdatePipelineStage,
  MongoUpdateSpec,
} from '@internal/mongo-query-ast/execution';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { assertNever } from '@internal/utils/invariant-error';
import type { MongoLoweredDraft } from './adapter-types';
import { structuralLowerFilter, structuralLowerPipeline } from './structural-lowering';

function isUpdatePipeline(
  update: MongoUpdateSpec,
): update is ReadonlyArray<MongoUpdatePipelineStage> {
  return Array.isArray(update);
}

export function structuralLowerUpdate(
  update: MongoUpdateSpec,
): Record<string, unknown> | ReadonlyArray<Record<string, unknown>> {
  return isUpdatePipeline(update) ? structuralLowerPipeline(update) : update;
}

/** A command with its filters, updates and pipelines as MongoDB takes them, and each `MongoParamRef` left in place. */
export function structuralLowerCommand(command: AnyMongoCommand): MongoLoweredDraft {
  switch (command.kind) {
    case 'insertOne':
      return { kind: 'insertOne', collection: command.collection, document: command.document };
    case 'insertMany':
      return {
        kind: 'insertMany',
        collection: command.collection,
        documents: command.documents,
      };
    case 'updateOne':
      return {
        kind: 'updateOne',
        collection: command.collection,
        filter: structuralLowerFilter(command.filter),
        update: structuralLowerUpdate(command.update),
        upsert: command.upsert,
      };
    case 'updateMany':
      return {
        kind: 'updateMany',
        collection: command.collection,
        filter: structuralLowerFilter(command.filter),
        update: structuralLowerUpdate(command.update),
        upsert: command.upsert,
      };
    case 'deleteOne':
      return {
        kind: 'deleteOne',
        collection: command.collection,
        filter: structuralLowerFilter(command.filter),
      };
    case 'deleteMany':
      return {
        kind: 'deleteMany',
        collection: command.collection,
        filter: structuralLowerFilter(command.filter),
      };
    case 'findOneAndUpdate':
      return {
        kind: 'findOneAndUpdate',
        collection: command.collection,
        filter: structuralLowerFilter(command.filter),
        update: structuralLowerUpdate(command.update),
        upsert: command.upsert,
        sort: command.sort,
        returnDocument: command.returnDocument,
      };
    case 'findOneAndDelete':
      return {
        kind: 'findOneAndDelete',
        collection: command.collection,
        filter: structuralLowerFilter(command.filter),
        sort: command.sort,
      };
    case 'aggregate':
      return {
        kind: 'aggregate',
        collection: command.collection,
        pipeline: structuralLowerPipeline(command.pipeline),
      };
    case 'rawAggregate':
      return {
        kind: 'rawAggregate',
        collection: command.collection,
        pipeline: command.pipeline,
        ...(command.bypassDocumentValidation === true ? { bypassDocumentValidation: true } : {}),
        ...ifDefined('collation', command.collation),
      };
    case 'rawInsertOne':
      return {
        kind: 'rawInsertOne',
        collection: command.collection,
        document: command.document,
      };
    case 'rawInsertMany':
      return {
        kind: 'rawInsertMany',
        collection: command.collection,
        documents: command.documents,
      };
    case 'rawUpdateOne':
      return {
        kind: 'rawUpdateOne',
        collection: command.collection,
        filter: command.filter,
        update: command.update,
        ...ifDefined('upsert', command.upsert),
      };
    case 'rawUpdateMany':
      return {
        kind: 'rawUpdateMany',
        collection: command.collection,
        filter: command.filter,
        update: command.update,
        ...ifDefined('upsert', command.upsert),
        bypassDocumentValidation: command.bypassDocumentValidation ?? false,
      };
    case 'rawDeleteOne':
      return { kind: 'rawDeleteOne', collection: command.collection, filter: command.filter };
    case 'rawDeleteMany':
      return {
        kind: 'rawDeleteMany',
        collection: command.collection,
        filter: command.filter,
        ...ifDefined('collation', command.collation),
      };
    case 'rawFindOneAndUpdate':
      return {
        kind: 'rawFindOneAndUpdate',
        collection: command.collection,
        filter: command.filter,
        update: command.update,
        upsert: command.upsert,
        sort: command.sort,
        returnDocument: command.returnDocument,
      };
    case 'rawFindOneAndDelete':
      return {
        kind: 'rawFindOneAndDelete',
        collection: command.collection,
        filter: command.filter,
        sort: command.sort,
      };
    // v8 ignore next 4
    default: {
      const _exhaustive: never = command;
      return assertNever(
        _exhaustive,
        `Unknown command kind: ${blindCast<{ kind: string }, 'exhaustive switch fallback for error message'>(_exhaustive).kind}`,
      );
    }
  }
}
