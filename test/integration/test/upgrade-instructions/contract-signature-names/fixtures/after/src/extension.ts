import type { ContractSignatureDestination, SpaceSignOutcome } from '@prisma/orm-framework/components/control';
import type { ContractSignatureRecord } from '@prisma/orm-framework/contract';
import { withSignatureLock } from '@prisma/orm-target-mysql/target/signature-lock';

export class Adapter {
  readonly signatureLocation = 'my_signatures';

  async readSignature(space: string): Promise<ContractSignatureRecord | null> {
    return withSignatureLock(this.driver, async () => this.read(space));
  }

  async initSignature(destination: ContractSignatureDestination): Promise<SpaceSignOutcome[]> {
    return this.write(destination);
  }
}
