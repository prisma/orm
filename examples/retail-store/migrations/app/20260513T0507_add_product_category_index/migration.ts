#!/usr/bin/env -S node
import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as Start } from '../../snapshots/0014f5b97ac0ccb74434672c271f58fc75ef375e29ba905f64b4426a2321da9d/contract';
import startContract from '../../snapshots/0014f5b97ac0ccb74434672c271f58fc75ef375e29ba905f64b4426a2321da9d/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/a852c1787216c1ae7aae6ad5f2b622a83c49f4f0fb2ed1174448c8c63e7a9956/contract';
import endContract from '../../snapshots/a852c1787216c1ae7aae6ad5f2b622a83c49f4f0fb2ed1174448c8c63e7a9956/contract.json' with {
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
