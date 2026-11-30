import type { MarkerDestination, SpaceSignature } from '@prisma/orm-framework/components/control';
import type { ContractMarkerRecord } from '@prisma/orm-framework/contract';
import { withMarkerLock } from '@prisma/orm-target-mysql/target/marker-lock';

export class Adapter {
  readonly markerLocation = 'my_signatures';

  async readMarker(space: string): Promise<ContractMarkerRecord | null> {
    return withMarkerLock(this.driver, async () => this.read(space));
  }

  async initMarker(destination: MarkerDestination): Promise<SpaceSignature[]> {
    return this.write(destination);
  }
}
