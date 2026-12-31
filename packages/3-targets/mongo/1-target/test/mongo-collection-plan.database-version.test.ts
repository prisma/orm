import { MongoSchemaCollection, MongoSchemaIR } from '@internal/mongo-schema-ir';
import { describe, expect, it } from 'vitest';
import {
  collectionPlanSchemasOf,
  renameInSchema,
} from '../src/core/migrations/mongo-collection-plan';
import { contract } from './mongo-statement-fixtures';

const live = new MongoSchemaIR([new MongoSchemaCollection({ name: 'users' })], {
  fromDatabase: true,
  databaseVersionText: '8.0.4',
});

describe("a schema made from a database's schema keeps the server's version", () => {
  it('when its indexes are replaced by comparable ones', () => {
    const { origin } = collectionPlanSchemasOf(live, contract('dest', {}, {}));

    expect(origin.databaseVersionText).toBe('8.0.4');
  });

  it('when a collection is renamed', () => {
    expect(renameInSchema(live, 'users', 'people').databaseVersionText).toBe('8.0.4');
  });
});
