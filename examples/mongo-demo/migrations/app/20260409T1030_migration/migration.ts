import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/ef3b55ceaaa99f3a5681a829af7c76b645d06f9c96ff24708e480332efb22879/contract';
import endContract from '../../snapshots/ef3b55ceaaa99f3a5681a829af7c76b645d06f9c96ff24708e480332efb22879/contract.json' with {
  type: 'json',
};

class InitialMigration extends Migration<never, End> {
  override readonly endContractJson = endContract;

  override get operations() {
    return [createIndex('users', [{ field: 'email', direction: 1 }], { unique: true })];
  }
}

export default InitialMigration;
MigrationCLI.run(import.meta.url, InitialMigration);
