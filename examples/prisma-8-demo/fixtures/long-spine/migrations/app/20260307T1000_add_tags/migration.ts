#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as End } from '../../snapshots/4abfd9e81d99e54b94f75f4aa4135dadbc6aaecf83c13f306995f8d027e87f0c/contract';
import endContract from '../../snapshots/4abfd9e81d99e54b94f75f4aa4135dadbc6aaecf83c13f306995f8d027e87f0c/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../../snapshots/afa93aabf46186486c4e54d4914466c75e5b9bd1fd363406373b3cf068dfbfe3/contract';
import startContract from '../../snapshots/afa93aabf46186486c4e54d4914466c75e5b9bd1fd363406373b3cf068dfbfe3/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: 'unbound', table: 'user', column: col('tags', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
