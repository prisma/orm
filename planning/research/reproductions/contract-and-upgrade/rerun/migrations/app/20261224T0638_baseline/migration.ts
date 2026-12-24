#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/4ca78ff8485c62c9529a66d8474d32a51319ea453cb478e2b525084e0bccdf05/contract';
import endContract from '../../snapshots/4ca78ff8485c62c9529a66d8474d32a51319ea453cb478e2b525084e0bccdf05/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, createCollection } from '@prisma/orm-mongo/migration';

class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      createCollection('A', {
        validator: {
          $jsonSchema: {
            additionalProperties: false,
            bsonType: 'object',
            properties: { _id: { bsonType: 'objectId' }, email: { bsonType: 'string' } },
            required: ['_id', 'email'],
          },
        },
        validationLevel: 'strict',
        validationAction: 'error',
      }),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
