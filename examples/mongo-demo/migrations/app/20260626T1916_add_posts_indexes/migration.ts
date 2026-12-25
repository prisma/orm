#!/usr/bin/env -S node
import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as Start } from '../../snapshots/0c7f3254d5a39594bfcc275183682c9010e392b8541b54499f0c0d8e7f3ce5db/contract';
import startContract from '../../snapshots/0c7f3254d5a39594bfcc275183682c9010e392b8541b54499f0c0d8e7f3ce5db/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/d09f526821b5a269a701df65f2b02024dd254a1bcc866eaffa44a832d9a795fc/contract';
import endContract from '../../snapshots/d09f526821b5a269a701df65f2b02024dd254a1bcc866eaffa44a832d9a795fc/contract.json' with {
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
