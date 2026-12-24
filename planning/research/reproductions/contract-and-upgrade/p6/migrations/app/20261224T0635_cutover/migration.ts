#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/93f78526de8138407d3730c06f7a667a91d561e2e1f13a0b2106c526231ef17b/contract';
import startContract from '../../snapshots/93f78526de8138407d3730c06f7a667a91d561e2e1f13a0b2106c526231ef17b/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/d38026413e44195672e7b433b01b4be02c99f245380802c4a75e7dadb2a21b38/contract';
import endContract from '../../snapshots/d38026413e44195672e7b433b01b4be02c99f245380802c4a75e7dadb2a21b38/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, collMod } from '@prisma/orm-mongo/migration';

class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      collMod(
        'Post',
        {
          validator: {
            $jsonSchema: {
              additionalProperties: false,
              bsonType: 'object',
              properties: {
                _id: { bsonType: 'objectId' },
                authorId: { bsonType: 'objectId' },
                title: { bsonType: 'string' },
              },
              required: ['_id', 'authorId', 'title'],
            },
          },
          validationLevel: 'strict',
          validationAction: 'error',
        },
        {
          id: 'validator.Post.add',
          label: 'Add validator on Post',
          operationClass: 'widening',
          checkDocuments: true,
        },
      ),
      collMod(
        'User',
        {
          validator: {
            $jsonSchema: {
              additionalProperties: false,
              bsonType: 'object',
              properties: {
                _id: { bsonType: 'objectId' },
                address: {
                  oneOf: [
                    { bsonType: 'null' },
                    {
                      additionalProperties: false,
                      bsonType: 'object',
                      properties: {
                        street: { bsonType: 'string' },
                        zip: { bsonType: ['null', 'string'] },
                      },
                      required: ['street'],
                    },
                  ],
                },
                age: { bsonType: ['null', 'long'] },
                createdAt: { bsonType: 'date' },
                email: { bsonType: 'string' },
                name: { bsonType: ['null', 'string'] },
                role: { bsonType: 'string', enum: ['USER', 'admin'] },
                tags: { bsonType: 'array', items: { bsonType: 'string' } },
                updatedAt: { bsonType: 'date' },
              },
              required: ['_id', 'createdAt', 'email', 'role', 'tags', 'updatedAt'],
            },
          },
          validationLevel: 'strict',
          validationAction: 'error',
        },
        {
          id: 'validator.User.add',
          label: 'Add validator on User',
          operationClass: 'widening',
          checkDocuments: true,
        },
      ),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
