#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-sqlite/migration';
import type { Contract as Start } from '../snapshots/9f8c1b9edbd59535929de634b6665f8a0793268af8f98f45f9dd4d488d25a507/contract';
import startContract from '../snapshots/9f8c1b9edbd59535929de634b6665f8a0793268af8f98f45f9dd4d488d25a507/contract.json' with {
  type: 'json',
};
import type { Contract as End } from '../snapshots/739fdda6ebbb590075bafede5d1c4bdeb2072c02da4f2869f9ee630b35ab1f20/contract';
import endContract from '../snapshots/739fdda6ebbb590075bafede5d1c4bdeb2072c02da4f2869f9ee630b35ab1f20/contract.json' with {
  type: 'json',
};

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [];
  }
}

MigrationCLI.run(import.meta.url, M);
