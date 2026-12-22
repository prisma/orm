#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/9cba3b2473fe33a46b2f4f4f00f58e7634779634d0401da276369bdc422b987e/contract';
import startContract from '../../snapshots/9cba3b2473fe33a46b2f4f4f00f58e7634779634d0401da276369bdc422b987e/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/dde255abd40f210712f323175d10c2f6dda37da430fda424d4535b90b64898ca/contract';
import endContract from '../../snapshots/dde255abd40f210712f323175d10c2f6dda37da430fda424d4535b90b64898ca/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'widget', column: col('count', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
