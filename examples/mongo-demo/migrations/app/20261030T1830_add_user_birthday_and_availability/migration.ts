#!/usr/bin/env -S node
import { collMod, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as Start } from '../../snapshots/67f1d52f18da541ccd030486b4ec0eb47de26edffdd25153ba30b5b9a00c474c/contract';
import startContract from '../../snapshots/67f1d52f18da541ccd030486b4ec0eb47de26edffdd25153ba30b5b9a00c474c/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/87e911948b8827dea6e2ca14018aff3800ba77e285818559cc45424cbf72d8ad/contract';
import endContract from '../../snapshots/87e911948b8827dea6e2ca14018aff3800ba77e285818559cc45424cbf72d8ad/contract.json' with {
  type: 'json',
};

class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      collMod(
        'users',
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
                        city: { bsonType: 'string' },
                        country: { bsonType: 'string' },
                        street: { bsonType: 'string' },
                        zip: { bsonType: ['null', 'string'] },
                      },
                      required: ['city', 'country', 'street'],
                    },
                  ],
                },
                availableFrom: {
                  bsonType: ['null', 'string'],
                  pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\\.[0-9]{3}$(?!\\n)',
                },
                bio: { bsonType: ['null', 'string'] },
                birthday: { bsonType: ['null', 'date'] },
                email: { bsonType: 'string' },
                name: { bsonType: 'string' },
                role: { bsonType: 'string', enum: ['admin', 'author', 'reader'] },
              },
              required: ['_id', 'email', 'name', 'role'],
            },
          },
          validationLevel: 'strict',
          validationAction: 'error',
        },
        {
          id: 'validator.users.update',
          label: 'Update validator on users (added: availableFrom, birthday)',
          operationClass: 'widening',
        },
      ),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
