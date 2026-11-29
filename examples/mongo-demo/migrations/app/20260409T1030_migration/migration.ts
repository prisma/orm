import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/9aa1a5fe704228da567d38e08c76dff82ac62cea8dfa0d38f7664fd0bbf333d7/contract';
import endContract from '../../snapshots/9aa1a5fe704228da567d38e08c76dff82ac62cea8dfa0d38f7664fd0bbf333d7/contract.json' with {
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
