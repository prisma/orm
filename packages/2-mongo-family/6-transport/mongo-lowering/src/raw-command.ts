import {
  type AnyMongoCommand,
  RawAggregateCommand,
  RawDeleteManyCommand,
  RawDeleteOneCommand,
  RawFindOneAndDeleteCommand,
  RawFindOneAndUpdateCommand,
  RawInsertManyCommand,
  RawInsertOneCommand,
  type RawMongoCommand,
  RawUpdateManyCommand,
  RawUpdateOneCommand,
} from '@internal/mongo-query-ast/execution';
import { structuralLowerUpdate } from './lower-command';
import { structuralLowerFilter, structuralLowerPipeline } from './structural-lowering';

function upsertOption(upsert: boolean): { readonly upsert?: true } {
  return upsert ? { upsert } : {};
}

/** The raw command that a command of the query builder stands for, with each `MongoParamRef` left in place. A raw command is returned as it is. */
export function rawCommandOf(command: AnyMongoCommand): RawMongoCommand {
  const { collection } = command;
  switch (command.kind) {
    case 'insertOne':
      return new RawInsertOneCommand(collection, command.document);
    case 'insertMany':
      return new RawInsertManyCommand(collection, command.documents);
    case 'updateOne':
      return new RawUpdateOneCommand(
        collection,
        structuralLowerFilter(command.filter),
        structuralLowerUpdate(command.update),
        upsertOption(command.upsert),
      );
    case 'updateMany':
      return new RawUpdateManyCommand(
        collection,
        structuralLowerFilter(command.filter),
        structuralLowerUpdate(command.update),
        upsertOption(command.upsert),
      );
    case 'deleteOne':
      return new RawDeleteOneCommand(collection, structuralLowerFilter(command.filter));
    case 'deleteMany':
      return new RawDeleteManyCommand(collection, structuralLowerFilter(command.filter));
    case 'findOneAndUpdate':
      return new RawFindOneAndUpdateCommand(
        collection,
        structuralLowerFilter(command.filter),
        structuralLowerUpdate(command.update),
        command.upsert,
        command.sort,
        command.returnDocument,
      );
    case 'findOneAndDelete':
      return new RawFindOneAndDeleteCommand(
        collection,
        structuralLowerFilter(command.filter),
        command.sort,
      );
    case 'aggregate':
      return new RawAggregateCommand(collection, structuralLowerPipeline(command.pipeline));
    default:
      return command;
  }
}
