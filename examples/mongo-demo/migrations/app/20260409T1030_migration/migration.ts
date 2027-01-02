import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/d82d0a91415efbf40eea38dec410436019590d447fb99204bbb98ee552d099bd/contract';
import endContract from '../../snapshots/d82d0a91415efbf40eea38dec410436019590d447fb99204bbb98ee552d099bd/contract.json' with {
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
