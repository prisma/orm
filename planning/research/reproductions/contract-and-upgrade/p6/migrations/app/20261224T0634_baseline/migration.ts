#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/93f78526de8138407d3730c06f7a667a91d561e2e1f13a0b2106c526231ef17b/contract';
import endContract from '../../snapshots/93f78526de8138407d3730c06f7a667a91d561e2e1f13a0b2106c526231ef17b/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, createIndex } from '@prisma/orm-mongo/migration';

class M extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      createIndex('Post', [{ direction: 1, field: 'authorId' }], { name: 'Post_authorId_idx' }),
      createIndex('User', [{ direction: 1, field: 'email' }], {
        name: 'User_email_key',
        unique: true,
      }),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
