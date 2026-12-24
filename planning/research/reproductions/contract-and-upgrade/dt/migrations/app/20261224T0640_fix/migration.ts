#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/5fc3e5e5780fde1c94c683e2c8dd62e49d336e7600728cd27920ac773f5abe5e/contract';
import endContract from '../../snapshots/5fc3e5e5780fde1c94c683e2c8dd62e49d336e7600728cd27920ac773f5abe5e/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/fa314af3bff255a38847e9976d223c141707ade3c90a4d5edf957c37bdca20b2/contract';
import startContract from '../../snapshots/fa314af3bff255a38847e9976d223c141707ade3c90a4d5edf957c37bdca20b2/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, collMod, dataTransform, rawUpdateMany, rawAggregate } from '/home/dev/orca/workspaces/orm/missing-migration-error/packages/9-public/@prisma/orm-mongo/dist/migration.mjs';
import mongoStatic from '/home/dev/orca/workspaces/orm/missing-migration-error/packages/9-public/@prisma/orm-mongo/dist/static.mjs';
import { ObjectId } from '/home/dev/orca/workspaces/orm/missing-migration-error/packages/9-public/@prisma/orm-mongo/dist/bson.mjs';
const q = (mongoStatic as any)({ contract: endContract }).query;
class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [dataTransform('typed', { run: () => q.from('A').match((f: any) => f.email.eq('y')).updateMany((f: any) => [f.email.set('z')]) }),
      collMod(
        'A',
        {
          validator: {
            $jsonSchema: {
              additionalProperties: false,
              bsonType: 'object',
              properties: {
                _id: { bsonType: 'objectId' },
                at: { bsonType: ['null', 'date'] },
                email: { bsonType: 'string' },
                extra: { bsonType: ['null', 'string'] },
                n: { bsonType: ['null', 'long'] },
              },
              required: ['_id', 'email'],
            },
          },
          validationLevel: 'strict',
          validationAction: 'error',
        },
        {
          id: 'validator.A.update',
          label: 'Update validator on A (added: extra)',
          operationClass: 'widening',
          checkDocuments: true,
        },
      ),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
