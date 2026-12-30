#!/usr/bin/env -S node
import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/74017ad450cd735d32c75c09d72f00b0a969ba89fdbe5c443414e9ce7847d7d2/contract';
import endContract from '../../snapshots/74017ad450cd735d32c75c09d72f00b0a969ba89fdbe5c443414e9ce7847d7d2/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/b67a21a602c159cc96525c1f09139745d51a8f4e3a26e59dee67d6427f2fa260/contract';
import startContract from '../../snapshots/b67a21a602c159cc96525c1f09139745d51a8f4e3a26e59dee67d6427f2fa260/contract.json' with {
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
