#!/usr/bin/env -S node
import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as Start } from '../../snapshots/5724033dda4ca85cd53456e463db7cc0f7f48821a0347589f0e2cb4c642e9763/contract';
import startContract from '../../snapshots/5724033dda4ca85cd53456e463db7cc0f7f48821a0347589f0e2cb4c642e9763/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/b0c45d6064a2b553120d464f24e3dab760c15fd4fe98b1c23ccf70d9b9b7fceb/contract';
import endContract from '../../snapshots/b0c45d6064a2b553120d464f24e3dab760c15fd4fe98b1c23ccf70d9b9b7fceb/contract.json' with {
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
