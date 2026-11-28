#!/usr/bin/env -S node
import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/8ad87d6731aaa8fda1b585d5b79f631d0e9e71b2ed176b3f4c3bb8eb25abaaed/contract';
import endContract from '../../snapshots/8ad87d6731aaa8fda1b585d5b79f631d0e9e71b2ed176b3f4c3bb8eb25abaaed/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/ee2bd55acb2363e222adf81578efbcc90b0514bd212fd72b7aac33b9ff065a66/contract';
import startContract from '../../snapshots/ee2bd55acb2363e222adf81578efbcc90b0514bd212fd72b7aac33b9ff065a66/contract.json' with {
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
