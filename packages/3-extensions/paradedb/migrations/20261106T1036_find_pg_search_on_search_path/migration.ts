#!/usr/bin/env -S node
import { Migration, MigrationCLI } from '@internal/target-postgres/migration';
import type { Contract as End } from '../snapshots/6640f77ac5c9486512863eceb9d99d4f60f2d21ca29385c62c7744d901b0a3c7/contract';
import endContract from '../snapshots/6640f77ac5c9486512863eceb9d99d4f60f2d21ca29385c62c7744d901b0a3c7/contract.json' with {
  type: 'json',
};
import type { Contract as Start } from '../snapshots/ed091e3f6c2113d8488b1eac15933b77684d2bec75b6522a15afd4cdc96c369e/contract';
import startContract from '../snapshots/ed091e3f6c2113d8488b1eac15933b77684d2bec75b6522a15afd4cdc96c369e/contract.json' with {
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
