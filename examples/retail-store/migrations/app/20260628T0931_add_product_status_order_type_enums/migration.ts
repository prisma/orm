#!/usr/bin/env -S node
import { collMod, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/0063d8a3a98bea95ded56e3cbaa8312d38b6feeada79395c5f32382a01682f2b/contract';
import endContract from '../../snapshots/0063d8a3a98bea95ded56e3cbaa8312d38b6feeada79395c5f32382a01682f2b/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/f9b8a7d664b4de7539e9d6573b1654383ff31cd60ba3ef5ef6b43d9e30237ba6/contract';
import startContract from '../../snapshots/f9b8a7d664b4de7539e9d6573b1654383ff31cd60ba3ef5ef6b43d9e30237ba6/contract.json' with {
  type: 'json',
};

class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      collMod(
        'orders',
        {
          validator: {
            $jsonSchema: {
              additionalProperties: false,
              bsonType: 'object',
              properties: {
                _id: { bsonType: 'objectId' },
                items: {
                  bsonType: 'array',
                  items: {
                    additionalProperties: false,
                    bsonType: 'object',
                    properties: {
                      amount: {
                        bsonType: ['int', 'long', 'double'],
                        anyOf: [
                          { bsonType: 'int' },
                          {
                            bsonType: ['long', 'double'],
                            multipleOf: 1,
                            minimum: -2147483648,
                            maximum: 2147483647,
                          },
                        ],
                      },
                      brand: { bsonType: 'string' },
                      image: {
                        additionalProperties: false,
                        bsonType: 'object',
                        properties: { url: { bsonType: 'string' } },
                        required: ['url'],
                      },
                      name: { bsonType: 'string' },
                      price: {
                        additionalProperties: false,
                        bsonType: 'object',
                        properties: {
                          amount: {
                            bsonType: ['double', 'int', 'long'],
                            anyOf: [
                              { bsonType: 'double' },
                              { bsonType: 'int' },
                              {
                                bsonType: 'long',
                                minimum: -9007199254740991,
                                maximum: 9007199254740991,
                              },
                            ],
                          },
                          currency: { bsonType: 'string' },
                        },
                        required: ['amount', 'currency'],
                      },
                      productId: { bsonType: 'string' },
                    },
                    required: ['amount', 'brand', 'image', 'name', 'price', 'productId'],
                  },
                },
                shippingAddress: { bsonType: 'string' },
                statusHistory: {
                  bsonType: 'array',
                  items: {
                    additionalProperties: false,
                    bsonType: 'object',
                    properties: { status: { bsonType: 'string' }, timestamp: { bsonType: 'date' } },
                    required: ['status', 'timestamp'],
                  },
                },
                type: { bsonType: 'string', enum: ['delivery', 'pickup'] },
                userId: { bsonType: 'objectId' },
              },
              required: ['_id', 'items', 'shippingAddress', 'statusHistory', 'type', 'userId'],
            },
          },
          validationLevel: 'strict',
          validationAction: 'error',
        },
        {
          id: 'validator.orders.update',
          label: 'Update validator on orders',
          operationClass: 'destructive',
        },
      ),
      collMod(
        'products',
        {
          validator: {
            $jsonSchema: {
              additionalProperties: false,
              bsonType: 'object',
              properties: {
                _id: { bsonType: 'objectId' },
                articleType: { bsonType: 'string' },
                brand: { bsonType: 'string' },
                code: { bsonType: 'string' },
                description: { bsonType: 'string' },
                embedding: {
                  bsonType: 'array',
                  items: {
                    bsonType: ['double', 'int', 'long'],
                    anyOf: [
                      { bsonType: 'double' },
                      { bsonType: 'int' },
                      { bsonType: 'long', minimum: -9007199254740991, maximum: 9007199254740991 },
                    ],
                  },
                },
                image: {
                  additionalProperties: false,
                  bsonType: 'object',
                  properties: { url: { bsonType: 'string' } },
                  required: ['url'],
                },
                name: { bsonType: 'string' },
                price: {
                  additionalProperties: false,
                  bsonType: 'object',
                  properties: {
                    amount: {
                      bsonType: ['double', 'int', 'long'],
                      anyOf: [
                        { bsonType: 'double' },
                        { bsonType: 'int' },
                        { bsonType: 'long', minimum: -9007199254740991, maximum: 9007199254740991 },
                      ],
                    },
                    currency: { bsonType: 'string' },
                  },
                  required: ['amount', 'currency'],
                },
                primaryCategory: { bsonType: 'string' },
                status: { bsonType: 'string', enum: ['active', 'discontinued', 'out-of-stock'] },
                subCategory: { bsonType: 'string' },
              },
              required: [
                '_id',
                'articleType',
                'brand',
                'code',
                'description',
                'image',
                'name',
                'price',
                'primaryCategory',
                'status',
                'subCategory',
              ],
            },
          },
          validationLevel: 'strict',
          validationAction: 'error',
        },
        {
          id: 'validator.products.update',
          label: 'Update validator on products',
          operationClass: 'destructive',
        },
      ),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
