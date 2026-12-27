import { createIndex, Migration, MigrationCLI } from '@prisma/orm-mongo/target/migration';
import type { Contract as End } from '../../snapshots/0dd1b08b6c6bd31108aad2e8ca427040b1a0f19336abbbf1809804f8fe571e84/contract';
import endContract from '../../snapshots/0dd1b08b6c6bd31108aad2e8ca427040b1a0f19336abbbf1809804f8fe571e84/contract.json' with {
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
