#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/3676e90a321b32e67eb4ea1a2862811d251b1af3eb9b4559b09d5d8debafe9a7/contract';
import endContract from '../../snapshots/3676e90a321b32e67eb4ea1a2862811d251b1af3eb9b4559b09d5d8debafe9a7/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  createCollection,
  createIndex,
} from '@prisma/orm-mongo/migration';

class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      createCollection('events', {
        validator: {
          $jsonSchema: {
            bsonType: 'object',
            oneOf: [
              {
                additionalProperties: false,
                properties: {
                  _id: { bsonType: 'objectId' },
                  query: { bsonType: 'string' },
                  timestamp: { bsonType: 'date' },
                  type: { enum: ['search'] },
                  userId: { bsonType: 'string' },
                },
                required: ['query', 'type'],
              },
            ],
            properties: {
              _id: { bsonType: 'objectId' },
              timestamp: { bsonType: 'date' },
              type: { bsonType: 'string' },
              userId: { bsonType: 'string' },
            },
            required: ['_id', 'timestamp', 'type', 'userId'],
          },
        },
        validationLevel: 'strict',
        validationAction: 'error',
      }),
      createCollection('orders', {
        validator: {
          $jsonSchema: {
            additionalProperties: false,
            bsonType: 'object',
            properties: {
              _id: { bsonType: 'objectId' },
              history: {
                bsonType: 'array',
                items: {
                  additionalProperties: false,
                  bsonType: 'object',
                  properties: { status: { bsonType: 'string' }, timestamp: { bsonType: 'date' } },
                  required: ['status', 'timestamp'],
                },
              },
              userId: { bsonType: 'objectId' },
            },
            required: ['_id', 'history', 'userId'],
          },
        },
        validationLevel: 'strict',
        validationAction: 'error',
      }),
      createCollection('products', {
        validator: {
          $jsonSchema: {
            additionalProperties: false,
            bsonType: 'object',
            properties: {
              _id: { bsonType: 'objectId' },
              code: { bsonType: 'string' },
              description: { bsonType: ['null', 'string'] },
              embedding: { bsonType: ['null', 'array'], items: { bsonType: 'double' } },
              metadata: {
                bsonType: ['object', 'array', 'string', 'double', 'int', 'long', 'bool', 'null'],
              },
              name: { bsonType: 'string' },
              price: {
                additionalProperties: false,
                bsonType: 'object',
                properties: { amount: { bsonType: 'decimal' }, currency: { bsonType: 'string' } },
                required: ['amount', 'currency'],
              },
              status: { bsonType: 'string', enum: ['active', 'discontinued'] },
            },
            required: ['_id', 'code', 'name', 'price', 'status'],
          },
        },
        validationLevel: 'strict',
        validationAction: 'error',
      }),
      createCollection('users', {
        validator: {
          $jsonSchema: {
            additionalProperties: false,
            bsonType: 'object',
            properties: {
              _id: { bsonType: 'objectId' },
              age: { bsonType: ['null', 'int'] },
              email: { bsonType: 'string' },
              nicknames: { bsonType: 'array', items: { bsonType: 'string' } },
              scores: { bsonType: 'array', items: { bsonType: ['null', 'int'] } },
              visits: { bsonType: ['null', 'long'] },
            },
            required: ['_id', 'email', 'nicknames', 'scores'],
          },
        },
        validationLevel: 'strict',
        validationAction: 'error',
      }),
      createIndex('events', [{ direction: 1, field: 'timestamp' }], {
        name: 'timestamp_1',
        expireAfterSeconds: 7776000,
      }),
      createIndex(
        'events',
        [
          { direction: 1, field: 'userId' },
          { direction: -1, field: 'timestamp' },
        ],
        { name: 'userId_1_timestamp_-1' },
      ),
      createIndex('orders', [{ direction: 1, field: 'userId' }], { name: 'userId_1' }),
      createIndex('products', [{ direction: 'hashed', field: 'code' }], { name: 'code_hashed' }),
      createIndex(
        'products',
        [
          { direction: 'text', field: 'name' },
          { direction: 'text', field: 'description' },
        ],
        { name: 'name_text_description_text', weights: { description: 1, name: 10 } },
      ),
      createIndex('users', [{ direction: 1, field: 'email' }], { name: 'email_1', unique: true }),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
