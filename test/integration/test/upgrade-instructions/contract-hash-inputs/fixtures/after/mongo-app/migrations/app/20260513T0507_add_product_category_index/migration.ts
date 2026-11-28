#!/usr/bin/env -S node
import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/75e6b889fc8814a7c191221892a34ce7d9673ef7cff6c291144b938b47b1917d/contract';
import endContract from '../../snapshots/75e6b889fc8814a7c191221892a34ce7d9673ef7cff6c291144b938b47b1917d/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/23f11e636fa66e9ed2080f0dd0787a029621813dd7e24dda013e1d8d39a2eb83/contract';
import startContract from '../../snapshots/23f11e636fa66e9ed2080f0dd0787a029621813dd7e24dda013e1d8d39a2eb83/contract.json' with {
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
