#!/usr/bin/env -S node
import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/9f31b832e5e35521732ef0ba2919396cd4ac7e640405ac769178f9998ae751c6/contract';
import endContract from '../../snapshots/9f31b832e5e35521732ef0ba2919396cd4ac7e640405ac769178f9998ae751c6/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/a8439aad8f6dd7b6e5bb941ac2d0f9aeaf0f5d4f5134e1a36b7f4b519b613c40/contract';
import startContract from '../../snapshots/a8439aad8f6dd7b6e5bb941ac2d0f9aeaf0f5d4f5134e1a36b7f4b519b613c40/contract.json' with {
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
