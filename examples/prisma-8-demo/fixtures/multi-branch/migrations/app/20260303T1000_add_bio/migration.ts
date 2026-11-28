#!/usr/bin/env -S node
import { col, Migration, MigrationCLI } from '@prisma/orm-postgres/migration';
import type { Contract as Start } from '../../snapshots/11d8bb15862216302d4507f3328116615725228d53158a18554b07434c96644c/contract';
import startContract from '../../snapshots/11d8bb15862216302d4507f3328116615725228d53158a18554b07434c96644c/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../../snapshots/cbd387d2126b95371c803073feec6516c0b4b735d50ea8a781f330d837b8d49c/contract';
import endContract from '../../snapshots/cbd387d2126b95371c803073feec6516c0b4b735d50ea8a781f330d837b8d49c/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.addColumn({ schema: '__unbound__', table: 'user', column: col('bio', 'text') })];
  }
}

MigrationCLI.run(import.meta.url, M);
