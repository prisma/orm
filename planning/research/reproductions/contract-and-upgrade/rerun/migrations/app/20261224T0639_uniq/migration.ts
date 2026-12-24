#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/1da2e501b9f307e2e1c52a1f2d66fbc302d0b350125bd6d09986359a25b82bb5/contract';
import endContract from '../../snapshots/1da2e501b9f307e2e1c52a1f2d66fbc302d0b350125bd6d09986359a25b82bb5/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/4ca78ff8485c62c9529a66d8474d32a51319ea453cb478e2b525084e0bccdf05/contract';
import startContract from '../../snapshots/4ca78ff8485c62c9529a66d8474d32a51319ea453cb478e2b525084e0bccdf05/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  createCollection,
  createIndex,
} from '@prisma/orm-mongo/migration';

class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      createCollection('AA', {
        validator: {
          $jsonSchema: {
            additionalProperties: false,
            bsonType: 'object',
            properties: { _id: { bsonType: 'objectId' }, z: { bsonType: 'string' } },
            required: ['_id', 'z'],
          },
        },
        validationLevel: 'strict',
        validationAction: 'error',
      }),
      createCollection('Zed', {
        validator: {
          $jsonSchema: {
            additionalProperties: false,
            bsonType: 'object',
            properties: { _id: { bsonType: 'objectId' } },
            required: ['_id'],
          },
        },
        validationLevel: 'strict',
        validationAction: 'error',
      }),
      createIndex('A', [{ direction: 1, field: 'email' }], { name: 'email_1', unique: true }),
      createIndex('AA', [{ direction: 1, field: 'z' }], { name: 'z_1' }),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
