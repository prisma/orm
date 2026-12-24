#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/fa314af3bff255a38847e9976d223c141707ade3c90a4d5edf957c37bdca20b2/contract';
import endContract from '../../snapshots/fa314af3bff255a38847e9976d223c141707ade3c90a4d5edf957c37bdca20b2/contract.json' with { type: 'json' };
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
            properties: {
              _id: { bsonType: 'objectId' },
              at: { bsonType: ['null', 'date'] },
              email: { bsonType: 'string' },
              n: { bsonType: ['null', 'long'] },
            },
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
