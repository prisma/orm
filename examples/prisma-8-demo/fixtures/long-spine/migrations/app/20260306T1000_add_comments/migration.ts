#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/afa93aabf46186486c4e54d4914466c75e5b9bd1fd363406373b3cf068dfbfe3/contract';
import endContract from '../../snapshots/afa93aabf46186486c4e54d4914466c75e5b9bd1fd363406373b3cf068dfbfe3/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/e0b7f38f95cfdb7c4855d3d6750c844241c3dc4a4e30e3bde1c2f100c6ca13cb/contract';
import startContract from '../../snapshots/e0b7f38f95cfdb7c4855d3d6750c844241c3dc4a4e30e3bde1c2f100c6ca13cb/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'user', column: col('comments', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
