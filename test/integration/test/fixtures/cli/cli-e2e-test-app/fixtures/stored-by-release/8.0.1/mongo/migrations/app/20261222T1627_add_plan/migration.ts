#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/3676e90a321b32e67eb4ea1a2862811d251b1af3eb9b4559b09d5d8debafe9a7/contract';
import startContract from '../../snapshots/3676e90a321b32e67eb4ea1a2862811d251b1af3eb9b4559b09d5d8debafe9a7/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/6531137c064522857dc5d1a6bde9fbb1e0101e14e55f25bb793746d344fd7249/contract';
import endContract from '../../snapshots/6531137c064522857dc5d1a6bde9fbb1e0101e14e55f25bb793746d344fd7249/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  collMod,
  dataTransform,
  rawAggregate,
  rawUpdateMany,
} from '@prisma/orm-mongo/migration';

class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      dataTransform('User.plan', {
        invariantId: 'user-plan-filled',
        check: {
          source: () =>
            rawAggregate('users', [
              { $match: { $expr: { $in: [{ $type: '$plan' }, ['missing', 'null']] } } },
              { $limit: 1 },
            ]),
        },
        run: () =>
          rawUpdateMany(
            'users',
            { $expr: { $in: [{ $type: '$plan' }, ['missing', 'null']] } },
            { $set: { plan: 'free' } },
            { bypassDocumentValidation: true },
          ),
      }),
      collMod(
        'users',
        {
          validator: {
            $jsonSchema: {
              additionalProperties: false,
              bsonType: 'object',
              properties: {
                _id: { bsonType: 'objectId' },
                age: { bsonType: ['null', 'int'] },
                email: { bsonType: 'string' },
                nicknames: { bsonType: 'array', items: { bsonType: 'string' } },
                plan: { bsonType: 'string' },
                scores: { bsonType: 'array', items: { bsonType: ['null', 'int'] } },
                visits: { bsonType: ['null', 'long'] },
              },
              required: ['_id', 'email', 'nicknames', 'plan', 'scores'],
            },
          },
          validationLevel: 'strict',
          validationAction: 'error',
        },
        {
          id: 'validator.users.update',
          label: 'Update validator on users (added: plan)',
          operationClass: 'widening',
          checkDocuments: true,
        },
      ),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
