#!/usr/bin/env -S node
/**
 * Allows the optional field `progress` in `prisma_signatures`: the operations that have finished in a migration that has not, which the runner writes after each operation. A release that does not know the field leaves it alone.
 *
 * The validator is written out here, not taken from the target's contract, so a later change to that cannot change this migration.
 *
 * Re-emit `ops.json` and `migration.json` after editing, from `packages/3-targets/mongo/2-adapter`: `pnpm exec tsx ../1-target/migrations/20261225T1900_add_signature_progress/migration.ts --config prisma-collections.config.ts`.
 */
import { collMod, Migration, MigrationCLI } from '../../src/exports/migration';

const string = { bsonType: 'string' };

export default class M extends Migration {
  override describe() {
    return {
      from: '5072b85e64c52ed8bc420e7542b70281891c06cc381d50b60ca6a86a8f2675d6',
      to: '7f9f33972acb4ddd3f8fbdcf30dfc4d4216ab670fe2d1f0afb49e2ff54417705',
    };
  }

  override get operations() {
    return [
      collMod(
        'prisma_signatures',
        {
          validator: {
            $jsonSchema: {
              additionalProperties: false,
              bsonType: 'object',
              properties: {
                _id: string,
                invariants: { bsonType: 'array', items: string },
                profileHash: string,
                progress: {},
                storageHash: string,
                updatedAt: { bsonType: 'date' },
              },
              required: ['_id', 'invariants', 'profileHash', 'storageHash', 'updatedAt'],
            },
          },
          validationLevel: 'strict',
          validationAction: 'error',
        },
        {
          id: '_prisma.allow-signature-progress',
          label: 'Allow the field "progress" in collection "prisma_signatures"',
        },
      ),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
