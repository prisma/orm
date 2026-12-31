#!/usr/bin/env -S node
import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/59550fce4eccf13d17fe8ccc9e547330d324e950e2beacb9ce496061ca23c1ac/contract';
import endContract from '../../snapshots/59550fce4eccf13d17fe8ccc9e547330d324e950e2beacb9ce496061ca23c1ac/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/d81c7ade85e5ee1def929fedc729a0b5229a09f75dc8e6c0de1185610f395106/contract';
import startContract from '../../snapshots/d81c7ade85e5ee1def929fedc729a0b5229a09f75dc8e6c0de1185610f395106/contract.json' with {
  type: 'json',
};

class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      createIndex('posts', [{ direction: 1, field: 'authorId' }], {}),
      createIndex(
        'posts',
        [
          { direction: -1, field: 'createdAt' },
          { direction: 1, field: 'authorId' },
        ],
        {},
      ),
    ];
  }
}

export default M;
MigrationCLI.run(import.meta.url, M);
