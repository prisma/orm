import type { ControlDriverInstance } from '@internal/framework-components/control';
import type { AnyMongoDdlWireCommand, AnyMongoDmlWireCommand } from '@internal/mongo-wire';

export interface MongoQueryable {
  execute<Row>(wireCommand: AnyMongoDmlWireCommand): AsyncIterable<Row>;
  run(wireCommand: AnyMongoDdlWireCommand): Promise<void>;
}

export interface MongoDriver<TBinding = void> extends MongoQueryable {
  connect(binding: TBinding): Promise<void>;
  close(): Promise<void>;
}

/** A connection the command line uses. The MongoDB adapter also needs its `db`: type a driver you write as `MongoControlDriverWithDb` from `@prisma/orm-target-mongo/adapter/control`. */
export interface MongoControlDriverInstance
  extends ControlDriverInstance<'mongo', 'mongo'>,
    MongoQueryable {}
