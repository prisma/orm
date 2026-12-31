#!/usr/bin/env -S node
import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/97b3e5777be1c484879f00822c2ea627caf1ef00d7ba89d955774917f1e6ccec/contract';
import endContract from '../../snapshots/97b3e5777be1c484879f00822c2ea627caf1ef00d7ba89d955774917f1e6ccec/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/e7b71f5d4589fe7f61dfe7b7564bbda99a86be1dc1fd74ddc2b130455b7f2fb8/contract';
import startContract from '../../snapshots/e7b71f5d4589fe7f61dfe7b7564bbda99a86be1dc1fd74ddc2b130455b7f2fb8/contract.json' with {
  type: 'json',
};

class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      createIndex(
        'products',
        [
          { direction: 1, field: 'primaryCategory' },
          { direction: 1, field: 'articleType' },
        ],
        {},
      ),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
